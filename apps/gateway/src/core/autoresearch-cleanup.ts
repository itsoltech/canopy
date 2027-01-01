import { researchTransfer, researchTransferResult, type ResearchTransfer } from "@canopy/domain/autoresearch";
import { Schema } from "effect";
import {
  cleanupPageSize,
  enqueueResearchCleanup,
  finishResearchCleanup,
  pendingResearchCleanup,
  unreferencedResearchFiles,
  type CleanupRow,
} from "../store/autoresearch-cleanup.ts";
import type { ResearchState } from "./autoresearch-state.ts";
import { coreState } from "./core-context.ts";
import { coreWorkerQuery } from "./core-mentions.ts";
import type { GatewayCore } from "./core.ts";

const capability = "autoresearch_cleanup_v1";
const transfer = Schema.is(researchTransfer);
const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const decode = Schema.decodeSync(Schema.fromJsonString(researchTransferResult));

type Admission = {
  users: number;
  cleaning?: Promise<void>;
  cursor: string;
};

const gates = new WeakMap<GatewayCore, Admission>();

function admission(core: GatewayCore): Admission {
  const gate = gates.get(core) ?? { users: 0, cursor: "0" };
  gates.set(core, gate);

  return gate;
}

// Users share admission across RPCs and the transaction saving their references.
// Only a cleanup pass needs exclusive access. An arriving user gets the next turn.
export async function withResearchFiles<T>(core: GatewayCore, use: () => Promise<T>): Promise<T> {
  const gate = admission(core);
  gate.users++;

  try {
    if (gate.cleaning) await gate.cleaning;

    return await use();
  } finally {
    gate.users--;
  }
}

// Run in the owner's deletion transaction before the trials cascade away.
export async function queueResearchCleanup(core: GatewayCore, state: ResearchState): Promise<void> {
  const { config, id } = state.run;

  if (!config.fleet && !config.scenarioPath) return;
  const { actions, options } = core[coreState];
  await actions.run(enqueueResearchCleanup(options.userId, config.projectId, id));
}

function available(core: GatewayCore, worker: string) {
  const link = core.link.connections.get(worker);

  return (
    link?.isOpen && link.hello.capabilities.includes("full_access") && link.hello.capabilities.includes(capability)
  );
}

async function remove(core: GatewayCore, row: CleanupRow, signal: AbortSignal) {
  if (signal.aborted || !available(core, row.worker)) return false;
  const scenario = row.kind === "scenario";
  const experimentId = scenario ? row.resource.slice(0, 36) : Bun.randomUUIDv7();
  const digest = scenario ? row.resource.slice(37) : row.resource;

  const command: ResearchTransfer = {
    verb: scenario ? "removeScenario" : "remove",
    scope: row.project,
    digest,
    bytes: row.bytes,
  };

  if (!transfer(command) || (scenario && (!uuid(experimentId) || row.resource[36] !== ":" || row.bytes !== 0)))
    return false;

  try {
    const result = await coreWorkerQuery(
      core,
      row.worker,
      {
        case: "evaluateResearch",
        value: { workspace: row.root, experimentId, timeoutSeconds: 10, transferJson: JSON.stringify(command) },
      },
      12_000,
      { requiredCapability: capability, signal },
    );

    const data = result.researchEvaluation;

    if (
      !data ||
      data.transferJson.length > 1024 ||
      data.transferChunk.length ||
      data.scenarioJson ||
      data.assetsJson ||
      data.revision ||
      data.durationMs ||
      data.metricsJson ||
      data.cache.length ||
      data.evidence
    )
      return false;
    const receipt = decode(data.transferJson, { onExcessProperty: "error" });

    return receipt.digest === digest && receipt.bytes === row.bytes && receipt.offset === -1;
  } catch {
    // An absent or invalid receipt leaves the intent durable. Removal is idempotent.
    return false;
  }
}

export async function cleanResearchFiles(core: GatewayCore, signal: AbortSignal): Promise<void> {
  const gate = admission(core);

  if (signal.aborted || gate.users || gate.cleaning) return;
  const online = [...core.link.connections.keys()].filter((id) => available(core, id));

  if (!online.length) return;
  const done = Promise.withResolvers<void>();
  gate.cleaning = done.promise;

  try {
    const { actions, options } = core[coreState];
    const owner = options.userId;
    const rows = await actions.run(pendingResearchCleanup(owner, online, gate.cursor));

    // Rotate past failures so one unavailable resource cannot block newer deletions.
    gate.cursor = rows.length === cleanupPageSize ? (rows.at(-1)?.cursor ?? "0") : "0";

    if (!rows.length || signal.aborted) return;
    const files = await actions.run(unreferencedResearchFiles(owner, rows));
    const receipts = await Promise.all(files.map((file) => remove(core, file, signal)));
    const confirmed = files.filter((_, i) => receipts[i]).map((file) => file.cursor);

    if (confirmed.length) await actions.run(finishResearchCleanup(owner, confirmed));
  } finally {
    delete gate.cleaning;
    done.resolve();
  }
}
