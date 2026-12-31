import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { parseResearchDelta, parseResearchExport, type ResearchRun } from "@canopy/domain/autoresearch";
import { parseJson } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { historyPage, loadTrials, markTrial, syncRun } from "@canopy/ui/autoresearch-client";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { deleteResearch } from "../../apps/gateway/src/core/autoresearch-lifecycle.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import {
  advance,
  config,
  evaluator,
  finish,
  header,
  measurements,
  proposal,
  request,
  resetResearchGateway,
  run,
  scriptWorker,
  settingsFor,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { answers, eventually, failure, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";
import { startGatewayRpc } from "./support/gateway-rpc.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const temp = tempDirs();
const hypothesis = "## Hypothesis\nBatching helps.\n## Analysis\nFewer requests reduce overhead.";
const claim = hypothesis + "\n## Sources\n- https://example.org/study";
const verdict = "## Verdict\nsupported\n## Evidence\nFewer requests.\n## Sources\n- https://example.org/check";
const report = "The replication supports batching.";

async function thread(gw: ScriptedTestGateway, threadId: string) {
  return (await gw.api.getThread({ threadId })).thread!;
}

async function archived(gw: ScriptedTestGateway, threadId: string, runId: string, role: string) {
  const saved = await eventually(
    async () => {
      await gw.core.autoresearch.tick();

      return thread(gw, threadId);
    },
    (t) => t.status === "archived",
  );

  expect(saved).toMatchObject({ status: "archived", autoresearchId: runId, autoresearchRole: role });
  expect(saved.archivedAt).toBeDefined();
}

async function transcript(gw: ScriptedTestGateway, threadId: string) {
  const updates = await watchUntil(gw.api, threadId, (all) => all.some((u) => u.change.case === "snapshot"));

  return answers(updates);
}

async function checkVisibility(gw: ScriptedTestGateway, saved: ResearchRun, ordinaryId: string) {
  const projectId = saved.config.projectId;
  const projectIds = [projectId];
  expect((await thread(gw, ordinaryId)).status).toBe("idle");
  await gw.api.setThreadArchived({ threadId: ordinaryId, archived: true });
  const hidden = await gw.api.listArchivedThreads({ projectIds });
  expect(hidden).toMatchObject({ threads: [{ id: ordinaryId }], totalCount: 1 });
  expect((await gw.api.listArchivedThreads({ projectIds, countOnly: true })).totalCount).toBe(1);
  const all = { projectIds, includeAutoresearch: true };
  const shown = await gw.api.listArchivedThreads(all);
  expect(shown.totalCount).toBe(3);
  expect((await gw.api.listArchivedThreads({ ...all, countOnly: true })).totalCount).toBe(3);
  expect(shown.threads.map((t) => t.id).sort()).toEqual([ordinaryId, saved.threadId, saved.reviewThreadId].sort());
  const query = { projectId, query: report, includeArchived: true };
  expect((await gw.api.searchProjectMessages(query)).matches).toHaveLength(0);
  const found = await gw.api.searchProjectMessages({ ...query, includeAutoresearch: true });
  expect(found.matches).toMatchObject([{ threadId: saved.threadId, archived: true }]);
}

function remove(gw: Pick<ScriptedTestGateway, "api">, runId: string) {
  return gw.api.autoresearch({ action: "delete", runId, configJson: "" });
}

async function deleted(gw: ScriptedTestGateway, runId: string, ids: string[]) {
  const rows = await gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql<{ id: string }>`SELECT id FROM threads
        WHERE owner_user_id=${gw.userId} AND deleted_at IS NOT NULL
        AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) ORDER BY id`,
    ),
  );

  expect(rows.map((row) => row.id)).toEqual(ids.toSorted());

  for (const threadId of ids) expect(await failure(gw.api.getThread({ threadId }))).toMatch(/not found/i);
  expect(await failure(run(gw, runId))).toMatch(/not found/i);
  expect((await historyPage(request(gw))).runs.map((item) => item.id)).not.toContain(runId);
}

async function planner(gw: ScriptedTestGateway) {
  const project = (await gw.api.getOverview({})).projects.find((item) => item.kind === "scratch")!;
  const draft = settingsFor(project.id, project.workspaces[0]!.id, "sources");
  const plans = researchPlans(request(gw));
  const key = crypto.randomUUID();
  const { threadId } = await plans.plan(key, draft, "Which evidence would help?");
  const turnId = await eventually(async () => Array.from(gw.worker.started.keys())[0], Boolean);

  if (!turnId) throw new Error("Missing planning turn");
  expect(await thread(gw, threadId)).toMatchObject({ autoresearchRole: "planner", autoresearchId: "" });
  await finish(gw, threadId, turnId, "## Message\nCompare replications.");

  return { key, threadId };
}

// Reopen the same installation under another owner. Neither a terminal run nor its deletion receipt grants access.
async function checkOtherOwner(file: string, key: Buffer, stoppedId: string, deletedId: string) {
  const runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: key.toString("base64") });

  try {
    const other = await ensureDevUser(runtime, "other@example.test");
    const rpc = await startGatewayRpc(runtime, other, key, { sqlitePath: file });

    try {
      expect(await failure(remove(rpc, stoppedId))).toMatch(/not found/i);
      expect(await failure(remove(rpc, deletedId))).toMatch(/not found/i);
    } finally {
      await rpc.close();
    }
  } finally {
    await runtime.dispose();
  }
}

describe("autoresearch lifecycle, archiving, and deletion", () => {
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

  test("a report larger than the sync budget completes and remains in the archived research thread", async () => {
    scriptWorker(gw);
    const { id } = await start(gw, { ...(await config(gw, "sources")), stopOnExhaustion: true });
    await (await turn(gw, id, 1, "research")).finish("## Exhausted\nYes");
    const text = "# Findings\n\n" + "測定結果".repeat(90000) + "\n\nEnd of report.";
    await (await turn(gw, id, 2, "report")).finish(text);
    const saved = await advance(gw, id, (s) => s.status === "completed");
    expect(saved.report).toContain("Open the research thread");
    expect(saved.report).toContain("# Findings");
    expect(saved.report).not.toContain("End of report.");
    expect(gw.worker.started.size).toBe(2);
    await archived(gw, saved.threadId, id, "researcher");
    expect(await transcript(gw, saved.threadId)).toContain(text);
  }, 30_000);

  test("delete refuses running and paused runs and waits for a stopped run's last turn to settle", async () => {
    scriptWorker(gw);
    const { id } = await start(gw, await config(gw, "sources"));
    // No thread exists yet, so the run status alone must prevent deletion.
    expect(await failure(remove(gw, id))).toContain("Stop the run");
    const researcher = await turn(gw, id, 1, "research");
    expect(await failure(gw.api.deleteThread({ threadId: researcher.threadId }))).toMatch(/stop the research/i);
    await run(gw, id, "pause");
    expect(await failure(gw.api.setThreadArchived({ threadId: researcher.threadId, archived: true }))).toMatch(
      /stop the research/i,
    );
    await researcher.finish(claim);
    await gw.core.autoresearch.tick();
    expect((await thread(gw, researcher.threadId)).status).toBe("idle");
    expect(await failure(remove(gw, id))).toContain("Stop the run");
    expect((await run(gw, id)).status).toBe("paused");
    await run(gw, id, "resume");
    const reviewer = await turn(gw, id, 2, "review");

    const current = await eventually(
      () => thread(gw, reviewer.threadId),
      (t) => t.status === "running",
    );

    expect(current.status).toBe("running");
    expect((await run(gw, id, "stop")).status).toBe("stopped");
    await gw.core.autoresearch.tick();
    expect((await thread(gw, reviewer.threadId)).status).toBe("running");
    expect(await failure(remove(gw, id))).toContain("thread is still busy");
    expect((await thread(gw, researcher.threadId)).autoresearchId).toBe(id);
    await reviewer.finish(verdict);
    await archived(gw, reviewer.threadId, id, "reviewer");
    await archived(gw, researcher.threadId, id, "researcher");
    expect(await transcript(gw, reviewer.threadId)).toContain(verdict);
    expect(await run(gw, id)).toMatchObject({ status: "stopped", round: 0, report: "" });
    await remove(gw, id);
    await deleted(gw, id, [researcher.threadId, reviewer.threadId]);
  }, 30_000);

  test("a failed measurement archives the researcher and implementer before owner deletion", async () => {
    scriptWorker(gw);
    evaluator(gw, "b".repeat(40));
    const { id } = await start(gw, { ...(await config(gw, "measure")), directed: true });
    const researcher = await turn(gw, id, 1, "research");
    await researcher.finish(hypothesis);
    const active = await advance(gw, id, (s) => !!s.implementing && gw.worker.started.size >= 2);
    const implementer = active.implementerThreadId!;
    expect(await thread(gw, implementer)).toMatchObject({ autoresearchRole: "implementer", autoresearchId: id });
    await finish(gw, implementer, Array.from(gw.worker.started.keys())[1]!, "## Parameters\n- batch: 16");
    const failed = await advance(gw, id, (s) => s.status === "failed");
    expect(failed.error).toMatch(/measurement.*match/i);
    await archived(gw, researcher.threadId, id, "researcher");
    await archived(gw, implementer, id, "implementer");
    await remove(gw, id);
    await deleted(gw, id, [researcher.threadId, implementer]);
  }, 30_000);

  test("deleting a run keeps a manually continued conversation and removes the untouched reviewer", async () => {
    scriptWorker(gw);
    const settings = await config(gw, "sources");
    const { id } = await start(gw, settings);
    const researcher = await turn(gw, id, 1, "research");
    const { threadId } = researcher;
    await run(gw, id, "pause");
    await researcher.finish(claim);
    const text = "Which batch sizes did we try?";
    const reply = "No batch sizes were tested.";
    const extra = await gw.api.sendMessage({ threadId, text });
    const turnId = extra.turn!.id;
    expect(await eventually(async () => gw.worker.started.has(turnId), Boolean)).toBe(true);
    await finish(gw, threadId, turnId, reply);
    await run(gw, id, "resume");
    const reviewer = await turn(gw, id, 3, "review");
    await reviewer.finish(verdict);
    // A later automatic turn must not hide the earlier owner message from cleanup.
    await (await turn(gw, id, 4, "report")).finish(report);
    await advance(gw, id, (s) => s.status === "completed");
    await archived(gw, reviewer.threadId, id, "reviewer");
    expect((await thread(gw, threadId)).status).toBe("idle");
    await remove(gw, id);
    await deleted(gw, id, [reviewer.threadId]);
    expect(await thread(gw, threadId)).toMatchObject({ status: "idle", autoresearchRole: "", autoresearchId: "" });
    expect(await transcript(gw, threadId)).toContain(reply);
    const messages = await gw.api.searchProjectMessages({ projectId: settings.projectId, query: text });
    expect(messages.matches).toMatchObject([{ threadId, turnId, agent: false }]);
  }, 30_000);

  test("deleting research cannot cascade into an ordinary side thread", async () => {
    scriptWorker(gw);
    const settings = await config(gw, "sources");
    const { id } = await start(gw, settings);
    const researcher = await turn(gw, id, 1, "research");
    const { projectId, workspaceId, provider } = settings;
    const parentThreadId = researcher.threadId;
    const child = (await gw.api.createThread({ projectId, workspaceId, provider, parentThreadId })).thread!;

    const idle = await eventually(
      () => thread(gw, child.id),
      (t) => t.status === "idle",
    );

    expect(idle).toMatchObject({ parentThreadId, status: "idle", autoresearchRole: "", autoresearchId: "" });
    await run(gw, id, "stop");
    await researcher.finish(claim);
    await gw.core.autoresearch.tick();
    expect(await failure(remove(gw, id))).toContain("side threads");
    expect(await thread(gw, child.id)).toMatchObject({ parentThreadId, status: "idle" });
    expect((await thread(gw, parentThreadId)).autoresearchId).toBe(id);
    expect((await run(gw, id)).status).toBe("stopped");
    await gw.api.deleteThread({ threadId: child.id });
    await remove(gw, id);
    await deleted(gw, id, [parentThreadId]);
  }, 30_000);

  test("a run without threads publishes one final alert and one committed removal across rollback and retries", async () => {
    const sub = gw.core.hub.subscribeOverview();

    try {
      await gw.core.autoresearch.stop();
      const settings = await config(gw, "sources");
      const { id } = await start(gw, settings);
      expect(await run(gw, id, "stop")).toMatchObject({ status: "stopped", threadId: "" });
      await expect(
        gw.core[coreState].actions.transaction(async () => {
          await deleteResearch(gw.core, id);
          throw new Error("cancel deletion");
        }),
      ).rejects.toThrow("cancel deletion");
      expect((await run(gw, id)).status).toBe("stopped");
      await remove(gw, id);
      await remove(gw, id.toUpperCase());
      sub.close();
      const events = [];

      for await (const { change } of sub.updates) {
        if (change.case === "autoresearchFinished" || change.case === "autoresearchDeleted") events.push(change);
      }

      expect(events).toMatchObject([
        { case: "autoresearchFinished", value: { runId: id, status: "stopped", question: settings.question } },
        { case: "autoresearchDeleted", value: id },
      ]);
    } finally {
      sub.close();
    }
  });

  test("reopening an archived research thread is durable and a fork protects its shared history", async () => {
    scriptWorker(gw);
    const { id } = await start(gw, await config(gw, "sources"));
    const research = await turn(gw, id, 1, "research");
    await run(gw, id, "stop");
    await research.finish(claim);
    const threadId = research.threadId;
    await archived(gw, threadId, id, "researcher");
    await gw.api.setThreadArchived({ threadId, archived: false });
    await gw.core.autoresearch.tick();
    expect((await thread(gw, threadId)).status).toBe("idle");

    const fork = (await gw.api.createThread({ forkThreadId: threadId, forkAtTurnId: research.turnId })).thread!;
    expect(fork).toMatchObject({ autoresearchId: "", autoresearchRole: "" });
    await remove(gw, id);
    expect(await thread(gw, threadId)).toMatchObject({ status: "idle", autoresearchId: "", autoresearchRole: "" });
    expect(await transcript(gw, fork.id)).toContain(claim);
  }, 30_000);
});

test("after restart a completed run archives readable threads and deletes only its own execution threads", async () => {
  const file = join(temp("canopy-research-lifecycle-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, { worker });
  const id = crypto.randomUUID();
  const replacementId = crypto.randomUUID();
  let ordinaryId: string;
  let plan: Awaited<ReturnType<typeof planner>>;

  try {
    scriptWorker(gw);
    plan = await planner(gw);
    const settings = await config(gw, "sources");
    await start(gw, settings, id);
    const researcher = await turn(gw, id, 2, "research");
    const active = await thread(gw, researcher.threadId);
    expect(active).toMatchObject({ autoresearchRole: "researcher", autoresearchId: id });
    const { projectId, workspaceId, provider, title } = active;
    const ordinary = await gw.api.createThread({ projectId, workspaceId, provider, title });
    ordinaryId = ordinary.thread!.id;
    expect(ordinary.thread).toMatchObject({ title, autoresearchRole: "", autoresearchId: "" });
    await researcher.finish(claim);
    const reviewer = await turn(gw, id, 3, "review");
    expect(await thread(gw, reviewer.threadId)).toMatchObject({ autoresearchRole: "reviewer", autoresearchId: id });
    await reviewer.finish(verdict);
    await (await turn(gw, id, 4, "report")).finish(report);
    // Close before the next maintenance pass, when archival might still be outstanding.
    await advance(gw, id, (s) => s.status === "completed");
  } finally {
    await gw.close();
  }

  const reopened = await openScriptedSqliteTestGateway(file, key, { worker: { ...worker, resumeJournal: true } }, gw);

  try {
    const saved = await run(reopened, id);
    expect(saved).toMatchObject({ status: "completed", report });
    await archived(reopened, saved.threadId, id, "researcher");
    await archived(reopened, saved.reviewThreadId, id, "reviewer");
    expect(await transcript(reopened, saved.threadId)).toContain(report);
    expect(await transcript(reopened, saved.reviewThreadId)).toContain(verdict);
    await checkVisibility(reopened, saved, ordinaryId);
    expect((await historyPage(request(reopened))).runs.map((item) => item.id)).toEqual([id]);
    await remove(reopened, id);
    await start(reopened, saved.config, replacementId);
    await remove(reopened, id);
    await deleted(reopened, id, [saved.threadId, saved.reviewThreadId]);
    expect(await thread(reopened, ordinaryId)).toMatchObject({
      status: "archived",
      autoresearchRole: "",
      autoresearchId: "",
    });
    expect(await thread(reopened, plan.threadId)).toMatchObject({ autoresearchRole: "planner", autoresearchId: "" });
    expect((await researchPlans(request(reopened)).proposal(plan.key, plan.threadId)).message).toBe(
      "Compare replications.",
    );
    expect(await failure(start(reopened, saved.config, id))).toContain("run was deleted");
    expect((await historyPage(request(reopened))).runs.map((item) => item.id)).toEqual([replacementId]);
    expect((await run(reopened, replacementId, "stop")).status).toBe("stopped");
  } finally {
    await reopened.close();
  }

  await checkOtherOwner(file, key, replacementId, id);
}, 30_000);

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
  const file = join(temp("canopy-research-history-"), "gateway.sqlite");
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
    const finalReport = await turn(gw, id, 4, "report");
    expect(finalReport.prompt.length).toBeLessThan(64_000);
    expect(finalReport.prompt).toContain("Queue strategy 23 improves latency.");
    await finalReport.finish("The earlier queue strategy still wins.");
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
