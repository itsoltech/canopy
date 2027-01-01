import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { create, isMessage } from "@bufbuild/protobuf";
import { CommandSchema, ResearchEvaluationSchema, ui, type ResearchEvaluation } from "@canopy/contracts";
import { researchTransfer } from "@canopy/domain/autoresearch";
import { parseObject, str } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { syncRun } from "@canopy/ui/autoresearch-client";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { Schema } from "effect";
import { attachedWorker } from "../../apps/worker/src/runtime/link.test-support.ts";
import {
  advance,
  config,
  finish,
  measurements,
  proposal,
  request,
  resetResearchGateway,
  revision,
  run,
  scriptWorker,
  settingsFor,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { commit, git } from "./support/worktrees.ts";

const temp = tempDirs();
const parseTransfer = Schema.decodeSync(Schema.fromJsonString(researchTransfer));
const digest = (data: string) => Bun.SHA256.hash(data, "hex");

const updated = {
  hello: {
    capabilities: [...worker.hello.capabilities, "autoresearch_v2", "autoresearch_files_v1", "autoresearch_cleanup_v1"],
  },
};

async function createFleetProject(
  gw: ScriptedTestGateway,
  remote: ScriptedTestGateway,
  primary = "/repo/search",
  secondary = "/compute/search",
) {
  const { api } = gw;
  const projectId = (await api.createProject({ name: "search" })).project!.id;

  const workspace = async (id: string, rootPath: string) =>
    (await api.createWorkspace({ projectId, workerId: id, rootPath })).workspace!.id;

  const workspaceId = await workspace(gw.workerId, primary);
  const extra = await workspace(remote.workerId, secondary);
  await api.updateWorktreeSettings({
    projectId,
    workerId: gw.workerId,
    settings: { location: "/trees", branchNaming: ui.BranchNaming.PREFIX },
  });

  const settings = {
    ...settingsFor(projectId, workspaceId, "measure"),
    shareCache: false,
    rounds: 2,
    fleet: { workspaceIds: [extra], parallelism: 2, dataPaths: [], outputPaths: [] },
  };

  return { settings, plans: researchPlans(request(gw)) };
}

async function fleet(cleanup: AsyncDisposableStack, primary = "/repo/search", secondary = "/compute/search") {
  const db = join(temp("canopy-fleet-gateway-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(db, key, { worker: updated });
  let active = gw;
  cleanup.defer(() => active.close());
  scriptWorker(gw);
  const { workerId, credential } = await gw.addWorker("compute");
  const remote = { ...gw, workerId, worker: await gw.connect(workerId, credential, undefined, updated) };

  const ready = await eventually(
    async () => (await gw.api.listModels({})).workers.some((w) => w.workerId === workerId && w.configVersion > 0n),
    Boolean,
  );

  expect(ready).toBe(true);
  const { settings, plans } = await createFleetProject(gw, remote, primary, secondary);

  async function reconnect() {
    const connected = await active.connect(workerId, credential, undefined, { ...updated, resumeJournal: true });
    expect(
      await eventually(
        async () =>
          (await active.api.listModels({})).workers.some((w) => w.workerId === workerId && w.configVersion > 0n),
        Boolean,
      ),
    ).toBe(true);

    return { ...active, workerId, worker: connected };
  }

  async function restart() {
    await gw.close();
    active = await openScriptedSqliteTestGateway(db, key, { worker: { ...updated, resumeJournal: true } }, gw);

    return { primary: active, secondary: await reconnect() };
  }

  return { gw, remote, settings, plans, reconnect, restart };
}

function score(latency: number) {
  return { researchEvaluation: { revision, durationMs: 3, metricsJson: JSON.stringify({ latency, recall: 98 }) } };
}

function baseline(gw: ScriptedTestGateway, head = revision) {
  gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

    if (cmd.preflight) return reply(true, { researchEvaluation: { revision: head } });

    if (cmd.candidateJson !== "{}") return reply(false);
    reply(true, score(100));
  });
}

async function proposePair(gw: ScriptedTestGateway, id: string) {
  const first = await turn(gw, id, 1, "research");
  await first.finish(proposal(8));
  const second = await turn(gw, id, 2, "research");
  expect(second.threadId).toBe(first.threadId);
  await second.finish(proposal(16));
  await advance(gw, id, (s) => s.phase === "measure");
}

async function pendingPair(
  cleanup: AsyncDisposableStack,
  gw: ScriptedTestGateway,
  remote: ScriptedTestGateway,
  repetitions: number,
) {
  scriptWorker(gw);
  const { settings, plans } = await createFleetProject(gw, remote);
  baseline(gw);
  baseline(remote);
  const checked = await plans.validate({ ...settings, repetitions });
  expect(checked.config.validatedRevision).toBe(revision);
  const { id } = await start(gw, checked.config);
  await proposePair(gw, id);
  expect(
    measurements(gw)
      .filter((cmd) => !cmd.preflight)
      .map((cmd) => cmd.candidateJson),
  ).toEqual(Array(repetitions).fill("{}"));
  expect(measurements(remote).filter((cmd) => !cmd.preflight)).toHaveLength(0);

  const held: { cmd: ResearchEvaluation; workerId: string; finish: (latency: number) => void }[] = [];

  for (const { worker: nodeWorker, workerId } of [gw, remote]) {
    nodeWorker.handlers.set("evaluateResearch", async (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema) || held.length >= 2 || cmd.repetition) return reply(false);
      const result = Promise.withResolvers<number>();
      held.push({ cmd, workerId, finish: result.resolve });
      reply(true, score(await result.promise));
    });
  }

  const job = gw.core.autoresearch.tick();
  cleanup.defer(async () => {
    for (const node of [gw, remote]) node.worker.handlers.set("evaluateResearch", (_, reply) => reply(false));

    for (const call of held) call.finish(100);
    await job;
  });

  // Neither worker can return until both commands have crossed their independent links.
  expect(
    await eventually(
      async () => held.length,
      (count) => count === 2,
    ),
  ).toBe(2);
  const first = held.find((call) => call.cmd.candidateJson === '{"batch":8}');
  const second = held.find((call) => call.cmd.candidateJson === '{"batch":16}');

  if (!first || !second) throw new Error("Expected both proposed batch sizes to reach the workers.");
  expect(first.workerId).not.toBe(second.workerId);
  expect(first.cmd.experimentId).not.toBe(second.cmd.experimentId);

  for (const call of held)
    expect(call.cmd).toMatchObject({
      preflight: false,
      revision,
      workspace: call.workerId === gw.workerId ? "/repo/search" : "/compute/search",
    });

  return { id, first, second, job };
}

// Keep the agent turns scripted, but run every file and evaluation command on a real, independent worker store.
async function localEvaluator(cleanup: AsyncDisposableStack, gw: ScriptedTestGateway) {
  const evaluator = await attachedWorker(temp("canopy-fleet-worker-"));
  cleanup.defer(evaluator.close);
  gw.worker.handlers.set("evaluateResearch", async (value, reply, commandId) => {
    if (!commandId || !isMessage(value, ResearchEvaluationSchema)) return reply(false);
    const command = create(CommandSchema, { commandId, kind: { case: "evaluateResearch", value } });
    const result = await evaluator.host.handleCommand(command);
    reply(result?.ok ?? false, result);
  });
}

function asset(path: string, data: Buffer) {
  return { path, digest: createHash("sha256").update(data).digest("hex"), bytes: data.length };
}

function checkWrites(gw: ScriptedTestGateway, projectId: string, expected: Buffer) {
  const chunks = measurements(gw).filter((cmd) => cmd.transferJson && parseTransfer(cmd.transferJson).verb === "write");
  expect(chunks.length).toBeGreaterThan(1);
  let offset = 0;

  for (const chunk of chunks) {
    expect(parseTransfer(chunk.transferJson)).toMatchObject({ scope: projectId, offset, bytes: expected.length });
    expect(chunk.transferChunk.length).toBeLessThanOrEqual(512 * 1024);
    offset += chunk.transferChunk.length;
  }

  expect(Buffer.concat(chunks.map((c) => c.transferChunk)).equals(expected)).toBe(true);
}

function part({ digest: d, bytes }: ReturnType<typeof asset>, offset: number, transferChunk?: Buffer) {
  return {
    researchEvaluation: {
      transferJson: JSON.stringify({ digest: d, bytes, offset }),
      ...(transferChunk && { transferChunk }),
    },
  };
}

describe("autoresearch fleet coordination, transfers, and cleanup", () => {
  let gw: ScriptedTestGateway;
  let remote: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker: updated });
    const { workerId, credential } = await gw.addWorker("compute");
    remote = { ...gw, workerId, worker: await gw.connect(workerId, credential, undefined, updated) };
    expect(
      await eventually(
        async () => (await gw.api.listModels({})).workers.some((w) => w.workerId === workerId && w.configVersion > 0n),
        Boolean,
      ),
    ).toBe(true);
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw, [remote.worker]);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("fleet validation checks both workspaces and refuses a different commit before running the evaluator", async () => {
    scriptWorker(gw);
    const { settings, plans } = await createFleetProject(gw, remote);
    baseline(gw);
    baseline(remote, "b".repeat(40));
    expect(await failure(plans.validate(settings))).toMatch(/verify.*commit/i);
    expect(measurements(gw).map((cmd) => [cmd.workspace, cmd.preflight])).toEqual([["/repo/search", true]]);
    expect(measurements(remote).map((cmd) => [cmd.workspace, cmd.preflight, cmd.revision])).toEqual([
      ["/compute/search", true, revision],
    ]);
  });

  test("two workers measure different proposals concurrently and rank them in round order across pause and resume", async () => {
    await using cleanup = new AsyncDisposableStack();
    const { id, first, second, job } = await pendingPair(cleanup, gw, remote, 1);
    const client = request(gw);
    const pending = await syncRun(client, id);
    expect(pending.infrastructure?.pending).toEqual([1, 2]);
    expect((await run(gw, id)).infrastructure).toEqual(pending.infrastructure);
    expect(pending.trials.map((t) => t.decision)).toEqual(["baseline", "pending", "pending"]);

    for (const [index, call] of [first, second].entries())
      expect(pending.infrastructure?.nodes.find((n) => n.workerId === call.workerId)).toMatchObject({
        status: "measuring",
        round: index + 1,
      });

    expect((await run(gw, id, "pause")).status).toBe("paused");
    // Both beat the baseline. Wait for the second score to be saved while the first is still outstanding.
    second.finish(80);

    const partial = await eventually(
      () => syncRun(client, id, pending),
      (s) => s.infrastructure?.nodes.some((n) => n.workerId === second.workerId && n.status === "ready") ?? false,
    );

    expect(partial).toMatchObject({ status: "paused", round: 0 });
    expect(partial.infrastructure?.nodes.find((n) => n.workerId === first.workerId)?.status).toBe("measuring");
    expect(partial.infrastructure?.nodes.find((n) => n.workerId === second.workerId)?.status).toBe("ready");
    expect(partial.trials[2]).toMatchObject({ decision: "pending", metrics: { latency: 80 } });
    first.finish(60);
    await job;
    await gw.core.autoresearch.tick();
    const saved = await syncRun(client, id, partial);
    expect(saved).toMatchObject({ status: "paused", round: 2, evaluatorMs: 9, infrastructure: { pending: [] } });
    expect(saved.trials.map((t) => [t.index, t.workerId, t.decision, t.metrics["latency"]])).toEqual([
      [0, gw.workerId, "baseline", 100],
      [1, first.workerId, "improved", 60],
      [2, second.workerId, "rejected", 80],
    ]);
    expect(gw.worker.started.size).toBe(2);
    expect(remote.worker.started.size).toBe(0);
    await run(gw, id, "resume");
    await (await turn(gw, id, 3, "report")).finish("Batch 8 had the lowest latency.");
    const done = await advance(gw, id, (s) => s.status === "completed");
    expect(done.stopReason).toBe("rounds");
    expect(done.trials.map((t) => t.candidateJson)).toEqual(["{}", '{"batch":8}', '{"batch":16}']);
  }, 30_000);

  test("stopping an active batch discards both late replies and cancels repetitions on both workers", async () => {
    await using cleanup = new AsyncDisposableStack();
    const { id, first, second, job } = await pendingPair(cleanup, gw, remote, 2);
    expect((await run(gw, id, "stop")).status).toBe("stopped");
    first.finish(60);
    second.finish(80);
    await job;
    await gw.core.autoresearch.tick();
    const stopped = await run(gw, id);
    expect(stopped).toMatchObject({ status: "stopped", round: 0, evaluatorMs: 6 });
    expect(stopped.trials.filter((t) => t.decision !== "pending").map((t) => t.index)).toEqual([0]);

    for (const node of [gw, remote]) {
      const calls = measurements(node).filter((cmd) => !cmd.preflight && cmd.candidateJson !== "{}");
      expect(calls.map((cmd) => cmd.repetition)).toEqual([0]);
    }

    expect(gw.worker.started.size).toBe(2);
    expect(await failure(run(gw, id, "resume"))).toMatch(/ended/i);
  }, 30_000);

  test("the gateway relays a pinned input to another worker and restores that trial’s binary output on the primary", async () => {
    await using cleanup = new AsyncDisposableStack();
    scriptWorker(gw);
    const primary = realpathSync.native(temp("canopy-fleet-primary-"));
    const secondary = realpathSync.native(temp("canopy-fleet-secondary-"));
    git(primary, "init", "-q", "-b", "main");
    const evaluator = "score.js";

    const head = commit(
      primary,
      evaluator,
      `
    const fs = require("node:fs");
    const e = process.env;
    const data = fs.readFileSync(e.AUTORESEARCH_DATA_DIR + "/data/raw.bin");
    const { batch = 0 } = JSON.parse(fs.readFileSync(e.AUTORESEARCH_CANDIDATE_PATH));
    const output = Buffer.concat([data, Buffer.of(batch)]);
    fs.writeFileSync(e.AUTORESEARCH_ARTIFACT_DIR + "/model.bin", output);
    fs.writeFileSync(e.AUTORESEARCH_METRICS_PATH, JSON.stringify({ metrics: { latency: 100 - batch, recall: 98 } }));
  `,
    );

    git(secondary, "clone", "-q", "--no-local", primary, ".");
    const data = Buffer.alloc(512 * 1024 + 17, 0xff);
    data[0] = 0;
    data[data.length - 1] = 42;
    const input = asset("data/raw.bin", data);
    mkdirSync(join(primary, "data"));
    writeFileSync(join(primary, input.path), data);
    expect(existsSync(join(secondary, input.path))).toBe(false);
    const { settings, plans } = await createFleetProject(gw, remote, primary, secondary);
    await localEvaluator(cleanup, gw);
    await localEvaluator(cleanup, remote);

    const checked = await plans.validate({
      ...settings,
      evaluator,
      fleet: { ...settings.fleet, dataPaths: [input.path], outputPaths: ["model.bin"] },
    });

    expect(checked.config.fleet?.inputs).toEqual([input]);
    expect(checked.revision).toBe(head);
    // The byte count is unchanged. Start must check the actual content against the validated digest.
    writeFileSync(join(primary, input.path), Buffer.alloc(data.length));
    expect(await failure(start(gw, checked.config))).toMatch(/input files changed/i);
    writeFileSync(join(primary, input.path), data);
    const { id } = await start(gw, checked.config);
    await proposePair(gw, id);
    await (await turn(gw, id, 3, "report")).finish("Compared both models.");
    const result = await advance(gw, id, (s) => s.status === "completed");
    const trial = result.trials.find((t) => t.workerId === remote.workerId);

    if (!trial || ![1, 2].includes(trial.index)) throw new Error("The second worker did not measure a proposal.");
    const model = Buffer.concat([data, Buffer.of(trial.index === 1 ? 8 : 16)]);
    const output = asset("model.bin", model);
    const transferredBytes = input.bytes + output.bytes;
    expect(trial).toMatchObject({ artifacts: [output], transferredBytes, reusedBytes: 0 });
    expect(result.infrastructure?.nodes.find((n) => n.workerId === remote.workerId)).toMatchObject({
      completed: 1,
      transferredBytes,
      reusedBytes: 0,
    });
    checkWrites(remote, settings.projectId, data);
    expect(existsSync(join(secondary, input.path))).toBe(false);

    const restore = async (index: number, path: string) => {
      const response = await request(gw)("restore", id, JSON.stringify({ index }));
      const directory = str(parseObject(response)["path"]);
      expect(directory).toMatch(/^\.canopy-research\/[a-f0-9-]{36}$/);

      return readFileSync(resolve(primary, directory, path));
    };

    expect((await restore(trial.index, output.path)).equals(model)).toBe(true);
    checkWrites(gw, settings.projectId, model);
    writeFileSync(join(primary, input.path), "edited after the run");
    expect((await restore(-1, input.path)).equals(data)).toBe(true);
    expect(readFileSync(join(primary, input.path), "utf8")).toBe("edited after the run");

    // Both files exist in the same project store, but the input isn't an artifact of this round.
    const savedOutput = { runId: id, index: trial.index, path: output.path };

    const validateReuse = (index: number) =>
      plans.validate({
        ...settings,
        evaluator,
        fleet: { ...settings.fleet, reuse: [savedOutput, { runId: id, index, path: input.path }] },
      });

    expect(await failure(validateReuse(trial.index))).toMatch(/saved files/i);
    const next = await validateReuse(-1);
    expect(next.config.fleet?.inputs).toEqual([output, input]);
  }, 30_000);

  test("an automatic implementer builds distinct trials and the last numbered cache feeds the next partial batch", async () => {
    scriptWorker(gw);
    const { settings, plans } = await createFleetProject(gw, remote);
    const seen = new Map<string, number[]>();

    for (const host of [gw, remote]) {
      host.worker.handlers.set("evaluateResearch", (cmd, reply) => {
        if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

        if (cmd.preflight) return reply(true, { researchEvaluation: { revision } });
        seen.set(cmd.candidateJson, Array.from(cmd.cache));
        const batch = Number(parseObject(cmd.candidateJson)["batch"] ?? 0);
        reply(true, { researchEvaluation: { ...score(100 - batch).researchEvaluation, cache: Uint8Array.of(batch) } });
      });
    }

    const checked = await plans.validate({ ...settings, rounds: 3, shareCache: true, autoAgents: true });
    const { id } = await start(gw, checked.config);

    for (const [i, n] of [8, 16, 24].entries()) {
      const researcher = await turn(gw, id, i * 2 + 1, "research");

      if (i === 1) expect(researcher.prompt).toContain("Pending trials 1");
      const parent = i === 2 ? 2 : 0;
      await researcher.finish(
        "## Parent\n" + parent + "\n## Hypothesis\nBatch " + n + " reduces latency.\n## Analysis\nUse larger requests.",
      );
      const pending = await advance(gw, id, (s) => !!s.implementing && gw.worker.started.size >= i * 2 + 2);
      const implementer = pending.implementerThreadId!;
      expect(implementer).not.toBe(researcher.threadId);
      expect(pending.round).toBe(i === 2 ? 2 : 0);
      const turnId = Array.from(gw.worker.started.keys())[i * 2 + 1]!;
      await finish(gw, implementer, turnId, "## Parameters\n- batch: " + n);
    }

    const done = await advance(gw, id, (s) => s.phase === "report");
    expect(done.trials.map((t) => [t.index, t.parentIndex, t.metrics["latency"]])).toEqual([
      [0, undefined, 100],
      [1, 0, 92],
      [2, 0, 84],
      [3, 2, 76],
    ]);
    expect(seen.get("{}")).toEqual([]);
    expect(seen.get('{"batch":8}')).toEqual([0]);
    expect(seen.get('{"batch":16}')).toEqual([0]);
    expect(seen.get('{"batch":24}')).toEqual([16]);
    expect(done.infrastructure?.pending).toEqual([]);
    expect(done.stopReason).toBe("rounds");
  }, 30_000);

  test("deletion still targets a measured output when the transfer failed before the trial saved its artifacts", async () => {
    const settings = await config(gw, "measure");
    const file = { digest: digest("abc"), bytes: 3 };
    const assetsJson = JSON.stringify([{ path: "model", ...file }]);
    gw.worker.handlers.set("evaluateResearch", (value, reply) => {
      if (!isMessage(value, ResearchEvaluationSchema)) return reply(false);

      if (value.preflight) return reply(true, { researchEvaluation: { revision } });

      if (value.transferJson) {
        const { verb } = parseTransfer(value.transferJson);
        const transferJson = JSON.stringify({ ...file, offset: verb === "probe" ? 1 : -1 });

        return reply(true, { researchEvaluation: { transferJson } });
      }

      const metricsJson = JSON.stringify({ latency: 1, recall: 99 });
      reply(true, { researchEvaluation: { revision, metricsJson, assetsJson } });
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
      .map((cmd) => parseTransfer(cmd.transferJson));

    expect(transfers).toEqual([
      { scope: settings.projectId, verb: "probe", ...file },
      { scope: settings.projectId, verb: "remove", ...file },
    ]);
  }, 15_000);
});

test("reconnecting before the other trial finishes and restarting resumes an artifact at its saved offset without replaying either measurement", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { gw, remote, settings, plans, reconnect, restart } = await fleet(cleanup);
  baseline(gw);
  baseline(remote);
  const data = Buffer.from("PAR1sample");
  const output = asset("part.parquet", data);
  const checked = await plans.validate({ ...settings, fleet: { ...settings.fleet, outputPaths: [output.path] } });
  const { id } = await start(gw, checked.config);
  await proposePair(gw, id);

  // The primary is still measuring when the second chunk's read loses its connection.
  let finishPrimary: (() => void) | undefined;
  let dropped = false;
  let received = Buffer.alloc(0);
  gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

    if (!cmd.transferJson) {
      finishPrimary = () => reply(true, score(70));

      return;
    }

    const action = parseTransfer(cmd.transferJson);

    if (action.verb === "probe") return reply(true, part(output, -1));

    if (action.verb !== "write" || action.offset !== 0) return reply(false);
    received = Buffer.from(cmd.transferChunk);
    reply(true, part(output, received.length));
  });
  remote.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

    if (!cmd.transferJson)
      return reply(true, {
        researchEvaluation: { ...score(60).researchEvaluation, assetsJson: JSON.stringify([output]) },
      });
    const action = parseTransfer(cmd.transferJson);

    if (action.verb === "probe") return reply(true, part(output, data.length));

    if (action.verb !== "read") return reply(false);

    if (action.offset === 0) return reply(true, part(output, 4, data.subarray(0, 4)));
    remote.worker.link.close();
    dropped = true;
  });
  const job = gw.core.autoresearch.tick();

  try {
    expect(await eventually(async () => dropped && !!finishPrimary, Boolean)).toBe(true);
    expect(received.toString()).toBe("PAR1");
    expect(await eventually(async () => !gw.core.link.connections.get(remote.workerId)?.isOpen, Boolean)).toBe(true);
    await reconnect();
  } finally {
    finishPrimary?.();
    await job;
  }

  expect(await run(gw, id)).toMatchObject({ status: "running", round: 0 });
  const { primary, secondary } = await restart();
  const offsets: number[] = [];
  primary.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema) || !cmd.transferJson) return reply(false);
    const action = parseTransfer(cmd.transferJson);

    if (action.verb === "probe") return reply(true, part(output, received.length));

    if (action.verb !== "write" || action.offset !== received.length) return reply(false);
    received = Buffer.concat([received, cmd.transferChunk]);
    reply(true, part(output, received.length));
  });
  secondary.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema) || !cmd.transferJson) return reply(false);
    const action = parseTransfer(cmd.transferJson);

    if (action.verb === "probe") return reply(true, part(output, data.length));

    if (action.verb !== "read" || action.offset === undefined) return reply(false);
    offsets.push(action.offset);
    reply(true, part(output, data.length, data.subarray(action.offset)));
  });
  const done = await advance(primary, id, (s) => s.round === 2);
  expect(offsets).toEqual([4]);
  expect(received.equals(data)).toBe(true);
  expect(done.trials.find((t) => t.workerId === remote.workerId)).toMatchObject({
    artifacts: [output],
    metrics: { latency: 60 },
    decision: "improved",
    reusedBytes: 4,
    transferredBytes: data.length - 4,
  });
  expect([...measurements(primary), ...measurements(secondary)].filter((cmd) => !cmd.transferJson)).toHaveLength(0);
}, 30_000);

test("a restart with one unknown measurement does not dispatch the other trial waiting on an input", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { gw, remote, settings, plans, restart } = await fleet(cleanup);
  const input = asset("part.parquet", Buffer.from("PAR1"));
  baseline(remote);
  const primaryMeasurement = Promise.withResolvers<void>();
  const remoteProbe = Promise.withResolvers<void>();
  gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

    if (cmd.preflight) return reply(true, { researchEvaluation: { revision } });

    if (cmd.transferJson) return reply(true, part(input, input.bytes));

    if (cmd.candidateJson === "{}") return reply(true, score(100));
    primaryMeasurement.resolve();
  });
  const checked = await plans.validate({ ...settings, fleet: { ...settings.fleet, dataPaths: [input.path] } });
  const { id } = await start(gw, checked.config);
  await proposePair(gw, id);
  remote.worker.handlers.set("evaluateResearch", (cmd, reply) => {
    if (
      !isMessage(cmd, ResearchEvaluationSchema) ||
      !cmd.transferJson ||
      parseTransfer(cmd.transferJson).verb !== "probe"
    )
      return reply(false);
    remoteProbe.resolve();
  });
  const job = gw.core.autoresearch.tick();
  await Promise.all([primaryMeasurement.promise, remoteProbe.promise]);
  await gw.core.autoresearch.stop();
  await job;
  const { primary, secondary } = await restart();
  secondary.worker.handlers.set("evaluateResearch", (_, reply) => reply(false));
  await primary.core.autoresearch.tick();
  const result = await run(primary, id);
  expect(result.status).toBe("failed");
  expect(result.error).toMatch(/lost contact during measurement/i);
  expect([...measurements(primary), ...measurements(secondary)]).toHaveLength(0);
}, 30_000);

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

  const head = commit(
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

    if (value.preflight) return reply(true, { researchEvaluation: { revision: head } });
    const op = parseTransfer(value.transferJson);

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
      const op = value.transferJson ? parseTransfer(value.transferJson) : undefined;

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
