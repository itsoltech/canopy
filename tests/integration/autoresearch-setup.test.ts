import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { expect, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { PermissionMode, ResearchEvaluationSchema } from "@canopy/contracts";
import { parseObject } from "@canopy/domain/json";
import { loadTrials, syncRun } from "@canopy/ui/autoresearch-client";
import { applyPlanValues, paretoTrials, planValues, researchPlans } from "@canopy/ui/autoresearch-plans";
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
import { failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const tempDir = tempDirs();
const updated = { hello: { capabilities: [...worker.hello.capabilities, "autoresearch_v2"] } };

async function implementer(gw: ScriptedTestGateway, id: string, ordinal: number) {
  const current = await advance(gw, id, (s) => !!s.implementing && gw.worker.started.size >= ordinal);
  const threadId = current.implementerThreadId!;
  expect(threadId).not.toBe(current.threadId);
  const turnId = Array.from(gw.worker.started.keys())[ordinal - 1]!;
  expect(gw.worker.turnSettings.get(turnId)).toEqual({ model: "gpt-6.1-sol", effort: "high" });

  return (reply: string) => finish(gw, threadId, turnId, reply);
}

test("a directed proposal is repaired in the implementation thread, measured independently and reused as a pinned baseline", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    scriptWorker(gw);
    const client = request(gw);
    const plans = researchPlans(client);

    const settings = applyPlanValues(
      { ...(await config(gw, "measure")), directed: true, rounds: 2, strategy: "explore" },
      {
        implementerModel: "gpt-6.1-sol",
        implementerEffort: "high",
        mutablePaths: "src",
        protectedPaths: "src/test.py",
        containerImage: "python:3.12",
        guards: "memory <= 32",
        objectives: "recall max",
        minimumDelta: "0.1",
        sweep: "size = 2, 4",
      },
    );

    const trace = [
      { latency: 1, recall: 98, memory: 22 },
      { latency: 0.9, recall: 95, memory: 20 },
      { latency: 0.5, recall: 99, memory: 33 },
      { latency: 0.8, recall: 97, memory: 22 },
    ];

    gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

      if (cmd.preflight) return reply(true, { researchEvaluation: { revision } });
      reply(true, { researchEvaluation: { revision, metricsJson: JSON.stringify(trace.shift()), durationMs: 34 } });
    });
    expect(await failure(start(gw, settings))).toMatch(/validate/i);
    const checked = await plans.validate(settings);
    expect(checked.config.validatedRevision).toBe(revision);
    const { id } = await start(gw, checked.config);
    const director = await turn(gw, id, 1, "research");
    await plans.enqueue(id, "Compare with the optimized variant.");
    const hypothesis = "## Strategy\nexplore\n## Hypothesis\nCaching helps.\n## Analysis\nReuse computed values.";
    await director.finish(hypothesis);
    const first = await implementer(gw, id, 2);
    const review = "Checked the call site. ".repeat(300).trim();
    const block = "\n```python\nsize = 2\n```\n## Evidence\n";
    await first("## File src/test.py" + block + "Checked the call site.");
    const repair = await implementer(gw, id, 3);
    expect(measurements(gw)).toHaveLength(2);
    await repair("## Parameters\n- size: 12\n## File src/x.py" + block + review);
    const next = await turn(gw, id, 4, "research");
    expect(next.prompt).toContain("Compare with the optimized variant.");
    await next.finish("## Parent\n1\n" + hypothesis);
    await (
      await implementer(gw, id, 5)
    )("## Parameters\n- depth: 2");
    await (await turn(gw, id, 6, "report")).finish("Latency improved at the expense of recall.");
    await advance(gw, id, (s) => s.status === "completed");
    const result = await syncRun(client, id);
    expect(result.queuedHypotheses).toEqual([]);
    expect(result.trials.map((t) => t.decision)).toEqual(["baseline", "improved", "guardrail"]);
    expect(paretoTrials(result).map((t) => t.index)).toEqual([1, 0]);
    expect(result.trials[1]?.files).toBeUndefined();
    const [trial, child] = await loadTrials(client, id, [1, 2]);
    const files = [{ path: "src/x.py", content: "size = 2" }];
    expect(trial).toMatchObject({ files, review, strategy: "explore" });
    expect(child).toMatchObject({ files, parentIndex: 1 });
    expect(measurements(gw)[2]).toMatchObject({ files, revision, candidateJson: '{"size":2}' });
    const fork = { ...settings, fromRunId: id, fromIndex: 2 };
    expect(await failure(plans.validate({ ...fork, mutablePaths: ["other"] }))).toMatch(/editable files/i);
    const branch = await plans.validate(fork);
    expect(measurements(gw).at(-1)).toMatchObject({
      preflight: true,
      revision,
      files,
      candidateJson: '{"size":4,"depth":2}',
    });
    const fresh = await start(gw, branch.config);
    await gw.core.autoresearch.tick();
    const baseline = (await run(gw, fresh.id)).trials[0];
    expect(baseline).toMatchObject({ decision: "baseline", index: 0, files, metrics: { latency: 0.8 } });
    expect(baseline?.candidateJson).toBe(child?.candidateJson);
    await run(gw, fresh.id, "stop");
  } finally {
    await gw.close();
  }
}, 30000);

test("saved plans retain typed settings but always require fresh validation before code execution", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    const plans = researchPlans(request(gw));

    const settings = applyPlanValues(await config(gw, "measure"), {
      mutablePaths: "lib",
      containerImage: "node:24",
      stages: "quick 0.1 40\nlarge 0.6",
      repetitions: "2",
    });

    const id = crypto.randomUUID();
    await plans.save(id, "Fast check", {
      ...settings,
      validatedRevision: revision,
      permissionMode: PermissionMode.FULL_ACCESS,
    });
    const [saved] = await plans.templates();
    expect(saved?.name).toBe("Fast check");
    expect(saved?.config.validatedRevision).toBeUndefined();
    expect(saved?.config.permissionMode).toBeUndefined();
    expect(planValues(saved?.config)).toMatchObject({ stages: "quick 0.1 40\nlarge 0.6", repetitions: "2" });
    expect(await failure(start(gw, saved!.config))).toMatch(/validate/i);
    expect(await failure(plans.validate({ ...settings, containerImage: "" }))).toMatch(/Docker image/);
    expect(await failure(plans.validate({ ...settings, sweep: { parameter: "x.constructor", values: [1] } }))).toMatch(
      /parameter name/,
    );
    await plans.remove(id);
    expect(await plans.templates()).toEqual([]);
    expect(measurements(gw)).toHaveLength(0);
  } finally {
    await gw.close();
  }
});

test("a worker without Full access rejects that research mode at validation and at start", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: { hello: { capabilities: ["worktrees"] } } });

  try {
    const settings = await config(gw, "sources");
    const plans = researchPlans(request(gw));
    const restricted = await plans.validate({ ...settings, permissionMode: PermissionMode.READ_ONLY });
    expect(restricted.config.permissionMode).toBe(PermissionMode.READ_ONLY);
    const elevated = { ...restricted.config, permissionMode: PermissionMode.FULL_ACCESS } as const;
    expect(await failure(plans.validate(elevated))).toContain("Full access is not available");
    expect(await failure(start(gw, elevated))).toContain("Full access is not available");
  } finally {
    await gw.close();
  }
});

test("scenario validation does not start a job and remote controls and paged results use one private worker job", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    const client = request(gw);
    const plans = researchPlans(client);

    const draft = {
      ...(await config(gw, "measure")),
      scenarioPath: "experiments/search.json",
      evaluator: "",
      rounds: 0,
      guardMetric: "",
      shareCache: false,
      metric: "",
    };

    const digest = "b".repeat(64);
    const report = "Caching helped.\n".repeat(2100);
    const actions: string[] = [];

    const baseline = {
      index: 0,
      hypothesis: "Baseline",
      analysis: "",
      candidateJson: "{}",
      durationMs: 12,
      sources: [],
      decision: "baseline",
      metrics: { p95: 100 },
      evidence: "Measured.",
    };

    gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);
      const input = parseObject(cmd.scenarioJson);
      const action = String(input["action"]);
      actions.push(action);
      const after = input["after"];
      const paused = action === "pause" || action === "enqueue";
      const final = action === "poll";
      const trials = [];

      if (action === "start") trials.push(baseline);

      if (final) {
        for (let index = Number(after) + 1; index <= 65 && trials.length < 64; index++)
          trials.push({
            ...baseline,
            index,
            parentIndex: index - 1,
            hypothesis: "Cache repeated queries.",
            decision: "improved",
            metrics: { p95: 100 - index },
          });
      }

      const data = {
        digest,
        rounds: 65,
        metric: "p95",
        direction: "min",
        summary: "Measure response times.",
        status: paused ? "paused" : final ? "completed" : "running",
        more: final && after === 0,
        trials,
        report: final && after === 64 ? report : "",
        tokens: 900,
        costUsd: 1.2,
      };

      reply(true, { researchEvaluation: { scenarioJson: JSON.stringify(data) } });
    });
    expect(await failure(start(gw, draft))).toMatch(/validate/i);
    const checked = await plans.validate(draft);
    expect(checked.config).toMatchObject({ metric: "p95", rounds: 65, scenarioDigest: digest });
    expect(actions).toEqual(["validate"]);
    const { id } = await start(gw, checked.config);
    await gw.core.autoresearch.tick();
    expect((await run(gw, id, "pause")).status).toBe("paused");
    await plans.enqueue(id, "Try batching.");
    expect((await run(gw, id, "resume")).status).toBe("running");
    const result = await advance(gw, id, (s) => s.status === "completed");
    expect(result).toMatchObject({ report, round: 65, costUsd: 1.2, tokens: 900, evaluatorMs: 792 });
    expect(result.trials.map((t) => t.index)).toEqual(Array.from({ length: 66 }, (_, i) => i));
    expect(actions).toEqual(["validate", "start", "pause", "enqueue", "resume", "poll", "poll"]);
    const calls = measurements(gw).slice(1);
    expect(new Set(calls.map((c) => c.experimentId)).size).toBe(1);
    expect(calls[0]?.experimentId).not.toBe(id);
    expect(calls.map((c) => parseObject(c.scenarioJson)["after"])).toEqual([-1, 0, 0, 0, 0, 64]);
    expect(parseObject(calls[2]!.scenarioJson)).toMatchObject({ digest, hypothesis: "Try batching." });
    expect(gw.worker.started.size).toBe(0);
  } finally {
    await gw.close();
  }
}, 30000);

test("stop after a gateway restart addresses the remote scenario even when its launch receipt was lost", async () => {
  const dir = tempDir("canopy-scenario-recovery-");
  const file = join(dir, "gateway.sqlite");
  const checkpoint = join(dir, "interrupted.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, { worker: updated });
  const digest = "e".repeat(64);

  const identity = {
    digest,
    summary: "Measure response times.",
    metric: "latency",
    direction: "min",
    more: false,
    trials: [],
  };

  let id: string;
  let job = "";

  try {
    gw.worker.handlers.set("evaluateResearch", async (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);

      if (parseObject(cmd.scenarioJson)["action"] === "start") {
        job = cmd.experimentId;
        using db = new Database(file, { readonly: true });
        await Bun.write(checkpoint, db.serialize());
      }

      reply(true, { researchEvaluation: { scenarioJson: JSON.stringify({ ...identity, status: "running" }) } });
    });

    const checked = await researchPlans(request(gw)).validate({
      ...(await config(gw, "measure")),
      scenarioPath: "plans/search.json",
      evaluator: "",
      rounds: 0,
      guardMetric: "",
      shareCache: false,
      metric: "",
    });

    id = (await start(gw, checked.config)).id;
    await gw.core.autoresearch.tick();
    expect(job).toBeTruthy();
  } finally {
    await gw.close();
  }

  await Bun.write(file, Bun.file(checkpoint));
  const recovered = await openScriptedSqliteTestGateway(file, key, { worker: { ...updated, resumeJournal: true } }, gw);

  try {
    recovered.worker.handlers.set("evaluateResearch", (_, reply) =>
      reply(true, { researchEvaluation: { scenarioJson: JSON.stringify({ ...identity, status: "stopped" }) } }),
    );
    expect((await run(recovered, id, "stop")).status).toBe("stopped");
    await recovered.core.autoresearch.tick();
    const calls = measurements(recovered);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.experimentId).toBe(job);
    expect(parseObject(calls[0]!.scenarioJson)).toMatchObject({ action: "stop", digest, after: -1 });
  } finally {
    await recovered.close();
  }
}, 30000);
