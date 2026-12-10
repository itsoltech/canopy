import { expect, spyOn } from "bun:test";
import { InteractionKind, Provider } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { LINKED_BOT_PERMISSION } from "../../../apps/gateway/src/computers/capabilities.ts";
import type { BotModel } from "../../../apps/gateway/src/bots/types.ts";
import { eventually, failure, type TestGateway } from "./gateway.ts";

export async function checkLinkedPermissionDecision(
  a: TestGateway,
  b: TestGateway,
  templateId: string,
  projectId: string,
  workspaceId: string,
  previous: BotModel,
  setModel: (model: BotModel) => void,
) {
  const home = b.core.computers!.hello().nodeId;
  const { thread } = await b.api.createThread({ projectId, workspaceId, provider: Provider.CODEX });
  const threadId = thread!.id;
  const target = qualifyId(threadId, home);
  const configuration = (await a.api.getBot({ botId: templateId })).bot!.configuration!;

  const bot = (
    await a.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: { ...configuration, name: "Permission reviewer", approvalPolicy: "full_auto" },
    })
  ).bot!.id;

  let requestId = "";
  setModel(async ({ messages }) => {
    const input = messages.at(-1);

    if (input?.role === "user" && input.text === "Start the linked turn")
      return {
        text: "",
        calls: [{ id: "send", name: "send_message", arguments: { thread_id: target, text: "Check status." } }],
      };

    if (input?.role === "user" && input.text === "Answer the permission")
      return {
        text: "",
        calls: [
          {
            id: "answer",
            name: "answer_interaction",
            arguments: {
              thread_id: target,
              request_id: qualifyId(requestId, home),
              allow: false,
            },
          },
        ],
      };

    return { text: "Done", calls: [] };
  });
  const prompt = (text: string) => a.api.sendBotMessage({ botId: bot, text, clientRequestId: crypto.randomUUID() });

  const ask = async (turnId: string) => {
    requestId = crypto.randomUUID();
    b.worker.ask({
      threadId,
      turnId,
      requestId,
      kind: InteractionKind.PERMISSION,
      toolName: "shell",
      requestJson: "{}",
    });
    expect(
      await eventually(
        async () =>
          (await b.core.linkedAgents.snapshot(threadId)).interactions.some(
            (i) => i.requestId === requestId && i.status === "pending",
          ),
        Boolean,
      ),
    ).toBe(true);
  };

  const answered = () =>
    eventually(async () => b.worker.interactionAnswers.find((answer) => answer.requestId === requestId), Boolean);

  const timelineDecision = async () => {
    const { items } = await b.core.linkedAgents.snapshot(threadId);

    return items.find((entry) => entry.item?.itemId === `interaction-${requestId}`)?.item?.content;
  };

  const remoteAttempt = (actorId: string, extra = {}) =>
    a.core.linkedAgents.call(
      home,
      "decide_bot_permission",
      { id: actorId, kind: "bot", hops: 1, name: "Bot" },
      crypto.randomUUID(),
      { thread_id: threadId, request_id: requestId, allow: true, ...extra },
    );

  const approveProposal = async () => {
    await prompt("Answer the permission");

    const card = await eventually(
      async () =>
        (await a.core.bots.run((s) => s.conversation(a.userId, bot))).approvals.find(
          (c) => c.status === "pending" && c.prompt.includes("Answering in"),
        ),
      Boolean,
    );

    expect(card).toBeDefined();
    expect(b.worker.interactionAnswers.some((r) => r.requestId === requestId)).toBe(false);
    await a.api.answerBotApproval({ approvalId: card!.id, approve: true });
    expect(await answered()).toMatchObject({ allow: false });
  };

  b.worker.holdTurns = true;

  try {
    await prompt("Start the linked turn");

    const started = await eventually(
      async () => (await b.core.linkedAgents.snapshot(threadId)).turns.find((t) => b.worker.started.has(t.id)),
      Boolean,
    );

    expect(started).toBeDefined();
    await ask(started!.id);
    expect(await failure(remoteAttempt(crypto.randomUUID()))).toContain("Only the bot that started");
    expect(await failure(remoteAttempt(bot, { allow_for_session: true }))).toContain("Invalid one-time");
    expect(await failure(remoteAttempt(bot, { allow_for_session: "true" }))).toContain("Invalid one-time");
    await prompt("Answer the permission");
    expect(await answered()).toMatchObject({ allow: false });
    expect(await timelineDecision()).toMatchObject({
      case: "interactionPrompt",
      value: { outcome: "declined", answeredByBot: true, answeredByUserId: "" },
    });
    expect(
      await b.core.linkedAgents.query<{ bot: string }>(
        "SELECT response->>'answeredByBotId' AS bot FROM interaction_requests WHERE id=$1",
        [requestId],
      ),
    ).toEqual([{ bot: qualifyId(bot, a.core.computers!.hello().nodeId) }]);

    const previousRequest = requestId;
    await ask(started!.id);
    expect(await failure(remoteAttempt(bot, { request_id: previousRequest }))).toContain("Only the bot that started");

    const [human, automated] = await Promise.allSettled([
      b.api.answerInteraction({ requestId, allow: false }),
      remoteAttempt(bot),
    ]);

    expect([human.status, automated.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(await answered()).toMatchObject({ allow: automated.status === "fulfilled" });
    expect(await timelineDecision()).toMatchObject({
      case: "interactionPrompt",
      value: {
        answeredByBot: automated.status === "fulfilled",
        answeredByUserId: human.status === "fulfilled" ? b.userId : "",
      },
    });

    // A home without the feature still receives the explicitly approved UI answer.
    await ask(started!.id);
    const computers = a.core.computers!;
    const original = computers.capabilities.bind(computers);

    const older = spyOn(computers, "capabilities").mockImplementation((node) =>
      original(node).filter((feature) => node !== home || feature !== LINKED_BOT_PERMISSION),
    );

    try {
      await approveProposal();
    } finally {
      older.mockRestore();
    }

    b.worker.finish(threadId, started!.id, "Done");

    const { turn } = await b.api.sendMessage({
      threadId,
      text: "Owner follow-up",
      clientRequestId: crypto.randomUUID(),
    });

    expect(await eventually(async () => b.worker.started.has(turn!.id), Boolean)).toBe(true);
    await ask(turn!.id);
    expect(await failure(remoteAttempt(bot))).toContain("Only the bot that started");
    await approveProposal();
    b.worker.finish(threadId, turn!.id, "Done");
  } finally {
    b.worker.holdTurns = false;
    setModel(previous);
  }
}
