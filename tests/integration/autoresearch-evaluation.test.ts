import { expect, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { ResearchEvaluationSchema, type ResearchEvaluation } from "@canopy/contracts";
import { parseResearchValidation, type ResearchConfig } from "@canopy/domain/autoresearch";
import { SqlClient } from "effect/sql";
import {
  advance,
  config,
  measurements,
  proposal,
  revision,
  run,
  scriptWorker,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { failure, type CommandReplyExtra, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const updated = { hello: { capabilities: [...worker.hello.capabilities, "autoresearch_v2"] } };

async function validate(gw: ScriptedTestGateway, settings: ResearchConfig) {
  const { dataJson } = await gw.api.autoresearch({ action: "validate", configJson: JSON.stringify(settings) });

  return parseResearchValidation(dataJson);
}

function invocations(gw: ScriptedTestGateway) {
  return measurements(gw).filter((request) => !request.preflight);
}

type Measurement = NonNullable<CommandReplyExtra["researchEvaluation"]>;

function evaluator(
  gw: ScriptedTestGateway,
  sample: (request: ResearchEvaluation) => Measurement | Promise<Measurement>,
) {
  gw.worker.handlers.set("evaluateResearch", async (request, reply) => {
    if (!isMessage(request, ResearchEvaluationSchema)) return reply(false);

    reply(true, { researchEvaluation: request.preflight ? { revision } : await sample(request) });
  });
}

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

test("a screening mean can reject a proposal but only the full stage scores a baseline or a promoted proposal", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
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
    expect(promoted?.evidence).not.toContain("�");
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("a proposal pruned at a later stage cannot meet a maximization target", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("a revision change in a repetition discards partial measurements and their cache", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    evaluator(gw, (request) => ({
      revision: request.repetition === 1 ? "b".repeat(40) : revision,
      metricsJson: JSON.stringify({ latency: 40, recall: 98 }),
      cache: Uint8Array.of(7),
    }));
    const checked = await validate(gw, { ...(await config(gw, "measure")), repetitions: 3 });
    const { id } = await start(gw, checked.config);
    const result = await advance(gw, id, (current) => current.status === "failed");
    expect(result.error).toMatch(/measurement.*match/i);
    expect(result).toMatchObject({ revision, cacheBytes: 0, trials: [] });
    expect(invocations(gw).map((command) => command.repetition)).toEqual([0, 1]);
  } finally {
    await gw.close();
  }
});

test("a hard limit reached during screening prevents the full stage and leaves the original cache intact", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });
  const id = crypto.randomUUID();
  const hypothesis = "Try smaller batches.";

  try {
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
  } finally {
    await gw.close();
  }
});

test("pause lets an admitted trial finish while stop blocks its remaining repetitions", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: updated });

  try {
    const paused = crypto.randomUUID();
    const stopped = crypto.randomUUID();
    const metricsJson = JSON.stringify({ latency: 40, recall: 98 });
    evaluator(gw, async (request) => {
      if (!request.repetition) await run(gw, paused, "pause");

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
  } finally {
    await gw.close();
  }
});
