import { expect, test } from "bun:test";
import { UsageScope } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import {
  advance,
  config,
  evaluator,
  header,
  measurements,
  proposal,
  scriptWorker,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("without a round cap only eligible improvements reset patience or meet the target", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    scriptWorker(gw);
    evaluator(gw);
    const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 0, target: 40, patience: 2 });

    // Both samples with batch 32 beat the target but miss the recall guard.
    for (const [i, batch] of [32, 16, 12, 32].entries()) {
      const research = await turn(gw, id, i + 1, "research");
      await research.finish(proposal(batch));
    }

    const report = await turn(gw, id, 5, "report");
    expect(report.prompt).toContain("Trial 2 (improved) latency = 60");
    await report.finish("The last two samples failed to improve on batch 16.");
    const result = await advance(gw, id, (state) => state.status === "completed", header);
    expect(result).toMatchObject({ round: 4, stopReason: "patience", evaluatorMs: 210 });
  } finally {
    await gw.close();
  }
}, 30_000);

test("a budget combines estimated and reported turn costs and takes precedence over a final report", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    scriptWorker(gw);
    const { id } = await start(gw, { ...(await config(gw, "sources")), rounds: 1, budgetUsd: 1 });
    const researcher = await turn(gw, id, 1, "research");
    const usage = { scope: UsageScope.TURN, inputTokens: 25n, outputTokens: 10n, estimatedCostUsd: 0.625 };
    gw.worker.emit(researcher.threadId, researcher.turnId, { case: "usageUpdated", value: { usage } });
    await researcher.finish(
      "## Hypothesis\nBatching helps.\n## Analysis\nOne study.\n## Sources\nhttps://example.org/study",
    );
    const reviewer = await turn(gw, id, 2, "review");
    gw.worker.emit(reviewer.threadId, reviewer.turnId, {
      case: "usageUpdated",
      value: { usage: { ...usage, inputTokens: 40n, reportedCostUsd: 0.5 } },
    });
    await reviewer.finish("## Verdict\nSupported\n## Evidence\nReplicated.\n## Sources\nhttps://example.org/replica");
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result).toMatchObject({
      round: 1,
      stopReason: "budget",
      costUsd: 1.125,
      costIncomplete: false,
      tokens: 85,
      report: "",
    });
    expect(result.finishedAt).toBeGreaterThanOrEqual(result.createdAt);
    expect(gw.worker.started.size).toBe(2);
  } finally {
    await gw.close();
  }
}, 30_000);

test("a missing cost stops a budgeted experiment before the worker measures a proposal", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    scriptWorker(gw);
    evaluator(gw);
    const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 3, budgetUsd: 5 });
    const researcher = await turn(gw, id, 1, "research");
    await researcher.finish(proposal(16));
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result).toMatchObject({ stopReason: "costUnknown", costIncomplete: true, round: 0, report: "" });
    expect(measurements(gw).map((job) => job.candidateJson)).toEqual(["{}"]);
    expect(gw.worker.started.size).toBe(1);
  } finally {
    await gw.close();
  }
}, 30_000);

test("the runner checks an elapsed time limit before dispatching even the baseline", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    evaluator(gw);
    const { id, createdAt } = await start(gw, { ...(await config(gw, "measure")), maxMinutes: 1, budgetUsd: 5 });
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE autoresearch_runs
        SET state_json=json_set(state_json,'$.run.createdAt',${createdAt - 61_000})
        WHERE owner_user_id=${gw.userId} AND id=${id}`,
      ),
    );
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result).toMatchObject({ stopReason: "time", round: 0, trials: [] });
    expect(measurements(gw)).toHaveLength(0);
    expect(gw.worker.started.size).toBe(0);
  } finally {
    await gw.close();
  }
}, 30_000);
