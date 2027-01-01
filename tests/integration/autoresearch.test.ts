import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ui, UsageScope } from "@canopy/contracts";
import { parseResearchList, type ResearchConfig, type ResearchRun } from "@canopy/domain/autoresearch";
import { parseJson } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { loadTrials, markTrial, reportParts, researchDocuments, syncRun } from "@canopy/ui/autoresearch-client";
import { setItemTarget } from "@canopy/ui/autoresearch-plans";
import { SqlClient } from "effect/sql";
import {
  advance,
  cache,
  config,
  evaluator,
  finish,
  header,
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

const tempDir = tempDirs();

describe("autoresearch core runs, ranking, branching, and limits", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker });
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("the gateway ranks worker measurements against the best eligible trial and pins the baseline commit", async () => {
    scriptWorker(gw);
    evaluator(gw);
    const settings = { ...(await config(gw, "measure")), rounds: 5 };
    const { id } = await start(gw, settings);
    const first = await turn(gw, id, 1, "research");
    const checkout = gw.worker.commands.find((kind) => kind.case === "createWorktree");
    expect(checkout?.value).toMatchObject({ baseRef: revision, repoPath: "/repo/search" });
    expect(first.prompt).toContain(settings.question);
    expect(first.prompt).toContain("Median of five samples");
    expect(first.prompt).toContain("## Parent");
    expect(first.prompt).toContain("- reset depth");
    // A parameter named like a command field stays data. The owner selected the only trusted evaluator.
    await first.finish(proposal(32) + "\n- evaluator: other.py");
    const second = await turn(gw, id, 2, "research");
    expect(second.prompt).toContain("guardrail");
    await second.finish("## Parent\n0\n" + proposal(16) + "\n- depth: 4");
    const third = await turn(gw, id, 3, "research");
    expect(third.prompt).toContain("batch = 16");
    // A reply to an old prompt still starts from defaults, even with a nonempty leader.
    const query = "## Parent\nSELECT 1";
    await third.finish(
      proposal(8) + "\n- reset: default\n- warm: false\n- runs: 5\n- query:\n```sql\n" + query + "\n```",
    );
    const fourth = await turn(gw, id, 4, "research");
    expect(fourth.prompt).toContain("Trial 3 (rejected)");
    expect(fourth.prompt).toContain("## Prediction");
    expect(fourth.prompt).toContain("## Falsification");
    const prediction = "Latency will fall below 75.";
    const falsification = "A median of 80 or higher would refute a speedup.";
    const plan = `## Parent\n3\n## Prediction\n${prediction}\n## Falsification\n${falsification}\n`;
    await fourth.finish(plan + proposal(12) + "\n- reset reset");
    const fifth = await turn(gw, id, 5, "research");
    expect(fifth.prompt).toContain(prediction);
    await fifth.finish(
      "## Parent\n3\n## Hypothesis\nDefaults help.\n## Analysis\nRetain the query.\n## Parameters\n- reset batch",
    );
    const report = await turn(gw, id, 6, "report");
    expect(report.threadId).toBe(first.threadId);
    expect(report.prompt).toContain("Trial 1 (guardrail) latency = 25 recall = 90");
    expect(report.prompt).toContain("Trial 3 (rejected) latency = 80 recall = 98");
    expect(report.prompt).toContain("Parent 3");
    expect(report.prompt).toContain(prediction);
    expect(report.prompt).toContain(falsification);
    const markdown = "## Findings\nBatch 16 reduced latency from 100 to 60.";
    await report.finish(markdown);
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result).toMatchObject({
      round: 5,
      stopReason: "rounds",
      evaluatorMs: 252,
      report: markdown,
      revision,
      cacheBytes: 3,
    });
    expect(result.trials.map((trial) => trial.parentIndex)).toEqual([undefined, 0, 0, 0, 3, 3]);
    expect(result.trials[4]).toMatchObject({ prediction, falsification });
    expect(result.trials.map(({ index, decision, metrics }) => [index, decision, metrics])).toEqual([
      [0, "baseline", { latency: 100, recall: 98 }],
      [1, "guardrail", { latency: 25, recall: 90 }],
      [2, "improved", { latency: 60, recall: 95 }],
      [3, "rejected", { latency: 80, recall: 98 }],
      // Trial 4 beats its parent, but the leader remains trial 2.
      [4, "rejected", { latency: 70, recall: 96 }],
      [5, "rejected", { latency: 100, recall: 98 }],
    ]);
    expect(result.trials[2]).toMatchObject({
      candidateJson: '{"batch":16,"depth":4}',
      durationMs: 42,
      evidence: "Median of five samples",
    });
    const sent = measurements(gw);
    expect(sent.map((request) => parseJson(request.candidateJson))).toEqual([
      {},
      { batch: 32, evaluator: "other.py" },
      { batch: 16, depth: 4 },
      { batch: 8, reset: "default", warm: false, runs: 5, query },
      { batch: 12, warm: false, runs: 5, query },
      { reset: "default", warm: false, runs: 5, query },
    ]);
    expect(result.trials[4]?.candidateJson).toEqual(sent[4]!.candidateJson);
    expect(sent[0]!.cache).toHaveLength(0);

    for (const request of sent) {
      expect(request).toMatchObject({
        workspace: "/repo/search",
        evaluator: "bench/evaluate.py",
        seed: 39,
        timeoutSeconds: 12,
        shareCache: true,
      });
    }

    for (const request of sent.slice(1)) {
      expect(request.revision).toBe(revision);
      expect(request.cache).toEqual(cache);
    }
  }, 30_000);

  test("invalid branches get one correction before any candidate reaches the worker", async () => {
    scriptWorker(gw);
    evaluator(gw);
    const branch = "## Parent\n1\n" + proposal(8);

    const invalid = [
      branch + "\n- extra: true", // 65 fields after inheritance
      branch + "\n- f1: " + "x".repeat(1000), // within 64 fields, over 16 KiB
      "## Parent: 1\n" + proposal(8),
      "## Parent\n+1\n" + proposal(8),
      '## Prediction\n{"score":75}\n' + proposal(8),
      "## Parent\n9\n" + proposal(8),
      "## Exhausted\nYes", // The owner did not allow the agent to stop the search.
    ];

    const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: invalid.length + 1 });
    const first = await turn(gw, id, 1, "research");
    const fields = Array.from({ length: 62 }, (_, i) => `- f${i}: 1`);
    await first.finish([proposal(16), "- sample: " + "é".repeat(7800), ...fields].join("\n"));

    for (const [i, reply] of invalid.entries()) {
      await (await turn(gw, id, 2 * i + 2, "research")).finish(reply);
      const correction = await turn(gw, id, 2 * i + 3, "research");
      expect(correction.prompt).toContain("Use readable Markdown");
      expect(measurements(gw)).toHaveLength(2 + i);
      const last = i === invalid.length - 1;
      await correction.finish(last ? proposal(8) + "\n- model.constructor.prototype.flag: true" : proposal(12));
    }

    const failed = await advance(gw, id, (state) => state.status === "failed");
    expect(failed.error).toContain("agent’s reply");
    expect(failed.round).toBe(invalid.length);
    expect(
      measurements(gw)
        .slice(2)
        .map((request) => request.candidateJson),
    ).toEqual(Array(invalid.length - 1).fill('{"batch":12}'));
  }, 30_000);

  test("a saved trial with unsafe parameter names or an unfinished result cannot supply a parent", async () => {
    scriptWorker(gw);
    evaluator(gw);
    const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 2 });
    await (await turn(gw, id, 1, "research")).finish(proposal(16));
    const next = await turn(gw, id, 2, "research");

    // Load an older record with no lineage. Isolate unsafe inherited names from unfinished trials.
    const restore = (decision: string, candidate: string) =>
      gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`
        UPDATE autoresearch_trials SET trial_json=json_set(json_remove(trial_json,'$.parentIndex'),
          '$.decision',${decision},'$.candidateJson',${candidate})
        WHERE owner_user_id=${gw.userId} AND run_id=${id} AND idx=1`,
        ),
      );

    await restore("improved", '{"batch":16,"config.__proto__.flag":true}');
    const reply = "## Parent\n1\n" + proposal(8);
    await next.finish(reply);
    const repair = await turn(gw, id, 3, "research");
    expect(repair.prompt).toContain("Use readable Markdown");
    await restore("pending", '{"batch":16}');
    await repair.finish(reply);
    const failed = await advance(gw, id, (state) => state.status === "failed");
    expect(failed.error).toContain("agent’s reply");
    expect(failed.trials[1]?.parentIndex).toBeUndefined();
    expect(measurements(gw).map((request) => request.candidateJson)).toEqual(["{}", '{"batch":16}']);
  }, 30_000);

  test("a worker cannot score a proposal on a different commit from the baseline", async () => {
    scriptWorker(gw);
    evaluator(gw, "b".repeat(40));
    const settings = await config(gw, "measure");
    expect(await failure(start(gw, { ...settings, evaluator: "../evaluate.py" }))).toMatch(/evaluator/i);
    const { id } = await start(gw, settings);
    await (await turn(gw, id, 1, "research")).finish(proposal(16));
    const failed = await advance(gw, id, (state) => state.status === "failed");
    expect(failed.error).toMatch(/measurement.*match/i);
    expect(failed).toMatchObject({ revision, round: 0, report: "" });
    expect(measurements(gw).map((request) => request.candidateJson)).toEqual(["{}", '{"batch":16}']);
    expect(gw.worker.started.size).toBe(1);
  }, 30_000);

  test("a pause during baseline saves the measurement once and prevents the next thread until resume", async () => {
    const release = Promise.withResolvers<void>();
    let job: Promise<void> | undefined;

    try {
      scriptWorker(gw);
      gw.worker.handlers.set("evaluateResearch", async (_, reply) => {
        await release.promise;
        reply(true, {
          researchEvaluation: { revision, metricsJson: JSON.stringify({ latency: 20, recall: 90 }), cache },
        });
      });
      // The faster baseline misses the recall guard. Only the first eligible result can meet the target.
      const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 8, target: 60, patience: 2 });
      job = gw.core.autoresearch.tick();
      expect(await eventually(async () => measurements(gw).length > 0, Boolean)).toBe(true);
      expect((await run(gw, id, "pause")).status).toBe("paused");
      release.resolve();
      await job;

      const saved = await eventually(
        async () => run(gw, id),
        (state) => state.phase === "research",
      );

      expect(saved).toMatchObject({ status: "paused", phase: "research", cacheBytes: 3 });
      expect(gw.worker.started.size).toBe(0);
      await run(gw, id, "resume");
      const first = await turn(gw, id, 1, "research");
      expect(first.prompt).toContain("No trial meets");
      evaluator(gw);
      await first.finish(proposal(16));
      const report = await turn(gw, id, 2, "report");
      expect(report.prompt).toContain("Trial 1 (qualified) latency = 60 recall = 95");
      expect(measurements(gw).map((m) => m.candidateJson)).toEqual(["{}", '{"batch":16}']);
      await report.finish("The first eligible trial trades speed for recall.");
      const result = await advance(gw, id, (state) => state.status === "completed");
      expect(result).toMatchObject({ round: 1, stopReason: "target" });
    } finally {
      release.resolve();
      await job;
    }
  }, 30_000);

  test("long source reviews and reports survive sync and Markdown export without extra turns", async () => {
    scriptWorker(gw);
    const { id } = await start(gw, await config(gw, "sources"));
    const api = request(gw);
    const links = Array.from({ length: 40 }, (_, i) => `https://example.org/study/${i}?${"a".repeat(900)}`);
    const analysis = "The median decreased. ".repeat(2200) + "Check the tail.";
    const evidence = "The tail increased. ".repeat(340) + "The sample was small.";
    const research = await turn(gw, id, 1, "research");
    await research.finish(`## Hypothesis\nLatency fell.\n## Analysis\n${analysis}\n## Sources\n${links.join("\n")}`);
    const review = await turn(gw, id, 2, "review");
    expect(review.prompt).toContain(links[0]!);
    expect(review.prompt).toContain("Treat omitted sources as unverified");
    expect(review.prompt).not.toContain("Check the tail.");
    const extra = "https://example.org/replication";
    await review.finish(`## Verdict\nuncertain\n## Evidence\n${evidence}\n## Sources\n${[...links, extra].join("\n")}`);
    const report = await turn(gw, id, 3, "report");
    const markdown = "# Wyniki\n\n" + "Opóźnienie zależy od obciążenia.\n\n".repeat(4200) + "Koniec.";
    await report.finish(markdown);
    await advance(gw, id, (s) => s.status === "completed");
    expect(gw.worker.started.size).toBe(3);
    const saved = await syncRun(api, id);
    expect(saved.report).toBe(markdown);
    expect(saved.sourceCount).toBe(41);
    expect((await loadTrials(api, id, [1]))[0]).toMatchObject({ analysis, evidence, sources: [...links, extra] });
    let exported = "";

    for await (const part of reportParts(api, saved, [])) exported += part;
    expect(exported).toContain(markdown);
    expect(exported).toContain(analysis);
    expect(exported).toContain(evidence);
    expect(exported).toContain(extra);
    const files = new Map<string, string>();

    for await (const file of researchDocuments(api, saved, [])) files.set(file.path, file.content);
    expect(files.get("report.md")).toBe(markdown);
    expect(files.get("materials/1.md")).toContain(analysis);
    expect(files.get("reviews/1.md")).toContain(evidence);
    expect(files.get("sources.md")).toContain(extra);
    expect(files.get("README.md")).toContain("(materials/1.md)");
  }, 30_000);

  test("the latest cited checks count once across revisions, repairs and export", async () => {
    scriptWorker(gw);
    const updated = setItemTarget("Deliverables v1: 20\r\nCollect 100 distinct methods.", "100", "90");

    if ("error" in updated) throw new Error(updated.error);
    const { id } = await start(gw, { ...(await config(gw, "sources")), rounds: 2, instructions: updated.instructions });
    const first = await turn(gw, id, 1, "research");
    expect(first.prompt).toContain("Deliverables v1: 100 / 90%\nCollect 100 distinct methods.");

    const items = Array.from(
      { length: 100 },
      (_, i) => `### Item k${i} [${i === 90 ? 0 : 1}] Method ${i}\nProcedure ${i}.`,
    );

    const batch = (parts: string[]) =>
      "## Hypothesis\nSeparate methods.\n## Analysis\n" + parts.join("\n") + "\n## Sources\nhttps://example.org/study";

    const verdict = (checks: string[]) =>
      "## Verdict\nsupported\n## Evidence\nGroup result.\n## Checks\n" +
      checks.join("\n") +
      "\n## Sources\nhttps://example.org/check";

    const context = "Background. ".repeat(4000);
    await first.finish(batch([context, ...items, "### Item other [1] Different name\nProcedure 0."]));
    const review = await turn(gw, id, 2, "review");
    expect(review.prompt).toContain("Method 99\nProcedure 99.");
    expect(review.prompt).toContain("https://example.org/study");
    const checks = items.slice(0, 99).map((_, i) => `- k${i}: pass [${i <= 90 ? 1 : 0}] Source assessment.`);
    await review.finish(verdict(checks));
    const repair = await turn(gw, id, 3, "review");
    expect(repair.prompt).toContain("Check every item ID");
    await repair.finish(verdict([...checks, "- other: pass [1] Same reference."]));
    const second = await turn(gw, id, 4, "research");
    expect(second.prompt).toContain("Numeric targets reached · 100 items");
    expect(second.prompt).toContain("90 of 100 passed");
    await second.finish(batch(["### Item k1 [1] Method 1\nRevised procedure."]));
    const revised = await turn(gw, id, 5, "review");
    await revised.finish(verdict(["- k1: revise [1] Missing step."]));
    const report = await turn(gw, id, 6, "report");
    expect(report.prompt).toContain("89 of 100 passed");
    await report.finish("The results are mixed.");
    await advance(gw, id, (s) => s.status === "completed");
    const api = request(gw);
    const saved = await syncRun(api, id);
    expect(saved.trials[0]?.items).toBeUndefined();
    expect(saved.report).toContain("Partial delivery · 100 items");
    expect(saved.report).toContain("89 of 100 passed");
    const files = new Map<string, string>();

    for await (const file of researchDocuments(api, saved, [])) files.set(file.path, file.content);
    const index = files.get("README.md");
    expect(index).toContain("89 of 100 passed");
    expect(index).toContain("1 duplicate excluded");
    expect(files.get("reviews/1.md")).toContain("k90: unverified");
    expect(files.get("reviews/1.md")).toContain("k91: unverified");
    expect(files.get("reviews/1.md")).toContain("k99: unverified");
    expect(index).toContain("(items/2-1.md)");
    expect(index).not.toContain("(items/1-2.md)");
    expect(files.get("items/1-2.md")).toContain("Procedure 1.");
    expect(files.get("items/2-1.md")).toContain("Revised procedure.");
    expect(files.get("reviews/2.md")).toContain("k1: revise [2] Missing step.");
    expect(files.get("items/2-1.md")).toContain("https://example.org/check");
  }, 30_000);

  test("a budget stop preserves the actual batch without passing unreviewed items or running a synthesis", async () => {
    scriptWorker(gw);
    const instructions = "Deliverables v1: 3 / 90%\nCollect methods.";
    const { id } = await start(gw, { ...(await config(gw, "sources")), instructions, budgetUsd: 1 });
    const first = await turn(gw, id, 1, "research");
    gw.worker.emit(first.threadId, first.turnId, {
      case: "usageUpdated",
      value: { usage: { scope: UsageScope.TURN, inputTokens: 25n, outputTokens: 10n, reportedCostUsd: 0.01 } },
    });
    await first.finish("## Hypothesis\nA guide is feasible.\n## Analysis\nYes.\n## Sources\nNone");
    const repair = await turn(gw, id, 2, "research");
    expect(repair.prompt).toContain("Include the requested material");
    const usage = { scope: UsageScope.TURN, inputTokens: 25n, outputTokens: 10n, reportedCostUsd: 1 };
    gw.worker.emit(repair.threadId, repair.turnId, { case: "usageUpdated", value: { usage } });
    await repair.finish(
      "## Hypothesis\nOne method.\n## Analysis\n### Item m1 [1] One\nActual content.\n## Sources\nhttps://example.org/1",
    );
    const result = await advance(gw, id, (s) => s.status === "completed");
    expect(result.stopReason).toBe("budget");
    expect(result.report).toContain("2 missing");
    expect(result.report).toContain("0 of 1 passed");
    expect(gw.worker.started.size).toBe(2);
    const files = new Map<string, string>();

    for await (const file of researchDocuments(request(gw), result, [])) files.set(file.path, file.content);
    expect(files.get("items/1-1.md")).toContain("Actual content.");
    expect(files.get("README.md")).toContain("[pending]");
  }, 30_000);

  test("a reviewer cannot upgrade an uncited hypothesis to a verified result", async () => {
    gw.worker.holdTurns = true;
    const project = (await gw.api.getOverview({})).projects.find((item) => item.kind === "scratch")!;

    const settings = settingsFor(project.id, project.workspaces[0]!.id, "sources");

    const { id } = await start(gw, settings);
    const scratch = { expectedRoot: "/worker-data/scratch/" };
    const research = await turn(gw, id, 1, "research", scratch);
    await research.finish("## Hypothesis\nBatching helps.\n## Analysis\nNo access to the study.\n## Sources\nNone");
    const review = await turn(gw, id, 2, "review", scratch);
    expect(review.cwd).not.toBe(research.cwd);
    await review.finish(
      "## Verdict\nsupported\n## Evidence\nSecondary report only.\n## Sources\nhttps://example.org/study",
    );
    const report = await turn(gw, id, 3, "report", scratch);
    expect(report.prompt).toContain("Trial 1 (uncertain)");
    await report.finish('{"conclusion":"No primary source."}');
    const corrected = await turn(gw, id, 4, "report", scratch);
    expect(corrected.prompt).toContain("Use readable Markdown");
    expect(corrected.prompt).toContain("The report contained JSON");
    await corrected.finish("No primary source.");
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result.trials[0]?.decision).toBe("uncertain");
    expect(result.report).toBe("No primary source.");
  }, 30_000);

  test("without a round cap only eligible improvements reset patience or meet the target", async () => {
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
  }, 30_000);

  test("a budget combines estimated and reported turn costs and takes precedence over a final report", async () => {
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
  }, 30_000);

  test("a missing cost stops a budgeted experiment before the worker measures a proposal", async () => {
    scriptWorker(gw);
    evaluator(gw);
    const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 3, budgetUsd: 5 });
    const researcher = await turn(gw, id, 1, "research");
    await researcher.finish(proposal(16));
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result).toMatchObject({ stopReason: "costUnknown", costIncomplete: true, round: 0, report: "" });
    expect(measurements(gw).map((job) => job.candidateJson)).toEqual(["{}"]);
    expect(gw.worker.started.size).toBe(1);
  }, 30_000);

  test("the runner checks an elapsed time limit before dispatching even the baseline", async () => {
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
  }, 30_000);
});

test("a paused claim waits for a separate reviewer and the report receives the reviewer's counterevidence", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["worktrees", "full_access"] } },
  });

  try {
    scriptWorker(gw);
    const settings = { ...(await config(gw, "sources")), rounds: 2 };

    const measured: ResearchConfig = {
      ...settings,
      mode: "measure",
      metric: "latency",
      evaluator: "bench/evaluate.py",
    };

    expect(await failure(start(gw, measured))).toMatch(/updated worker/i);
    expect(await failure(start(gw, { ...settings, target: 0 }))).toMatch(/experiment/i);
    const { id } = await start(gw, settings);
    const research = await turn(gw, id, 1, "research");
    expect(research.prompt).toContain("## Parent");
    expect(research.prompt).toContain("## Prediction");
    expect(research.prompt).toContain("## Falsification");
    const hypothesis = "Batching always improves latency.";
    const analysis = "Study [1] reports a speedup.";
    const study = "https://example.org/study";
    expect((await run(gw, id, "pause")).status).toBe("paused");
    await research.finish(`## Hypothesis\n${hypothesis}\n## Analysis\n${analysis}\n## Sources\n- ${study}`);
    await gw.core.autoresearch.tick();
    expect(await run(gw, id)).toMatchObject({ status: "paused", round: 0, reviewThreadId: "" });
    expect(gw.worker.started.size).toBe(1);
    // The owner can still use the thread. Resume must read the exact research turn, even after a later reply.
    const extra = await gw.api.sendMessage({ threadId: research.threadId, text: "Which batch sizes did we try?" });
    const turnId = extra.turn!.id;
    expect(await eventually(async () => gw.worker.started.has(turnId), Boolean)).toBe(true);
    await finish(gw, research.threadId, turnId, "No batch sizes were tested.");
    expect((await run(gw, id, "resume")).status).toBe("running");
    const review = await turn(gw, id, 3, "review");
    expect(review.threadId).not.toBe(research.threadId);
    expect(review.cwd).not.toBe(research.cwd);
    expect(review.prompt).toContain(hypothesis);
    expect(review.prompt).toContain(study);
    const evidence = "Low traffic increases the queueing delay.";
    const verdict = `## Verdict\nContradicted\n## Evidence\n${evidence}\n## Sources\n- `;
    await review.finish(verdict + "file:///tmp/results");
    const repair = await turn(gw, id, 4, "review");
    expect(repair.threadId).toBe(review.threadId);
    const source = "https://example.org/replication";
    await repair.finish(verdict + source);
    const next = await turn(gw, id, 5, "research");
    expect(next.prompt).toContain("Trial 1 (contradicted)");
    expect(next.prompt).toContain(evidence);
    const prediction = "Queues at peak load will shrink.";
    const falsification = "Longer queues under equal traffic rule out this effect.";

    const followUp = [
      "## Hypothesis\nBatching helps at peak load.",
      "## Prediction\n" + prediction,
      "## Falsification\n" + falsification,
      "## Analysis\nStudy [1] counts only peak hours.",
      "## Sources\n" + study,
    ].join("\n");

    await next.finish("## Parent\n2\n" + followUp);
    const corrected = await turn(gw, id, 6, "research");
    expect(corrected.prompt).toContain("Use readable Markdown");
    await corrected.finish("## Parent\n1\n" + followUp);
    const independent = await turn(gw, id, 7, "review");
    expect(independent.prompt).toContain("Parent 1");
    expect(independent.prompt).toContain(hypothesis);
    expect(independent.prompt).toContain(prediction);
    expect(independent.prompt).toContain(falsification);
    const api = request(gw);
    const pending = await syncRun(api, id);
    expect(pending.trials[1]).toMatchObject({
      index: 2,
      parentIndex: 1,
      prediction,
      decision: "pending",
      sourceCount: 1,
      sources: [],
      brief: true,
    });
    expect((await loadTrials(api, id, [2]))[0]).toMatchObject({ falsification, sources: [study], decision: "pending" });
    await markTrial(api, id, 2, true);
    const marked = await syncRun(api, id, pending);
    expect(marked.trials[1]?.marked).toBe(true);
    await independent.finish("## Verdict\nSupported\n## Evidence\nQueues shrank.\n## Sources\n" + study);
    const report = await turn(gw, id, 8, "report");
    const reviewed = await syncRun(api, id, marked);
    expect(reviewed.trials).toHaveLength(2);
    expect(reviewed.trials[1]).toMatchObject({ index: 2, marked: true, decision: "supported", sourceCount: 1 });
    expect(reviewed.sourceCount).toBe(2);
    expect(report.threadId).toBe(research.threadId);
    expect(report.prompt).toContain(evidence);
    expect(report.prompt).toContain(source);
    expect(report.prompt).toContain("Parent 1");
    expect(report.prompt).toContain(prediction);
    expect(report.prompt).toContain(falsification);
    await report.finish("## Conclusion\nResults vary with traffic.");
    const result = await advance(gw, id, (state) => state.status === "completed");
    expect(result.round).toBe(2);
    expect(result.trials).toHaveLength(2);
    expect(result.trials[1]).toMatchObject({ parentIndex: 1, prediction, falsification, decision: "supported" });
    expect(result.trials[0]).toMatchObject({
      parentIndex: 0,
      hypothesis,
      analysis,
      decision: "contradicted",
      evidence,
      index: 1,
      sources: [study, source],
      metrics: {},
    });
    expect(measurements(gw)).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 30_000);

test("a different worker receives the pinned cache after restart and stopping blocks a late proposal", async () => {
  const file = join(tempDir("canopy-research-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, { worker });
  let original: ResearchRun;

  try {
    scriptWorker(gw);
    evaluator(gw);
    const { id } = await start(gw, await config(gw, "measure"));
    await (await turn(gw, id, 1, "research")).finish(proposal(16));
    await (await turn(gw, id, 2, "report")).finish("## Findings\nBatch 16 improved latency.");
    original = await advance(gw, id, (state) => state.status === "completed");
  } finally {
    await gw.close();
  }

  const restarted = await openScriptedSqliteTestGateway(file, key, { worker: { ...worker, resumeJournal: true } }, gw);

  try {
    const { dataJson } = await restarted.api.autoresearch({ action: "list" });
    const summaries = parseResearchList(dataJson);
    expect(summaries).toHaveLength(1);
    expect(dataJson).not.toContain("Batch 16 improved latency.");
    expect(dataJson).not.toContain("candidateJson");
    expect(summaries[0]).toMatchObject({ id: original.id, status: "completed", round: 1, revision, cacheBytes: 3 });
    expect(await run(restarted, original.id)).toEqual(original);
    const { trials: _trials, ...header } = original;
    expect(await start(restarted, original.config, original.id)).toMatchObject(header);
    const settings = { ...original.config, cacheFromRunId: original.id };
    const other = await config(restarted, "measure", "other");
    expect(await failure(start(restarted, { ...other, cacheFromRunId: original.id }))).toMatch(/cache/i);
    expect(await failure(start(restarted, { ...settings, seed: 40 }))).toMatch(/cache/i);
    expect(await failure(start(restarted, { ...settings, evaluator: "bench/other.py" }))).toMatch(/cache/i);
    const machine = await restarted.addWorker("compute");
    const remote = await restarted.connect(machine.workerId, machine.credential, undefined, worker);
    const target = { ...restarted, worker: remote, workerId: machine.workerId };
    scriptWorker(target);
    evaluator(target);

    const ready = await eventually(
      async () =>
        (await restarted.api.listModels({})).workers.some(
          (w) => w.workerId === machine.workerId && w.configVersion > 0n,
        ),
      Boolean,
    );

    expect(ready).toBe(true);

    const { workspace } = await restarted.api.createWorkspace({
      projectId: settings.projectId,
      workerId: machine.workerId,
      rootPath: "/compute/search",
    });

    await restarted.api.updateWorktreeSettings({
      projectId: settings.projectId,
      workerId: machine.workerId,
      settings: { location: "/trees", branchNaming: ui.BranchNaming.PREFIX },
    });
    const { id } = await start(restarted, { ...settings, workspaceId: workspace!.id });
    const active = await turn(target, id, 1, "research");
    expect(measurements(target)[0]!.cache).toEqual(cache);
    expect(measurements(target)[0]!.revision).toBe(revision);
    expect(measurements(target)[0]!.workspace).toBe("/compute/search");
    expect(measurements(restarted)).toHaveLength(0);
    expect((await run(restarted, id, "stop")).status).toBe("stopped");
    await active.finish(proposal(8));
    // Give the runner both the turn collection step and the subsequent evaluation step.
    await restarted.core.autoresearch.tick();
    await restarted.core.autoresearch.tick();
    expect(await run(restarted, id)).toMatchObject({ status: "stopped", round: 0 });
    expect(measurements(target).map((request) => request.candidateJson)).toEqual(["{}"]);
    expect(await failure(run(restarted, id, "resume"))).toMatch(/run has ended/i);
  } finally {
    await restarted.close();
  }
}, 30_000);

test("restart from the instant a measurement reached the worker never repeats the unconfirmed operation", async () => {
  const dir = tempDir("canopy-measurement-recovery-");
  const file = join(dir, "gateway.sqlite");
  const checkpoint = join(dir, "interrupted.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, { worker });
  let id: string;

  try {
    gw.worker.handlers.set("evaluateResearch", async (_, reply) => {
      // Snapshot the committed state across the real RPC boundary, before any acknowledgement.
      using db = new Database(file, { readonly: true });
      await Bun.write(checkpoint, db.serialize());
      reply(true, { researchEvaluation: { revision, metricsJson: JSON.stringify({ latency: 50, recall: 98 }) } });
    });

    id = (await start(gw, await config(gw, "measure"))).id;
    await gw.core.autoresearch.tick();
    expect((await run(gw, id)).phase).toBe("research");
    expect(measurements(gw)).toHaveLength(1);
  } finally {
    await gw.close();
  }

  // Restore this installation's own checkpoint after all live handles have closed.
  await Bun.write(file, Bun.file(checkpoint));
  const recovered = await openScriptedSqliteTestGateway(file, key, { worker: { ...worker, resumeJournal: true } }, gw);

  try {
    evaluator(recovered);
    await recovered.core.autoresearch.tick();
    const result = await run(recovered, id);
    expect(result.status).toBe("failed");
    expect(result.error).toContain("lost the measurement");
    expect(measurements(recovered)).toHaveLength(0);
  } finally {
    await recovered.close();
  }
}, 30_000);
