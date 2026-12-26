import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, isMessage } from "@bufbuild/protobuf";
import { CommandSchema, ResearchEvaluationSchema, ui } from "@canopy/contracts";
import { researchTransfer } from "@canopy/domain/autoresearch";
import { parseObject, str } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { Schema } from "effect";
import { attachedWorker } from "../../apps/worker/src/runtime/link.test-support.ts";
import {
  config,
  measurements,
  request,
  revision as head,
  run,
  settingsFor,
  start,
  worker,
} from "./support/autoresearch.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { commit, git } from "./support/worktrees.ts";

const temp = tempDirs();
const decode = Schema.decodeSync(Schema.fromJsonString(researchTransfer));
const digest = (data: string) => Bun.SHA256.hash(data, "hex");

const capabilities = [
  ...worker.hello.capabilities,
  "autoresearch_v2",
  "autoresearch_files_v1",
  "autoresearch_cleanup_v1",
];

const updated = { hello: { capabilities } };

test("deletion keeps inputs and trial outputs pinned by a concurrent start and retries unconfirmed cleanup after restart", async () => {
  await using cleanup = new AsyncDisposableStack();
  const rootPath = realpathSync.native(temp("canopy-cleanup-project-"));
  const data = temp("canopy-cleanup-worker-");
  const evaluator = await attachedWorker(data);
  cleanup.defer(evaluator.close);
  const db = join(temp("canopy-cleanup-gateway-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(db, key, { worker: updated });
  let active = gw;
  cleanup.defer(() => active.close());
  const projectId = (await gw.api.createProject({ name: "search" })).project!.id;
  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;
  await gw.api.updateWorktreeSettings({
    projectId,
    workerId: gw.workerId,
    settings: { location: "/trees", branchNaming: ui.BranchNaming.PREFIX },
  });
  const settings = { ...settingsFor(projectId, workspaceId, "measure"), evaluator: "score.js", shareCache: false };
  const store = (dataValue: string) => join(data, "autoresearch-files-v1", projectId, digest(dataValue));
  git(rootPath, "init", "-q", "-b", "main");

  const revision = commit(
    rootPath,
    settings.evaluator,
    `
    const fs = require("node:fs");
    const e = process.env;
    fs.writeFileSync(e.AUTORESEARCH_ARTIFACT_DIR + "/model", "shared");
    fs.writeFileSync(e.AUTORESEARCH_ARTIFACT_DIR + "/scratch", "unique");
    fs.writeFileSync(e.AUTORESEARCH_METRICS_PATH, JSON.stringify({ metrics: { latency: 1, recall: 99 } }));
  `,
  );

  writeFileSync(join(rootPath, "input"), "original");

  const { workerId, credential } = await gw.addWorker("secondary");
  const remote = await gw.connect(workerId, credential, undefined, updated);

  const ready = await eventually(
    async () => (await gw.api.listModels({})).workers.some((w) => w.workerId === workerId && w.configVersion > 0n),
    Boolean,
  );

  expect(ready).toBe(true);
  const secondary = (await gw.api.createWorkspace({ projectId, workerId, rootPath: "/compute" })).workspace!.id;
  const secondaryRemovals: string[] = [];
  remote.handlers.set("evaluateResearch", (value, reply) => {
    if (!isMessage(value, ResearchEvaluationSchema)) return reply(false);

    if (value.preflight) return reply(true, { researchEvaluation: { revision } });
    const op = decode(value.transferJson);

    if (op.verb !== "remove" || !op.digest || op.scope !== projectId) return reply(false);
    secondaryRemovals.push(op.digest);
    const transferJson = JSON.stringify({ digest: op.digest, bytes: op.bytes, offset: -1 });
    reply(true, { researchEvaluation: { transferJson } });
  });

  const release = Promise.withResolvers<void>();
  const removals: string[] = [];
  let delay = false;
  let probing = false;

  const forward = (gateway: ScriptedTestGateway) => {
    gateway.worker.handlers.set("evaluateResearch", async (value, reply, commandId) => {
      if (!commandId || !isMessage(value, ResearchEvaluationSchema)) return reply(false);
      const op = value.transferJson ? decode(value.transferJson) : undefined;

      if (delay && op?.verb === "probe") {
        probing = true;
        await release.promise;
      }

      if (op?.verb === "remove" && op.digest) {
        removals.push(op.digest);

        if (gateway === gw) {
          // A successful RPC with a probe receipt must never acknowledge a deletion.
          const transferJson = JSON.stringify({ digest: op.digest, bytes: op.bytes, offset: op.bytes });

          return reply(true, { researchEvaluation: { transferJson } });
        }
      }

      const command = create(CommandSchema, { commandId, kind: { case: "evaluateResearch", value } });
      const result = await evaluator.host.handleCommand(command);
      reply(result?.ok ?? false, result);
    });
  };

  forward(gw);
  const plans = researchPlans(request(gw));

  const first = await plans.validate({
    ...settings,
    fleet: { workspaceIds: [secondary], parallelism: 1, dataPaths: ["input"], outputPaths: ["model", "scratch"] },
  });

  const { id } = await start(gw, first.config);
  await gw.core.autoresearch.tick();
  expect((await run(gw, id, "stop")).status).toBe("stopped");
  expect(readFileSync(store("unique"), "utf8")).toBe("unique");

  const reuse = [
    { runId: id, index: -1, path: "input" },
    { runId: id, index: 0, path: "model" },
  ];

  const next = await plans.validate({
    ...settings,
    fleet: { workspaceIds: [], parallelism: 1, dataPaths: [], outputPaths: [], reuse },
  });

  // Hold a probe after the source has been resolved, before the new run can save its references.
  delay = true;
  const starting = start(gw, next.config);
  let second;

  try {
    expect(await eventually(async () => probing, Boolean)).toBe(true);
    await gw.api.autoresearch({ action: "delete", runId: id });
    await gw.core.autoresearch.tick();
    expect(removals).toEqual([]);
  } finally {
    release.resolve();
    second = await starting;
  }

  await run(gw, second.id, "stop");
  await gw.core.autoresearch.tick();
  expect(removals).toEqual([digest("unique")]);
  // The secondary can have a copy of the input. Only the primary needs to retain it.
  expect(secondaryRemovals).toEqual([digest("original")]);

  await gw.close();
  active = await openScriptedSqliteTestGateway(db, key, { worker: { ...updated, resumeJournal: true } }, gw);
  forward(active);
  await active.core.autoresearch.tick();
  expect(existsSync(store("unique"))).toBe(false);
  const restored = await request(active)("restore", second.id, JSON.stringify({ index: -1 }));
  const directory = join(rootPath, str(parseObject(restored)["path"]));
  expect(readFileSync(join(directory, "input"), "utf8")).toBe("original");
  expect(readFileSync(join(directory, "model"), "utf8")).toBe("shared");

  await active.api.autoresearch({ action: "delete", runId: second.id });
  await active.core.autoresearch.tick();
  expect(existsSync(store("shared"))).toBe(false);
  expect(existsSync(store("original"))).toBe(false);
  expect(readFileSync(join(rootPath, "input"), "utf8")).toBe("original");
  expect(readFileSync(join(directory, "model"), "utf8")).toBe("shared");
}, 30_000);

test("deletion still targets a measured output when the transfer failed before the trial saved its artifacts", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    const settings = await config(gw, "measure");
    const file = { digest: digest("abc"), bytes: 3 };
    const assetsJson = JSON.stringify([{ path: "model", ...file }]);
    gw.worker.handlers.set("evaluateResearch", (value, reply) => {
      if (!isMessage(value, ResearchEvaluationSchema)) return reply(false);

      if (value.preflight) return reply(true, { researchEvaluation: { revision: head } });

      if (value.transferJson) {
        const { verb } = decode(value.transferJson);
        const transferJson = JSON.stringify({ ...file, offset: verb === "probe" ? 1 : -1 });

        return reply(true, { researchEvaluation: { transferJson } });
      }

      const metricsJson = JSON.stringify({ latency: 1, recall: 99 });
      reply(true, { researchEvaluation: { revision: head, metricsJson, assetsJson } });
    });

    const checked = await researchPlans(request(gw)).validate({
      ...settings,
      shareCache: false,
      fleet: { workspaceIds: [], parallelism: 1, dataPaths: [], outputPaths: ["model"] },
    });

    const { id } = await start(gw, checked.config);
    await gw.core.autoresearch.tick();
    expect(await run(gw, id)).toMatchObject({ status: "failed" });
    await gw.api.autoresearch({ action: "delete", runId: id });
    await gw.core.autoresearch.tick();

    const transfers = measurements(gw)
      .filter((cmd) => cmd.transferJson)
      .map((cmd) => decode(cmd.transferJson));

    expect(transfers).toEqual([
      { scope: settings.projectId, verb: "probe", ...file },
      { scope: settings.projectId, verb: "remove", ...file },
    ]);
  } finally {
    await gw.close();
  }
}, 15_000);
