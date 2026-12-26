import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { parseResearchDelta, parseResearchExport, type ResearchRun } from "@canopy/domain/autoresearch";
import { parseJson } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { historyPage, loadTrials, markTrial, syncRun } from "@canopy/ui/autoresearch-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  advance,
  config,
  evaluator,
  header,
  measurements,
  proposal,
  request,
  run,
  scriptWorker,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const tempDir = tempDirs();

// Keep the real baseline, pinned commit and runner state. Skip dispatching ten thousand worker jobs.
async function seedHistory(gw: ScriptedTestGateway, id: string) {
  const other = crypto.randomUUID();
  const copies = Array.from({ length: 51 }, () => crypto.randomUUID());

  await gw.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // The page boundary falls inside one timestamp. Only the run ID breaks the tie.
      yield* sql`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json,updated_at)
        SELECT owner_user_id,j.value,project_id,status,revision,json_set(state_json,'$.run.id',j.value),updated_at
        FROM autoresearch_runs r CROSS JOIN json_each(${JSON.stringify(copies)}) j
        WHERE r.owner_user_id=${gw.userId} AND r.id=${id}`;
      yield* sql`UPDATE autoresearch_runs SET revision=revision+1,
        state_json=json_set(state_json,'$.run.round',10000,'$.run.evaluatorMs',10042)
        WHERE owner_user_id=${gw.userId} AND id=${id}`;
      yield* sql`WITH RECURSIVE rounds(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM rounds WHERE i<10000)
        INSERT INTO autoresearch_trials(owner_user_id,run_id,idx,modified,trial_json)
        SELECT owner_user_id,id,i,revision,json_object(
          'index',i,'parentIndex',0,'hypothesis','Queue strategy '||i||' improves latency.',
          'prediction','Reduce latency by '||i||' microseconds.',
          'analysis',CASE i WHEN 615 THEN 'The saturation threshold was nine requests.' ELSE 'Analysis '||i END,
          'evidence','Sample '||i,'durationMs',1,'sources',json_array(),
          'decision',CASE WHEN i=23 THEN 'improved' ELSE 'rejected' END,
          'metrics',json_object('latency',CASE WHEN i=23 THEN 40 ELSE 110 END,'recall',98,'samples',i),
          'candidateJson','{"batch":8,"depth":'||i||'}')
        FROM autoresearch_runs CROSS JOIN rounds WHERE owner_user_id=${gw.userId} AND id=${id}`;

      // Another owner can choose the same run ID and trial indices.
      yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${other},'other@example.test','Other','user')`;
      yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${other},${other},'Private','private')`;
      yield* sql`INSERT INTO autoresearch_runs(owner_user_id,id,project_id,status,revision,state_json)
        SELECT ${other},id,${other},status,revision,
          json_set(state_json,'$.run.config.projectId',${other},'$.run.config.question','Private question')
        FROM autoresearch_runs WHERE owner_user_id=${gw.userId} AND id=${id}`;
      yield* sql`INSERT INTO autoresearch_trials(owner_user_id,run_id,idx,modified,trial_json)
        SELECT ${other},run_id,idx,modified,
          json_set(trial_json,'$.hypothesis','Private saturation data','$.decision','improved','$.metrics.latency',1)
        FROM autoresearch_trials WHERE owner_user_id=${gw.userId} AND run_id=${id} AND idx=311`;
    }),
  );

  return [id, ...copies].sort().reverse();
}

async function initialIndex(gw: ScriptedTestGateway) {
  scriptWorker(gw);
  evaluator(gw);
  const { id } = await start(gw, { ...(await config(gw, "measure")), rounds: 20_000, stopOnExhaustion: true });
  await gw.core.autoresearch.tick();
  expect(await run(gw, id, "pause")).toMatchObject({ status: "paused", phase: "research" });
  const ids = await seedHistory(gw, id);
  const api = request(gw);
  const first = await historyPage(api);
  expect(first.next).not.toBe("");
  const last = await historyPage(api, first.next);
  expect(last.next).toBe("");
  expect([...first.runs, ...last.runs].map((item) => item.id)).toEqual(ids);

  // Change an already fetched page. Saving the final page's revision would silently lose this pin.
  let pinned = false;

  const index = await syncRun(async (...args) => {
    const data = await api(...args);

    if (!pinned) {
      const page = parseResearchDelta(data);
      expect(page.run?.trials.length).toBeLessThanOrEqual(256);

      if (page.run?.trials.some((trial) => trial.index === 311)) {
        expect(page.run.trials.at(-1)?.index).toBe(511);
        await markTrial(api, id, 311, true);
        pinned = true;
      }
    }

    return data;
  }, id);

  expect(index.trials).toHaveLength(10_001);
  expect(index.trials.findIndex((trial, i) => trial.index !== i)).toBe(-1);
  expect(index.trials[311]).toMatchObject({
    marked: false,
    brief: true,
    parentIndex: 0,
    hypothesis: "Queue strategy 311 improves latency.",
    prediction: "Reduce latency by 311 microseconds.",
    metrics: { latency: 110, recall: 98, samples: 311 },
    sources: [],
    analysis: "",
    evidence: "",
    candidateJson: "",
  });
  const indices = Array.from({ length: 13 }, (_, i) => i);
  expect(await failure(api("details", id, JSON.stringify({ indices })))).toMatch(/12/);
  await markTrial(api, id, 9999, true);

  return index;
}

async function restoredIndex(gw: ScriptedTestGateway, before: ResearchRun) {
  const api = request(gw);
  const { id } = before;
  const delta = parseResearchDelta(await api("sync", id, JSON.stringify({ revision: before.syncRevision, after: -1 })));
  expect(delta.more).toBe(false);
  expect(delta.run?.trials.map((trial) => [trial.index, trial.marked])).toEqual([
    [311, true],
    [9999, true],
  ]);
  const updated = await syncRun(api, id, before);
  expect(updated.trials).toHaveLength(10_001);
  expect(updated.trials[311]?.marked).toBe(true);
  expect(updated.trials[9999]?.marked).toBe(true);
  expect(await syncRun(api, id, updated)).toBe(updated);
  const unchanged = await api("sync", id, JSON.stringify({ revision: updated.syncRevision, after: -1 }));
  expect(parseJson(unchanged)).toEqual({ revision: delta.revision, more: false });

  const details = await loadTrials(api, id, [9999, 311]);
  expect(details.map((trial) => trial.index)).toEqual([311, 9999]);
  expect(details[0]).toMatchObject({
    marked: true,
    hypothesis: "Queue strategy 311 improves latency.",
    analysis: "Analysis 311",
    evidence: "Sample 311",
  });
  expect(parseJson(details[0]!.candidateJson)).toEqual({ batch: 8, depth: 311 });

  const privateRows = await gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`SELECT marked FROM autoresearch_trials
      WHERE owner_user_id<>${gw.userId} AND run_id=${id} AND idx=311`,
    ),
  );

  expect(privateRows).toEqual([{ marked: 0 }]);
  await markTrial(api, id, 311, false);

  return updated;
}

test("a 10,000-round run syncs sparse changes across restart and can branch and search beyond recent trials", async () => {
  const file = join(tempDir("canopy-research-history-"), "gateway.sqlite");
  const key = randomBytes(32);
  const original = await openScriptedSqliteTestGateway(file, key, { worker });
  let before: ResearchRun;

  try {
    before = await initialIndex(original);
  } finally {
    await original.close();
  }

  const gw = await openScriptedSqliteTestGateway(file, key, { worker: { ...worker, resumeJournal: true } }, original);

  try {
    const updated = await restoredIndex(gw, before);
    const { id } = updated;
    scriptWorker(gw);
    evaluator(gw);
    await run(gw, id, "resume");
    const first = await turn(gw, id, 1, "research");
    expect(first.prompt.length).toBeLessThan(64_000);
    expect(first.prompt).toContain("Queue strategy 10000 improves latency.");
    expect(first.prompt).toContain("Queue strategy 23 improves latency.");
    expect(first.prompt).toContain("Trials 1–7440");
    expect(first.prompt).toContain("7439 rejected");
    expect(first.prompt).not.toContain("Queue strategy 567 improves latency.");
    await first.finish("## Parent\n311\n" + proposal(12) + "\n## Search\n#567");
    const second = await turn(gw, id, 2, "research");
    expect(second.prompt).toContain("Queue strategy 567 improves latency.");
    expect(parseJson(measurements(gw)[0]!.candidateJson)).toEqual({ batch: 12, depth: 311 });
    await second.finish(proposal(16) + "\n## Search\nsaturation");
    const last = await turn(gw, id, 3, "research");
    expect(last.prompt).toContain("The saturation threshold was nine requests.");
    expect(last.prompt).not.toContain("Private saturation data");
    await last.finish("## Exhausted\nYes");
    const report = await turn(gw, id, 4, "report");
    expect(report.prompt.length).toBeLessThan(64_000);
    expect(report.prompt).toContain("Queue strategy 23 improves latency.");
    await report.finish("The earlier queue strategy still wins.");
    await advance(gw, id, (state) => state.status === "completed", header);
    const api = request(gw);
    const result = await syncRun(api, id, updated);
    expect(result).toMatchObject({ round: 10_002, evaluatorMs: 10_126, stopReason: "exhausted", status: "completed" });
    expect(result.trials).toHaveLength(10_003);
    expect(result.trials[311]?.index).toBe(311);
    expect(result.trials[311]?.marked).not.toBe(true);
    expect(result.trials[9999]?.marked).toBe(true);
    // Both beat the baseline and the recent trials but neither beats the old leader.
    expect(result.trials[10_001]).toMatchObject({ index: 10_001, parentIndex: 311, decision: "rejected" });
    expect(result.trials[10_002]).toMatchObject({ index: 10_002, parentIndex: 0, decision: "rejected" });
    const tail = parseResearchExport(await api("export", id, JSON.stringify({ after: 10_000, until: 10_002 })));
    expect(tail.trials.map((trial) => trial.index)).toEqual([10_001, 10_002]);
    expect(tail.parents.find((trial) => trial.index === 311)?.hypothesis).toBe("Queue strategy 311 improves latency.");

    const rows = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT json_extract(state_json,'$.run.trials') AS embedded
        FROM autoresearch_runs WHERE owner_user_id=${gw.userId} AND id=${id}`,
      ),
    );

    expect(rows).toEqual([{ embedded: "[]" }]);
  } finally {
    await gw.close();
  }
}, 30_000);
