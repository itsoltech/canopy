import { expect, spyOn } from "bun:test";
import { bots, InteractionKind, PermissionMode } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { linkedBotThreadApprovals } from "../../../apps/gateway/src/computers/bot-thread-approvals.ts";
import { eventually, failure, type TestGateway } from "./gateway.ts";

/** A stalled linked home must not delay an ordinary, local owner decision. */
export async function answerWithoutWaitingForPeer(a: TestGateway, card: bots.BotApproval) {
  const release = Promise.withResolvers<void>();
  const originalSnapshot = a.core.linkedAgents.snapshot.bind(a.core.linkedAgents);
  const originalUi = a.core.linkedAgents.ui.bind(a.core.linkedAgents);

  const snapshot = spyOn(a.core.linkedAgents, "snapshot").mockImplementation(async (...args) => {
    await release.promise;

    return originalSnapshot(...args);
  });

  const ui = spyOn(a.core.linkedAgents, "ui").mockImplementation(async (...args) => {
    await release.promise;

    return originalUi(...args);
  });

  try {
    const response = await a.api.answerBotApproval(
      { approvalId: card.id, approve: true, ruleOptionId: card.ruleOptions[0]!.id },
      { timeoutMs: 5_000 },
    );

    expect(response.approval?.status).toBe("approved");
  } finally {
    snapshot.mockRestore();
    ui.mockRestore();
    release.resolve();
  }
}

async function checkLinkedDesktopCard(a: TestGateway, b: TestGateway, node: string, threadId: string, turnId: string) {
  const requestId = crypto.randomUUID();
  const approvalId = qualifyId(requestId, node);

  b.worker.ask({
    requestId,
    threadId,
    turnId,
    kind: InteractionKind.PERMISSION,
    toolName: "agent-desktop · desktop_background",
    requestJson: JSON.stringify({
      input: { app: "Editor", action: "snapshot", locked: false, window_id: "w-131" },
      description: "The agent wants to read the contents of a window in “Editor”.",
    }),
  });

  const cards = await eventually(
    async () => (await a.api.listThreadApprovals({ threadId: qualifyId(threadId, node) })).approvals,
    (r) => r.some((card) => card.id === approvalId),
  );

  expect(cards.find((card) => card.id === approvalId)?.prompt).toContain("read the contents of a window in “Editor”");
  await b.core.linkedAgents.tick();

  const notices = await a.core.linkedAgents.query("SELECT id FROM bot_turns WHERE client_request_id LIKE $1", [
    `question:%:${requestId}`,
  ]);

  expect(notices).toHaveLength(0);

  const answer = () => a.api.answerBotApproval({ approvalId, approve: true });
  await b.core.linkedAgents.query("UPDATE threads SET remote_parent_detached=true WHERE id=$1", [threadId]);

  try {
    expect(await failure(answer())).toContain("no longer available in bot chat");
  } finally {
    await b.core.linkedAgents.query("UPDATE threads SET remote_parent_detached=false WHERE id=$1", [threadId]);
  }

  expect((await answer()).approval?.status).toBe("approved");

  const delivered = await eventually(
    async () => b.worker.interactionAnswers.filter((r) => r.requestId === requestId),
    (rows) => rows.length > 0,
  );

  expect(delivered).toMatchObject([{ requestId, allow: true }]);
}

export async function checkLinkedBotApproval(
  a: TestGateway,
  b: TestGateway,
  botId: string,
  project: string,
  bNode: string,
) {
  b.worker.holdTurns = true;

  try {
    const before = b.worker.created.length;
    await a.api.sendBotMessage({ botId, text: "spawn on B", clientRequestId: crypto.randomUUID() });
    await eventually(
      async () => b.worker.created.length,
      (n) => n > before,
    );
    expect(b.worker.created.length).toBe(before + 1);
    const state = await a.core.bots.run((s) => s.conversation(a.userId, botId));
    expect(state.approvals.some((c) => c.allowedByRule)).toBe(true);
    const child = b.worker.created.at(-1)!.threadId;
    expect((await b.api.getThread({ threadId: child })).thread?.permissionMode).toBe(PermissionMode.ASK);

    const turns = await b.core.linkedAgents.query<{ id: string; linked_call_id: string }>(
      "SELECT id,linked_call_id FROM turns WHERE thread_id=$1",
      [child],
    );

    // Earlier homes forwarded every parent-routed permission in this thread through the spawn call.
    const legacy = await b.core.linkedAgents.call(
      a.core.computers!.hello().nodeId,
      "question",
      { kind: "bot", id: botId, hops: 2, name: "" },
      turns[0]!.linked_call_id,
      { kind: "permission", event: crypto.randomUUID(), text: "Owner follow-up approval" },
    );

    expect(legacy).toEqual({ delivered: false });

    await checkLinkedDesktopCard(a, b, bNode, child, turns[0]!.id);
    const requestId = crypto.randomUUID();
    b.worker.ask({
      requestId,
      threadId: child,
      turnId: turns[0]!.id,
      kind: InteractionKind.PERMISSION,
      toolName: "shell",
      requestJson: '{"command":"pwd"}',
    });

    const cards = await eventually(
      () => linkedBotThreadApprovals(a.core.linkedAgents, botId),
      (c) => c.some((r) => r.requestId === qualifyId(requestId, bNode)),
    );

    expect(cards.find((c) => c.requestId === qualifyId(requestId, bNode))).toMatchObject({
      id: qualifyId(requestId, bNode),
      threadTurnStartedByBot: true,
    });

    const wakeups = () =>
      a.core.linkedAgents.query<{ input: string }>(
        "SELECT input FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE $2",
        [botId, `question:%:${requestId}`],
      );

    expect(await eventually(wakeups, (rows) => rows.length === 1)).toEqual([
      { input: expect.stringContaining(qualifyId(requestId, bNode)) },
    ]);
    await b.core.linkedAgents.tick();
    expect(await wakeups()).toHaveLength(1);
    const request = { threadId: child };
    expect((await b.api.listThreadApprovals(request)).approvals.map((c) => c.id)).toEqual([requestId]);

    const foreign = await b.core.bots.run((s) =>
      s.pendingThreadApprovals(a.userId, {
        $typeName: "canopy.ui.v1.ListThreadApprovalsRequest",
        ...request,
        otherThreadIds: [],
      }),
    );

    expect(foreign).toHaveLength(0);
    await a.api.archiveBot({ botId });

    // Let the one-second UI cache expire without adding another sleep to the test.
    const hidden = await eventually(
      () => linkedBotThreadApprovals(a.core.linkedAgents, botId),
      (c) => c.length === 0,
    );

    expect(hidden).toHaveLength(0);
    await a.api.unarchiveBot({ botId });

    const outcomes = await Promise.allSettled([
      a.api.answerBotApproval({ approvalId: qualifyId(requestId, bNode), approve: true }),
      b.api.answerInteraction({ requestId, allow: false }),
    ]);

    expect(outcomes.some((o) => o.status === "fulfilled")).toBe(true);
    await eventually(
      async () => b.worker.interactionAnswers.filter((r) => r.requestId === requestId).length,
      (n) => n === 1,
    );
    expect(b.worker.interactionAnswers.filter((r) => r.requestId === requestId)).toHaveLength(1);
    expect((await b.api.listThreadApprovals(request)).approvals).toHaveLength(0);
    b.worker.finish(child, turns[0]!.id, "Finished");

    const finished = await eventually(
      () => b.core.linkedAgents.query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turns[0]!.id]),
      (rows) => rows[0]?.status === "completed",
    );

    expect(finished[0]?.status).toBe("completed");
    // Even a stale pending row from a finished turn must not be fetched by the chat.
    await b.core.linkedAgents.query("UPDATE interaction_requests SET status='pending', answered_at=NULL WHERE id=$1", [
      requestId,
    ]);
    expect((await b.api.listThreadApprovals(request)).approvals).toHaveLength(0);
    await b.core.linkedAgents.query(
      "UPDATE interaction_requests SET status='expired', answered_at=strftime('%Y-%m-%dT%H:%M:%f000Z','now') WHERE id=$1",
      [requestId],
    );
  } finally {
    b.worker.holdTurns = false;
  }
}
