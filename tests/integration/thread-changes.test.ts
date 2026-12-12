import { afterAll, beforeAll, expect, test } from "bun:test";
import { InteractionKind, PermissionMode, Provider, TurnOutcome } from "@canopy/contracts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

let gateway: ScriptedTestGateway;
let projectId: string;
let workspaceId: string;

beforeAll(async () => {
  gateway = await startScriptedSqliteTestGateway();
  const { api, workerId } = gateway;
  projectId = (await api.createProject({ name: "Review" })).project!.id;
  workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo/review" })).workspace!.id;
  gateway.worker.holdTurns = true;
}, 60_000);

afterAll(async () => gateway?.close());

async function createThread() {
  const { api } = gateway;

  const { thread } = await api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    title: "Test results",
    permissionMode: PermissionMode.ASK,
  });

  const threadId = thread!.id;

  const ready = await eventually(
    () => api.getThread({ threadId }),
    (r) => r.thread?.status === "idle",
  );

  expect(ready.thread?.status).toBe("idle");

  return threadId;
}

async function start(threadId: string) {
  const { api } = gateway;
  const { turn } = await api.sendMessage({ threadId, text: "Check changes", clientRequestId: Bun.randomUUIDv7() });

  const ready = await eventually(
    () => api.getThread({ threadId }),
    (r) => r.thread?.status === "running",
  );

  expect(ready.thread?.status).toBe("running");

  return turn!.id;
}

test("a review merges decisions and turn recovery without acknowledging the result", async () => {
  const { api, worker } = gateway;
  const threadId = await createThread();
  const turnId = await start(threadId);
  const requestId = Bun.randomUUIDv7();
  worker.ask({
    threadId,
    turnId,
    requestId,
    kind: InteractionKind.QUESTION,
    toolName: "request_user_input",
    requestJson: JSON.stringify({ questions: [{ id: "q", question: "Include **notes**?", options: [] }] }),
  });

  const pending = await eventually(
    () => api.getThreadChanges({}),
    (r) => r.changes.some((c) => c.id === requestId),
  );

  expect(pending.changes).toMatchObject([
    { id: requestId, kind: "question", status: "pending", preview: "Include notes?" },
  ]);
  await api.answerInteraction({ requestId, answerJson: JSON.stringify({ q: { answers: ["Private answer"] } }) });
  worker.emit(threadId, turnId, {
    case: "turnFinished",
    value: { outcome: TurnOutcome.FAILED, reason: "Build failed" },
  });

  const since = pending.through!;

  const failed = await eventually(
    () => api.getThreadChanges({ since }),
    (r) => r.changes.some((c) => c.status === "failed"),
  );

  expect(failed.changes).toHaveLength(2);
  expect(failed.changes.find((c) => c.id === requestId)).toMatchObject({
    status: "answered",
    preview: "Include notes?",
  });
  expect(failed.changes.find((c) => c.id === turnId)).toMatchObject({ status: "failed", preview: "Build failed" });

  const next = await start(threadId);

  const resumed = await eventually(
    () => api.getThreadChanges({ since }),
    (r) => r.changes.some((c) => c.status === "failed_resumed"),
  );

  expect(resumed.changes.find((c) => c.id === next)).toMatchObject({ status: "failed_resumed", count: 2 });
  worker.finish(threadId, next, "Tests passed. api_key=example-value");

  const completed = await eventually(
    () => api.getThreadChanges({ since }),
    (r) => r.changes.some((c) => c.status === "failed_recovered"),
  );

  expect(completed.changes).toHaveLength(2);
  expect(completed.changes.find((c) => c.id === next)).toMatchObject({
    projectId,
    threadId,
    status: "failed_recovered",
    count: 2,
    preview: "Tests passed. api_key=[redacted]",
  });
  expect((await api.getThreadChanges({ since: completed.through })).changes).toEqual([]);
  expect((await api.getThread({ threadId })).thread?.unseenResult).toBe("completed");

  await api.setThreadRead({ threadId, unread: false });
  expect((await api.getThreadChanges({ since: resumed.through })).changes).toMatchObject([
    { id: next, status: "completed", count: 1 },
  ]);
}, 20_000);

test("only current owner history remains visible, including the last goal state in the archive", async () => {
  const { api } = gateway;
  const threadId = await createThread();
  const since = (await api.getThreadChanges({})).through!;
  const { goal } = await api.setGoal({ threadId, action: "set", objective: "Check docs" });
  await api.setGoal({ threadId, action: "pause" });
  await api.setThreadArchived({ threadId, archived: true });

  const other = Bun.randomUUIDv7();
  const query = (sql: string) => gateway.core.linkedAgents.query(sql, [other]);
  await query("INSERT INTO users(id,email,display_name,role) VALUES($1,'another@example.test','Other','user')");
  await query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$1,'Other','other')");
  await query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
    VALUES($1,$1,$1,$1,'main','gateway','openai','failed')`);
  await query(
    `INSERT INTO goals(id,thread_id,objective,status,created_by) VALUES($1,$1,'Private','active','provider')`,
  );

  const report = await eventually(
    () => api.getThreadChanges({ since }),
    (r) => r.changes.some((c) => c.id === goal!.id),
  );

  expect(report.changes).toMatchObject([
    { threadId, kind: "goal", status: "paused", preview: "Check docs", archived: true },
  ]);
  await api.deleteThread({ threadId });
  expect((await api.getThreadChanges({ since })).changes).toEqual([]);
  expect(await failure(api.getThreadChanges({ since: { seconds: -1n } }))).toContain(
    "Choose a start time in the past.",
  );
}, 20_000);
