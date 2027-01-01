import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Provider, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import { eventually, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

async function start(gw: ScriptedTestGateway) {
  const projectId = (await gw.api.createProject({ name: "Policy pause" })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" })).workspace!
    .id;

  const threadId = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
  const read = () => gw.api.getThread({ threadId });
  expect((await eventually(read, (res) => res.thread?.status === "idle")).thread?.status).toBe("idle");

  return threadId;
}

async function snapshot(gw: ScriptedTestGateway, threadId: string) {
  const [update] = await watchUntil(gw.api, threadId, (updates) => updates.length > 0);

  if (update?.change.case !== "snapshot") throw new Error("Expected thread snapshot");

  return update.change.value;
}

const reason =
  "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.";

test("policy pause holds queued work through restart and delivers child reports with a new owner message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-policy-"));
  const dbPath = join(dir, "gateway.sqlite");
  const key = randomBytes(32);
  let gateway: ScriptedTestGateway | undefined;

  try {
    const first = await openScriptedSqliteTestGateway(dbPath, key, {});
    gateway = first;
    first.worker.holdTurns = true;
    const threadId = await start(first);
    const original = (await first.api.sendMessage({ threadId, text: "Delegate a task" })).turn!;
    const read = () => snapshot(first, threadId);
    expect((await eventually(read, (s) => s.turns[0]?.status === "running")).turns[0]?.status).toBe("running");

    const result = await first.worker.callTool({
      threadId,
      turnId: original.id,
      tool: "spawn_thread",
      args: { title: "Child", prompt: "Check mobile", notify: true },
    });

    expect(result.isError, result.resultJson).toBe(false);
    const child: { thread_id: string; turn_id: string } = JSON.parse(result.resultJson);
    const childRead = () => snapshot(first, child.thread_id);
    expect((await eventually(childRead, (s) => s.turns[0]?.status === "running")).turns[0]?.status).toBe("running");
    const queued = { threadId, text: "Previous work", clientRequestId: Bun.randomUUIDv7() };
    const earlier = (await first.api.sendMessage(queued)).turn!;
    first.worker.emit(threadId, original.id, {
      case: "turnFinished",
      value: { outcome: TurnOutcome.FAILED, source: TurnEndSource.HARNESS, errorCode: "other", reason },
    });
    const paused = await eventually(read, (s) => s.thread?.policyPausedTurnId === original.id);
    expect(paused.thread?.policyPausedTurnId).toBe(original.id);
    expect(paused.turns[0]).toMatchObject({ status: "failed", errorClass: "policy_rejection", errorCode: "other" });
    first.worker.finish(child.thread_id, child.turn_id, "Updated the mobile picker");
    const reported = await eventually(read, (s) => s.turns.some((t) => t.sourceKind === "report"));
    expect(reported.turns.find((t) => t.sourceKind === "report")).toMatchObject({
      status: "queued",
      dispatched: false,
    });
    await first.close();
    gateway = undefined;
    const gw = await openScriptedSqliteTestGateway(dbPath, key, { worker: { resumeJournal: true } }, first);
    gateway = gw;
    gw.worker.holdTurns = true;
    await gw.api.sendMessage(queued);
    await gw.core.sweep();
    await gw.core.pump(threadId);
    const held = await snapshot(gw, threadId);
    expect(held.thread?.policyPausedTurnId).toBe(original.id);
    expect(held.turns.filter((t) => t.status === "queued" && !t.dispatched)).toHaveLength(2);
    const text = "Summarize what is done";

    const file = (await gw.api.uploadAttachment({ name: "notes.txt", data: new TextEncoder().encode("Mobile notes") }))
      .attachment!;

    const resumed = (
      await gw.api.sendMessage({ threadId, text, clientRequestId: Bun.randomUUIDv7(), attachmentIds: [file.id] })
    ).turn!;

    const state = () => snapshot(gw, threadId);
    const started = await eventually(state, (s) => s.turns.some((t) => t.id === resumed.id && t.status === "running"));
    expect(started.turns.find((t) => t.status === "running")?.id).toBe(resumed.id);
    expect(gw.worker.started.get(resumed.id)?.text).toContain("Updated the mobile picker");
    expect(gw.worker.started.get(resumed.id)?.text).toEndWith(text);
    expect(resumed.messageText).toBe(text);
    expect(gw.worker.started.get(resumed.id)?.attachments.map((entry) => entry.attachmentId)).toEqual([file.id]);
    expect(started.thread?.policyPausedTurnId).toBe("");
    gw.worker.holdTurns = false;
    gw.worker.finish(threadId, resumed.id);
    const done = await eventually(state, (s) => s.turns.some((t) => t.id === earlier.id && t.status === "completed"));
    expect(done.turns.find((t) => t.id === earlier.id)?.status).toBe("completed");
    expect(done.turns.some((t) => t.status === "queued")).toBe(false);
    expect(gw.worker.inputs.get(threadId)).toHaveLength(2);
  } finally {
    await gateway?.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

test("only explicit policy failures pause the queue when the harness rejects StartTurn", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const threadId = await start(gw);
    const read = () => snapshot(gw, threadId);

    for (const [message, pause] of [
      ["Invalid prompt: expected a message", false],
      [reason, true],
    ] as const) {
      gw.worker.handlers.set("startTurn", (_, reply) =>
        reply(false, { errorCode: "HARNESS_ERROR", errorMessage: message }),
      );
      const turn = (await gw.api.sendMessage({ threadId, text: "Check the docs" })).turn!;
      const end = await eventually(read, (s) => s.turns.some((t) => t.id === turn.id && t.status === "failed"));
      expect(end.turns.at(-1)?.error).toBe(message);
      expect(end.thread?.policyPausedTurnId).toBe(pause ? turn.id : "");
    }
  } finally {
    await gw.close();
  }
}, 15_000);
