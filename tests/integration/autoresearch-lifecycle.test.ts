import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { ResearchRun } from "@canopy/domain/autoresearch";
import { tempDirs } from "@canopy/testing";
import { historyPage } from "@canopy/ui/autoresearch-client";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { SqlClient } from "effect/sql";
import { deleteResearch } from "../../apps/gateway/src/core/autoresearch-lifecycle.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import {
  advance,
  config,
  evaluator,
  finish,
  request,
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

test("a report larger than the sync budget completes and remains in the archived research thread", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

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

test("delete refuses running and paused runs and waits for a stopped run's last turn to settle", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("a failed measurement archives the researcher and implementer before owner deletion", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("deleting a run keeps a manually continued conversation and removes the untouched reviewer", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("deleting research cannot cascade into an ordinary side thread", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);

test("a run without threads publishes one final alert and one committed removal across rollback and retries", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });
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
    await gw.close();
  }
});

test("reopening an archived research thread is durable and a fork protects its shared history", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 30_000);
