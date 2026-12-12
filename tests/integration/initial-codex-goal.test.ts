import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { SqlClient } from "effect/sql";
import { tempDirs } from "@canopy/testing";
import { GoalDirective, MentionKind, Provider } from "@canopy/contracts";
import { GatewayStore, GoalStore } from "@canopy/gateway/store";
import { coreDeliver } from "../../apps/gateway/src/core/core-commands.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

const tempDir = tempDirs();
const key = randomBytes(32);
const worker = { hello: { host: { os: "win32" } }, resumeJournal: true };
const rootPath = "C:\\repo";
let file: string;
let gw: ScriptedTestGateway;
let projectId: string;
let workspaceId: string;

beforeAll(async () => {
  file = join(tempDir("canopy-initial-goal-"), "gateway.sqlite");
  gw = await openScriptedSqliteTestGateway(file, key, { worker });
  projectId = (await gw.api.createProject({ name: "Initial goals" })).project!.id;
  workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;
}, 60_000);

afterAll(async () => gw?.close());

async function initialGoal(reject = false) {
  // A command ACK may arrive before the journal publishes the session ID.
  gw.worker.handlers.set("createThread", (_, reply) => {
    if (reject) reply(false, { errorCode: "CWD_NOT_FOUND", errorMessage: "Workspace unavailable" });
    else reply(true);
  });

  const { thread } = await gw.api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    title: "Initial goal",
    initialMessage: "/goal Review the workspace",
    initialMentions: [{ kind: MentionKind.COMMAND, name: "goal", source: "platform", end: 5 }],
  });

  const threadId = thread!.id;
  await deliveriesFinished();

  return threadId;
}

async function deliveriesFinished() {
  expect(
    await eventually(
      async () => gw.core[coreState].commandDeliveries,
      (count) => count === 0,
    ),
  ).toBe(0);
}

function commands(threadId: string) {
  return gw.worker.commands.flatMap((kind) =>
    kind.case === "setGoal" && kind.value.threadId === threadId ? [kind.value] : [],
  );
}

function ready(threadId: string) {
  return gw.worker.emit(threadId, "", { case: "threadReady", value: { providerThreadId: "native-" + threadId } });
}

test("an initial /goal waits for the Codex session even after CreateThread succeeds", async () => {
  const threadId = await initialGoal();
  expect(commands(threadId)).toHaveLength(0);
  ready(threadId);

  const run = await eventually(async () => commands(threadId)[0], Boolean);
  expect(run).toMatchObject({
    directive: GoalDirective.RUN,
    objective: "Review the workspace",
    thread: { threadId, cwd: rootPath, providerThreadId: "native-" + threadId },
  });
});

test("only the current active goal is sent when Codex becomes ready", async () => {
  const threadId = await initialGoal();
  await gw.api.setGoal({ threadId, action: "pause" });
  await gw.api.setGoal({ threadId, action: "clear" });
  const { goal } = await gw.api.setGoal({ threadId, action: "set", objective: "Review docs", tokenBudget: 500n });
  await deliveriesFinished();
  expect(commands(threadId)).toHaveLength(0);
  ready(threadId);
  const run = await eventually(async () => commands(threadId)[0], Boolean);
  expect(run).toMatchObject({ goalId: goal!.id, objective: "Review docs", nativeTokenBudget: 500n });
});

test("a failed Codex creation blocks the waiting goal with the creation error", async () => {
  const threadId = await initialGoal(true);
  const goal = await gw.runtime.runPromise(GoalStore.use((store) => store.latest(threadId)));
  expect(goal).toMatchObject({ status: "blocked", error: "CWD_NOT_FOUND: Workspace unavailable" });
  expect(commands(threadId)).toHaveLength(0);
});

async function commandsAtReadiness(threadId: string) {
  const event = ready(threadId);
  expect(
    await eventually(
      async () => gw.worker.acks.get(threadId),
      (seq) => seq === event.journalSeq,
    ),
  ).toBe(event.journalSeq);

  return gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`SELECT id FROM worker_commands WHERE thread_id=${threadId} AND kind='setGoal'`,
    ),
  );
}

test("a goal paused before readiness stays paused until the user resumes it", async () => {
  const threadId = await initialGoal();
  await gw.api.setGoal({ threadId, action: "pause" });
  expect(await commandsAtReadiness(threadId)).toHaveLength(0);
  await gw.api.setGoal({ threadId, action: "resume" });
  const run = await eventually(async () => commands(threadId)[0], Boolean);
  expect(run).toMatchObject({ directive: GoalDirective.RUN, objective: "Review the workspace" });
});

test("a restart before readiness and repeated session reports produce one durable goal command", async () => {
  const threadId = await initialGoal();
  const previous = gw;
  await previous.close();
  gw = await openScriptedSqliteTestGateway(file, key, { worker }, previous);
  ready(threadId);
  expect(await commandsAtReadiness(threadId)).toHaveLength(1);
  const run = await eventually(async () => commands(threadId)[0], Boolean);
  expect(run?.thread?.providerThreadId).toBe("native-" + threadId);
});

test("an unbound goal from an older outbox keeps its command ID across readiness", async () => {
  const threadId = await initialGoal();
  const goal = await gw.runtime.runPromise(GoalStore.use((store) => store.latest(threadId)));
  const thread = await gw.runtime.runPromise(GatewayStore.use((store) => store.thread(threadId)));

  const saved = await gw.runtime.runPromise(
    GatewayStore.use((store) =>
      store.enqueueCommand({
        workerId: gw.workerId,
        threadId,
        ttlSeconds: 3600,
        command: {
          kind: {
            case: "setGoal",
            value: {
              threadId,
              goalId: goal!.id,
              thread: store.threadSpec(thread),
              directive: GoalDirective.RUN,
              objective: "Review the workspace",
            },
          },
        },
      }),
    ),
  );

  await coreDeliver(gw.core, gw.workerId, saved);
  expect(commands(threadId)).toHaveLength(0);
  const receipts = new Set<string | undefined>();
  gw.worker.handlers.set("setGoal", (_, reply, id) => {
    receipts.add(id);
    reply(true);
  });

  try {
    ready(threadId);
    const run = await eventually(async () => commands(threadId)[0], Boolean);
    expect(run?.thread?.providerThreadId).toBe("native-" + threadId);
    expect([...receipts]).toEqual([saved.commandId]);
  } finally {
    gw.worker.handlers.delete("setGoal");
  }
});
