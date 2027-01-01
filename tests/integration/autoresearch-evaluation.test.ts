import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { isMessage } from "@bufbuild/protobuf";
import { PermissionMode, ResearchEvaluationSchema, type ResearchEvaluation } from "@canopy/contracts";
import { parseResearchValidation, type ResearchConfig } from "@canopy/domain/autoresearch";
import { parseObject } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { loadTrials, syncRun } from "@canopy/ui/autoresearch-client";
import { applyPlanValues, paretoTrials, planValues, researchPlans } from "@canopy/ui/autoresearch-plans";
import { SqlClient } from "effect/sql";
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
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { failure, type CommandReplyExtra, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const tempDir = tempDirs();
const updated = { hello: { capabilities: [...worker.hello.capabilities, "autoresearch_v2"] } };

async function validate(gw: ScriptedTestGateway, settings: ResearchConfig) {
  const { dataJson } = await gw.api.autoresearch({ action: "validate", configJson: JSON.stringify(settings) });

  return parseResearchValidation(dataJson);
}

function invocations(gw: ScriptedTestGateway) {
  return measurements(gw).filter((req) => !req.preflight);
}

type Measurement = NonNullable<CommandReplyExtra["researchEvaluation"]>;

function evaluator(gw: ScriptedTestGateway, sample: (req: ResearchEvaluation) => Measurement | Promise<Measurement>) {
  gw.worker.handlers.set("evaluateResearch", async (req, reply) => {
    if (!isMessage(req, ResearchEvaluationSchema)) return reply(false);

    reply(true, { researchEvaluation: req.preflight ? { revision } : await sample(req) });
  });
}

async function implementer(gw: ScriptedTestGateway, id: string, ordinal: number) {
  const current = await advance(gw, id, (s) => !!s.implementing && gw.worker.started.size >= ordinal);
  const threadId = current.implementerThreadId!;
  expect(threadId).not.toBe(current.threadId);
  const turnId = Array.from(gw.worker.started.keys())[ordinal - 1]!;
  expect(gw.worker.turnSettings.get(turnId)).toEqual({ model: "gpt-6.1-sol", effort: "high" });

  return (reply: string) => finish(gw, threadId, turnId, reply);
}

describe("autoresearch staged evaluation, directed setup, and scenarios", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker: updated });
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("a screening mean can reject a proposal but only the full stage scores a baseline or a promoted proposal", async () => {
    scriptWorker(gw);
    // Baseline misses the screen, the first proposal fails on average, the second ties the threshold.
    const latency = [80, 100, 120, 80, 58, 66, 60.2, 60.1, 30, 50];
    let count = 0;
    evaluator(gw, () => {
      const score = latency[count++];

      return {
        revision,
        metricsJson: JSON.stringify({ latency: score, recall: count % 2 ? 94 : 96 }),
        durationMs: 5,
        cache: Uint8Array.of(count),
        evidence: count === 7 ? "測".repeat(2700) : `Sample ${count}.`,
      };
    });

    const settings = {
      ...(await config(gw, "measure")),
      rounds: 2,
      repetitions: 2,
      stages: [{ name: "screen", ratio: 0.25, threshold: 60.15 }],
      evaluatorArgs: ["--split", "validation set"],
    };

    const checked = await validate(gw, settings);
    expect(checked.revision).toBe(revision);
    expect(checked.config.validatedRevision).toBe(revision);
    expect(measurements(gw)).toHaveLength(1);
    expect(measurements(gw)[0]).toMatchObject({ preflight: true, revision: "", evaluatorArgs: settings.evaluatorArgs });

    const { id } = await start(gw, checked.config);
    await (await turn(gw, id, 1, "research")).finish(proposal(8));
    await (await turn(gw, id, 2, "research")).finish(proposal(16));
    await (await turn(gw, id, 3, "report")).finish("Batch 16 reduced latency.");
    const result = await advance(gw, id, (current) => current.status === "completed");
    expect(result).toMatchObject({ revision, evaluatorMs: 50, round: 2 });
    const [baseline, rejected, promoted] = result.trials;
    expect(baseline).toMatchObject({ decision: "baseline", durationMs: 20, metrics: { latency: 100, recall: 95 } });
    expect(rejected).toMatchObject({ decision: "rejected", pruned: true, durationMs: 10, metrics: { latency: 62 } });
    expect(promoted).toMatchObject({ decision: "improved", durationMs: 20, metrics: { latency: 40, recall: 95 } });
    expect(
      promoted?.samples?.map(({ stage, repetition, seed, metrics }) => [stage, repetition, seed, metrics["latency"]]),
    ).toEqual([
      ["screen", 0, 39, 60.2],
      ["screen", 1, 40, 60.1],
      ["full", 0, 39, 30],
      ["full", 1, 40, 50],
    ]);
    expect(promoted?.evidence).toContain("測");
    expect(promoted?.evidence).toContain("Sample 10.");
    expect(promoted?.evidence).not.toContain("\uFFFD");
    expect(Buffer.byteLength(promoted!.evidence)).toBeLessThanOrEqual(8192);

    const sent = invocations(gw);

    const screen = [
      ["screen", 0.25, 0, 39],
      ["screen", 0.25, 1, 40],
    ];

    const full = [
      ["full", 1, 0, 39],
      ["full", 1, 1, 40],
    ];

    expect(sent.map((s) => [s.stage, s.budgetRatio, s.repetition, s.seed])).toEqual([
      ...screen,
      ...full,
      ...screen,
      ...screen,
      ...full,
    ]);
    expect(new Set(sent.map((s) => s.experimentId)).size).toBe(3);

    const trials = [
      { calls: sent.slice(0, 4), candidateJson: "{}" },
      { calls: sent.slice(4, 6), candidateJson: '{"batch":8}' },
      { calls: sent.slice(6), candidateJson: '{"batch":16}' },
    ];

    for (const { calls, candidateJson } of trials) {
      const experimentId = calls[0]!.experimentId;

      for (const command of calls)
        expect(command).toMatchObject({ revision, experimentId, candidateJson, evaluatorArgs: settings.evaluatorArgs });
    }

    for (const [index, command] of sent.entries())
      expect(command.cache).toEqual(index ? Uint8Array.of(index) : new Uint8Array());
  }, 30_000);

  test("a proposal pruned at a later stage cannot meet a maximization target", async () => {
    scriptWorker(gw);
    const recall = [80, 82, 90, 81, 98];
    let count = 0;
    evaluator(gw, () => ({ revision, metricsJson: JSON.stringify({ latency: 70, recall: recall[count++] }) }));

    const checked = await validate(gw, {
      ...(await config(gw, "measure")),
      metric: "recall",
      direction: "max",
      guardMetric: "latency",
      guardDirection: "min",
      guardLimit: 100,
      target: 96,
      stages: [
        { name: "smoke", ratio: 0.1 },
        { name: "screen", ratio: 0.75, threshold: 99 },
      ],
    });

    const { id } = await start(gw, checked.config);
    await (await turn(gw, id, 1, "research")).finish(proposal(16));
    const result = await advance(gw, id, (current) => current.phase === "report");
    expect(result.stopReason).toBe("rounds");
    expect(result.trials[1]).toMatchObject({ decision: "rejected", pruned: true, metrics: { recall: 98 } });
    expect(invocations(gw).map((command) => command.stage)).toEqual(["smoke", "screen", "full", "smoke", "screen"]);
  }, 30_000);

  test("a revision change in a repetition discards partial measurements and their cache", async () => {
    evaluator(gw, (req) => ({
      revision: req.repetition === 1 ? "b".repeat(40) : revision,
      metricsJson: JSON.stringify({ latency: 40, recall: 98 }),
      cache: Uint8Array.of(7),
    }));
    const checked = await validate(gw, { ...(await config(gw, "measure")), repetitions: 3 });
    const { id } = await start(gw, checked.config);
    const result = await advance(gw, id, (current) => current.status === "failed");
    expect(result.error).toMatch(/measurement.*match/i);
    expect(result).toMatchObject({ revision, cacheBytes: 0, trials: [] });
    expect(invocations(gw).map((command) => command.repetition)).toEqual([0, 1]);
  });

  test("a hard limit reached during screening prevents the full stage and leaves the original cache intact", async () => {
    const id = crypto.randomUUID();
    const hypothesis = "Try smaller batches.";

    evaluator(gw, async () => {
      await gw.api.autoresearch({ action: "enqueue", runId: id, configJson: JSON.stringify({ hypothesis }) });
      await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE autoresearch_runs
          SET state_json=json_set(state_json,'$.run.createdAt',${Date.now() - 61_000})
          WHERE owner_user_id=${gw.userId} AND id=${id}`,
        ),
      );

      return { revision, metricsJson: JSON.stringify({ latency: 40, recall: 98 }), cache: Uint8Array.of(7) };
    });

    const checked = await validate(gw, {
      ...(await config(gw, "measure")),
      maxMinutes: 1,
      stages: [{ name: "screen", ratio: 0.5 }],
    });

    await start(gw, checked.config, id);
    await gw.core.autoresearch.tick();
    const result = await run(gw, id);
    expect(result).toMatchObject({ status: "completed", stopReason: "time", cacheBytes: 0, trials: [] });
    expect(result.queuedHypotheses).toEqual([hypothesis]);
    expect(invocations(gw).map((command) => command.stage)).toEqual(["screen"]);
  });

  test("pause lets an admitted trial finish while stop blocks its remaining repetitions", async () => {
    const paused = crypto.randomUUID();
    const stopped = crypto.randomUUID();
    const metricsJson = JSON.stringify({ latency: 40, recall: 98 });
    evaluator(gw, async (req) => {
      if (!req.repetition) await run(gw, paused, "pause");

      return { revision, metricsJson };
    });
    const checked = await validate(gw, { ...(await config(gw, "measure")), repetitions: 2 });
    await start(gw, checked.config, paused);
    await gw.core.autoresearch.tick();
    expect(await run(gw, paused)).toMatchObject({ status: "paused", phase: "research" });
    expect(invocations(gw).map((command) => command.repetition)).toEqual([0, 1]);

    evaluator(gw, async () => {
      await run(gw, stopped, "stop");

      return { revision, metricsJson };
    });
    await start(gw, checked.config, stopped);
    await gw.core.autoresearch.tick();
    expect(await run(gw, stopped)).toMatchObject({ status: "stopped", trials: [] });
    expect(invocations(gw).map((command) => command.repetition)).toEqual([0, 1, 0]);
  });

  test("a directed proposal is repaired in the implementation thread, measured independently and reused as a pinned baseline", async () => {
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
  }, 30_000);

  test("saved plans retain typed settings but always require fresh validation before code execution", async () => {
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
  });

  test("scenario validation does not start a job and remote controls and paged results use one private worker job", async () => {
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
  }, 30_000);
});

test("validation never sends a preflight command to a worker that would run the evaluator", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    const settings = await config(gw, "measure");
    expect(await failure(validate(gw, settings))).toMatch(/updated worker/i);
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
}, 30_000);
