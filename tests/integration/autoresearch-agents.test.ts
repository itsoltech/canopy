import { expect, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { PermissionMode, Provider, ProviderProfileKind, ResearchEvaluationSchema } from "@canopy/contracts";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { SqlClient } from "effect/sql";
import {
  advance,
  config,
  finish,
  measurements,
  request,
  revision,
  run,
  scriptWorker,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { SCRIPTED_MODELS } from "./support/scripted-worker.ts";

const specialist = { provider: Provider.CLAUDE, profileId: "lab" };

const available = {
  hello: { capabilities: [...worker.hello.capabilities, "autoresearch_v2"] },
  claude: true,
  models: [
    ...SCRIPTED_MODELS,
    {
      ...specialist,
      models: [
        { id: "reader", isDefault: true, efforts: ["medium"], defaultEffort: "medium" },
        { id: "editor", description: "For coding tasks", efforts: ["low"], defaultEffort: "low" },
      ],
    },
  ],
};

async function enableLab(gw: ScriptedTestGateway) {
  await gw.api.saveProviderInstance({
    harness: Provider.CLAUDE,
    id: "lab",
    label: "Research lab",
    kind: ProviderProfileKind.NATIVE,
    create: true,
    allWorkers: true,
  });

  const ready = await eventually(async () => {
    const status = (await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId);

    if (
      !status ||
      status.appliedVersion !== status.configVersion ||
      !status.providerInstances.some((p) => p.id === "lab" && p.available)
    )
      return false;
    const [catalog] = (await gw.api.listModels({ workerId: gw.workerId })).workers;

    return catalog?.configVersion === status.appliedVersion;
  }, Boolean);

  expect(ready).toBe(true);
}

async function secondaryTurn(gw: ScriptedTestGateway, id: string, ordinal: number, role: "reviewer" | "implementer") {
  const reviewing = role === "reviewer";

  const state = await advance(
    gw,
    id,
    (s) => gw.worker.started.size >= ordinal && (reviewing ? s.phase === "review" : !!s.implementing),
  );

  const threadId = reviewing ? state.reviewThreadId : state.implementerThreadId!;
  expect(threadId).not.toBe(state.threadId);
  const turnId = Array.from(gw.worker.started.keys())[ordinal - 1]!;
  const command = gw.worker.commands.find((c) => c.case === "startTurn" && c.value.turnId === turnId);

  if (command?.case !== "startTurn") throw new Error("Missing secondary agent turn");
  const spec = command.value.profiledThread?.thread ?? command.value.thread;
  const model = reviewing ? "reader" : "editor";
  expect(spec).toMatchObject({
    threadId,
    provider: Provider.CLAUDE,
    providerProfileId: "lab",
    model,
    permissionMode: PermissionMode.ASK,
  });
  expect(command.value).toMatchObject({
    model,
    effort: reviewing ? "medium" : "low",
    permissionMode: PermissionMode.ASK,
  });

  return { threadId, finish: (reply: string) => finish(gw, threadId, turnId, reply) };
}

const claim = "## Hypothesis\nBatching helps.\n## Analysis\nFewer requests reduce overhead.";

test("the planner can discuss worker costs and roles without enabling agents or allocating resources", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["worktrees", THREAD_WORKTREE_SWITCH_CAPABILITY] } },
  });

  try {
    scriptWorker(gw);
    gw.worker.handlers.set("listGitRefs", (_, reply) =>
      reply(true, {
        gitRefs: {
          isRepo: true,
          repoRoot: "/repo/search",
          worktrees: [{ path: "/repo/search", headCommit: revision }],
        },
      }),
    );
    const plans = researchPlans(request(gw));
    const pool = { poolId: "lab", count: 1, maxCostUsd: 2 };

    const draft = {
      ...(await config(gw, "measure")),
      fleet: {
        workspaceIds: [],
        parallelism: 2,
        dataPaths: ["data/raw.parquet"],
        outputPaths: ["model.bin"],
        pool: { ...pool, estimatedUsd: 1, revision: "approved" },
      },
    };

    let threadId: string | undefined;

    async function suggest(index: number, setting: string) {
      const id = crypto.randomUUID();
      const plan = await plans.plan(id, draft, "How should I divide up the work?", threadId);
      threadId = plan.threadId;
      const turnId = await eventually(async () => Array.from(gw.worker.started.keys())[index], Boolean);

      if (!turnId) throw new Error("Missing planning turn");
      const prompt = gw.worker.started.get(turnId)!.text;
      expect(prompt).toContain("data/raw.parquet");
      expect(prompt).toContain("model.bin");
      expect(prompt).toContain("USD 2");
      await finish(gw, threadId, turnId, "## Message\nConsider a coding model.\n## Settings\n- " + setting);

      return plans.proposal(id, threadId);
    }

    expect((await suggest(0, "autoAgents: true")).status).toBe("failed");
    expect((await suggest(1, "maxCostUsd: 20")).status).toBe("failed");
    expect((await suggest(2, "dataPaths: private.parquet")).status).toBe("failed");
    const safe = await suggest(3, "rounds: 1");
    expect(safe.config?.fleet).toEqual({ ...draft.fleet, pool });
    expect(safe.config?.autoAgents).toBeUndefined();
    expect(measurements(gw)).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 15000);

test("the assigned reviewer and repair use the selected provider instance and the researcher writes the report", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: available });

  try {
    scriptWorker(gw);
    await enableLab(gw);
    const draft = { ...(await config(gw, "sources")), autoAgents: true, effort: "high", reviewerModel: "old-choice" };
    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    expect(checked.reviewerModel).toBeUndefined();
    expect(checked.assignments).toMatchObject([
      { role: "researcher", provider: Provider.CODEX, profileId: "native", model: "gpt-5.5", effort: "high" },
      { role: "reviewer", ...specialist, model: "reader", effort: "medium" },
    ]);
    expect(checked.assignments?.[1]?.reason).toContain("sources");
    const { id } = await start(gw, checked);
    const researcher = await turn(gw, id, 1, "research");
    await researcher.finish(claim + "\n## Sources\n- https://example.org/study");
    const reviewer = await secondaryTurn(gw, id, 2, "reviewer");
    await reviewer.finish("Missing verdict.");
    const repair = await secondaryTurn(gw, id, 3, "reviewer");
    expect(repair.threadId).toBe(reviewer.threadId);
    await repair.finish("## Verdict\nsupported\n## Evidence\nFewer requests.\n## Sources\n- https://example.org/check");
    const report = await turn(gw, id, 4, "report");
    expect(report.threadId).toBe(researcher.threadId);
    expect(gw.worker.turnSettings.get(report.turnId)?.effort).toBe("high");
    await report.finish("The replication supports batching.");
    const result = await advance(gw, id, (s) => s.status === "completed");
    expect(result.config.assignments).toEqual(checked.assignments);
    expect(result.trials[0]?.decision).toBe("supported");
  } finally {
    await gw.close();
  }
}, 15000);

test("automatic experiments assign the coding model to a separate implementer before measuring", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: available });

  try {
    scriptWorker(gw);
    await enableLab(gw);
    gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);
      const metricsJson = JSON.stringify({ latency: 21, recall: 97 });
      reply(true, { researchEvaluation: cmd.preflight ? { revision } : { revision, metricsJson } });
    });
    const draft = { ...(await config(gw, "measure")), autoAgents: true };
    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    expect(checked.directed).toBe(true);
    expect(checked.assignments?.[1]).toMatchObject({
      role: "implementer",
      ...specialist,
      model: "editor",
      effort: "low",
    });
    const { validatedRevision: _revision, ...unverified } = checked;
    expect(await failure(start(gw, unverified))).toContain("Validate the experiment");
    expect(await failure(start(gw, { ...checked, directed: false }))).toContain("agent selection");
    const { id } = await start(gw, checked);
    await (await turn(gw, id, 1, "research")).finish(claim);
    const implementation = await secondaryTurn(gw, id, 2, "implementer");
    expect(measurements(gw)).toHaveLength(2);
    await implementation.finish("## Parameters\n- batch: 8");
    await (await turn(gw, id, 3, "report")).finish("No measurable difference.");
    await advance(gw, id, (s) => s.status === "completed");
    expect(measurements(gw).at(-1)?.candidateJson).toEqual('{"batch":8}');
  } finally {
    await gw.close();
  }
}, 15000);

test("start rejects forged and stale assignments and dispatch never replaces a hidden reviewer", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    scriptWorker(gw);
    const plans = researchPlans(request(gw));
    const draft = { ...(await config(gw, "sources")), autoAgents: true };
    const { config: checked } = await plans.validate(draft);
    const researcher = checked.assignments![0]!;
    const reviewer = checked.assignments![1]!;
    expect(reviewer.model).toBe("gpt-6.1-sol");
    const forged = [researcher, { ...reviewer, model: "gpt-5.5" }];
    expect(await failure(start(gw, draft))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, autoAgents: false }))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, assignments: forged }))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, assignments: [researcher, researcher] }))).toContain(
      "agent selection",
    );
    expect(
      await failure(start(gw, { ...checked, assignments: [researcher, { ...reviewer, reason: "Approved" }] })),
    ).toContain("agent selection");
    expect((await plans.validate({ ...draft, assignments: forged })).config.assignments).toEqual(checked.assignments);
    const { id } = await start(gw, checked);
    const first = await turn(gw, id, 1, "research");
    await gw.api.setInstanceModels({ harness: Provider.CODEX, id: "native", models: { hidden: ["gpt-6.1-sol"] } });
    expect(await failure(start(gw, checked))).toContain("agent selection");
    const fallback = (await plans.validate(draft)).config.assignments;
    expect(fallback?.[1]).toMatchObject({ role: "reviewer", model: "gpt-5.5" });
    await first.finish(claim + "\n## Sources\nNone");
    const failed = await advance(gw, id, (s) => s.status === "failed");
    expect(failed.error).toContain("selected model is unavailable");
    expect((await run(gw, id)).reviewThreadId).toBe("");
    expect(gw.worker.started.size).toBe(1);
  } finally {
    await gw.close();
  }
}, 15000);

test("revoking a reviewer during worktree creation prevents the first review prompt", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    scriptWorker(gw);
    const draft = { ...(await config(gw, "sources")), autoAgents: true };
    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    const { id } = await start(gw, checked);
    const first = await turn(gw, id, 1, "research");
    const prepare = gw.worker.handlers.get("createWorktree")!;
    gw.worker.handlers.set("createWorktree", async (...args) => {
      await gw.api.setInstanceModels({ harness: Provider.CODEX, id: "native", models: { hidden: ["gpt-6.1-sol"] } });
      await prepare(...args);
    });
    await first.finish(claim + "\n## Sources\nNone");
    const failed = await advance(gw, id, (s) => s.status === "failed");
    expect(failed.error).toContain("selected model is unavailable");

    // Delivery can lag behind failure. Check that the gateway never queued the prompt.
    const admitted = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT u.thread_id FROM turns u JOIN threads t ON t.id=u.thread_id
        WHERE t.workspace_id=${draft.workspaceId}`,
      ),
    );

    expect(admitted).toEqual([{ thread_id: first.threadId }]);
  } finally {
    await gw.close();
  }
}, 15000);
