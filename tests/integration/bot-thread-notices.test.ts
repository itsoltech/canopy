import { describe, expect, test } from "bun:test";
import { bots as contracts, Provider } from "@canopy/contracts";
import { notificationEvent } from "@canopy/domain/thread-notification";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayCore } from "@canopy/gateway/core";
import { SqlClient } from "effect/sql";
import type { MessengerTransport } from "../../apps/gateway/src/messengers/provider.ts";
import { telegramMessengerFixture, telegramToken } from "./support/telegram-messenger.ts";
import { coreIngest } from "../../apps/gateway/src/core/core-workers.ts";
import { failAfterCommentary } from "./support/agent-report.ts";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

describe.skipIf(!dockerAvailable)("local bot thread notices", () => {
  const transport: MessengerTransport = {};
  const { suite, add, read, send } = botsSuite({ messengerTransport: transport });

  const query = <T extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<T>(text, values)));

  async function expectStatus(turnId: string, status: string) {
    const rows = await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turnId]),
      (rows) => rows[0]?.status === status,
    );

    expect(rows).toEqual([{ status }]);
  }

  async function createThread(title: string) {
    const { thread } = await suite.gw.api.createThread({
      projectId: suite.projectId,
      workspaceId: suite.workspaceId,
      provider: Provider.CODEX,
      title,
      initialMessage: "Initial work",
    });

    const [initial] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1", [thread!.id]);
    await expectStatus(initial!.id, "completed");

    return thread!;
  }

  test("the result of a private delegation can resume the owner's task and read the current skill", async () => {
    const bot = await add("Review coordinator", { approvalPolicy: "full_auto" });
    const ownerTask = "Check the patch and request independent review if it is ready.";
    const threadTitle = "Patch readiness";

    const skill = {
      name: "request-review",
      description: "Procedure for independent review",
      instructions: "Give the reviewer the exact commit.",
    };

    const revisedSkill = { ...skill, instructions: "Include the commit and the review scope." };
    const result = "The patch is ready.";
    const worker = suite.currentWorker;
    const { bots } = suite.current;
    const abort = new AbortController();

    const changes = suite.gw.api
      .watchBotConversation({ botId: bot.id }, { signal: abort.signal, timeoutMs: 15_000 })
      [Symbol.asyncIterator]();

    async function waitForActivity(activity: contracts.BotChatActivity) {
      for (;;) {
        const update = await changes.next();

        if (update.done) throw new Error("The conversation stream ended");

        if (update.value.chatActivity === activity) return;
      }
    }

    let followUpContext: { messages: string[]; tools: string[] } | undefined;

    suite.model = async (input) => {
      const prompt = lastInput(input);
      const receipt = input.messages.findLast((m) => m.role === "tool");

      if (receipt) return reply(receipt.text);

      if (prompt === "Save the review procedure") return tool("save_skill", skill);

      if (prompt === "Revise the review procedure")
        return tool("save_skill", { ...revisedSkill, expected_revision: 1 });

      if (prompt === ownerTask)
        return tool("start_thread", {
          title: threadTitle,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: "Check the patch.",
        });

      if (prompt.includes(result)) {
        followUpContext = { messages: input.messages.map((m) => m.text), tools: input.tools.map((t) => t.name) };

        return tool("read_skill", { name: skill.name });
      }

      return reply("Acknowledged");
    };

    const waitForAnswer = async (text: string, after = 0) => {
      const chat = await eventually(
        () => read(bot.id),
        (chat) => chat.messages.slice(after).some((m) => m.senderId === bot.id && m.text.includes(text)),
      );

      expect(chat.messages.slice(after)).toContainEqual(
        expect.objectContaining({ senderId: bot.id, text: expect.stringContaining(text) }),
      );

      return chat.messages.length;
    };

    try {
      await send(bot.id, "Save the review procedure");
      await waitForAnswer(skill.instructions);
      worker.holdTurns = true;
      await send(bot.id, ownerTask);

      const thread = await eventually(
        async () => (await suite.current.listThreads(suite.projectId)).find((t) => t.title === threadTitle),
        Boolean,
      );

      if (!thread) throw new Error("The bot did not delegate the work");
      const [turn] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1", [thread.id]);
      await expectStatus(turn!.id, "running");

      await send(bot.id, "Revise the review procedure");
      const previous = await waitForAnswer(revisedSkill.instructions);
      await waitForActivity(contracts.BotChatActivity.WAITING_FOR_THREAD_RESULT);
      // The target's own terminal event must clear the status even before the bot can deliver its callback.
      await bots.stop();

      try {
        worker.finish(thread.id, turn!.id, result);
        await waitForActivity(contracts.BotChatActivity.IDLE);
      } finally {
        bots.start();
      }

      await waitForAnswer(revisedSkill.instructions, previous);
      const done = (await suite.gw.api.getThread({ threadId: thread.id })).thread!;
      expect(done.unseenResult).toBe("completed");
      expect(done.noticeResultSeq).toBe(0n);
      expect(notificationEvent(thread, done)).toBeUndefined();
      expect(followUpContext?.messages).toContain(ownerTask);
      expect(followUpContext?.tools).toEqual(expect.arrayContaining(["list_skills", "read_skill"]));
      expect(followUpContext?.tools).toContain("save_skill");
      expect(followUpContext?.tools).toContain("memory_save");
    } finally {
      abort.abort();
      await changes.return?.();
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 20_000);

  test("a private delegated completion can report its fix to the Telegram message after approval", async () => {
    const telegram = telegramMessengerFixture();
    Object.assign(transport, telegram.transport);
    const bot = await add("Issue coordinator", { approvalPolicy: "full_auto" });
    const worker = suite.currentWorker;
    const ownerTask = "Fix Alfredo's issue, reply in the group and report back here.";
    const title = "Fix the export error";
    const channel = "-100200";
    const result = "Export is fixed in the release build.";
    const notice = "I replied to Alfredo on Telegram.";

    try {
      const account = (
        await suite.gw.api.saveMessengerAccount({
          provider: "telegram",
          name: "Team Telegram",
          botToken: telegramToken,
        })
      ).account!;

      await suite.gw.api.saveBotMessengerRoute({
        route: {
          accountId: account.id,
          botId: bot.id,
          channelIds: [channel],
          userIds: ["42"],
          delivery: "notify",
        },
      });

      suite.model = async (input) => {
        if (input.messages.findLast((message) => message.role === "tool")?.text.includes("Posted to Telegram"))
          return reply(notice);

        if (input.messages.at(-1)?.role === "tool") return reply("The fix is delegated.");

        if (lastInput(input) === ownerTask)
          return tool("start_thread", {
            title,
            project_id: suite.projectId,
            workspace_id: suite.workspaceId,
            provider: "codex",
            provider_instance: "bots-test",
            prompt: "Fix export.",
          });

        if (lastInput(input).includes(result))
          return tool("post_telegram_message", { account_id: account.id, channel, reply_to: "111", message: result });

        return reply("Acknowledged");
      };

      worker.holdTurns = true;
      await send(bot.id, ownerTask);

      const thread = await eventually(
        async () => (await suite.current.listThreads(suite.projectId)).find((t) => t.title === title),
        Boolean,
      );

      if (!thread) throw new Error("Missing delegated thread");
      const [turn] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1", [thread.id]);
      await expectStatus(turn!.id, "running");
      worker.finish(thread.id, turn!.id, result);

      const card = await eventually(
        async () => (await read(bot.id)).approvals.find((a) => a.status === "pending"),
        Boolean,
      );

      if (!card) throw new Error("Missing Telegram approval on the completion turn");
      expect(card.ruleOptions[0]).toMatchObject({ kind: "telegram_post", targetId: account.id, toolName: channel });
      expect(telegram.sent).toHaveLength(0);
      await suite.gw.api.answerBotApproval({ approvalId: card.id, approve: true });

      const answer = await eventually(
        async () => (await read(bot.id)).messages.find((m) => m.text === notice),
        Boolean,
      );

      expect(answer).toMatchObject({ recipientId: "user", senderId: bot.id });
      expect(telegram.sent).toEqual([
        expect.objectContaining({ chat_id: channel, text: result, reply_parameters: { message_id: 111 } }),
      ]);
    } finally {
      worker.holdTurns = false;
      await suite.current.bots.remove(bot.id);
      await telegram.close();
    }
  }, 20000);

  test("a delegated result from a bot relay cannot read the owner's private procedure", async () => {
    const coordinator = await add("Coordinator", { approvalPolicy: "full_auto" });
    const peer = await add("Peer", { approvalPolicy: "full_auto" });
    const privateTask = "Keep the private review details in this chat.";

    const skill = {
      name: "private-review",
      description: "How the owner reviews changes",
      instructions: "Use the private checklist labeled Cedar.",
    };

    const result = "The peer's check finished.";
    const threadTitle = "Peer's check";
    const worker = suite.currentWorker;
    const { bots } = suite.current;

    suite.model = async (input) => {
      const prompt = lastInput(input);
      const receipt = input.messages.findLast((m) => m.role === "tool");

      if (receipt) return reply(receipt.text);

      if (prompt === privateTask) return tool("save_skill", skill);

      if (prompt === "Ask the coordinator")
        return tool("send_bot_message", { bot_id: coordinator.id, text: "Check the patch." });

      if (input.turn?.reply_to_bot_id === peer.id)
        return tool("start_thread", {
          title: threadTitle,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: "Check the patch.",
        });

      if (prompt.includes(result)) {
        expect(input.tools.map((t) => t.name)).not.toContain("read_skill");
        expect(input.tools.map((t) => t.name)).not.toContain("post_telegram_message");
        expect(input.messages.map((m) => m.text)).not.toContain(privateTask);

        return tool("read_skill", { name: skill.name });
      }

      return reply("Acknowledged");
    };

    const answerContaining = async (text: string) => {
      const chat = await eventually(
        () => read(coordinator.id),
        (chat) => chat.messages.some((m) => m.senderId === coordinator.id && m.text.includes(text)),
      );

      expect(chat.messages).toContainEqual(
        expect.objectContaining({ senderId: coordinator.id, text: expect.stringContaining(text) }),
      );
    };

    try {
      await send(coordinator.id, privateTask);
      await answerContaining(skill.instructions);
      worker.holdTurns = true;
      await send(peer.id, "Ask the coordinator");

      const thread = await eventually(
        async () => (await suite.current.listThreads(suite.projectId)).find((t) => t.title === threadTitle),
        Boolean,
      );

      if (!thread) throw new Error("The coordinator did not delegate the work");
      const [turn] = await query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1", [thread.id]);
      await expectStatus(turn!.id, "running");
      worker.finish(thread.id, turn!.id, result);
      await answerContaining("This tool is unavailable.");
    } finally {
      worker.holdTurns = false;
      await bots.remove(coordinator.id);
      await bots.remove(peer.id);
    }
  }, 20_000);

  test("one completion report for multiple steers, with separate reports for distinct turns", async () => {
    const bot = await add("Coordinator");
    const { bots, link } = suite.current;
    const { userId, runtime, workerId } = suite.gw;
    const worker = suite.currentWorker;
    const thread = await createThread("Check the report");
    const result = "The check passed.";
    const deliver = (core = suite.current) => core.bots.run((s) => s.deliver(userId));

    const reports = () =>
      query<{ input: string }>("SELECT input FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'", [
        bot.id,
      ]);

    await bots.stop();
    worker.holdTurns = true;

    try {
      await bots.run((s) => s.enqueue(userId, bot.id, "Check the report", Bun.randomUUIDv7()));
      const source = (await bots.run((s) => s.claim(userId)))!;
      expect(source.bot_id).toBe(bot.id);

      const send = async (text: string, delivery: "queue" | "steer") => {
        const args = { thread_id: thread.id, text, delivery };

        const call = await bots.run((s) =>
          s.planCall(
            source,
            Bun.randomUUIDv7(),
            { name: "send_message", description: "", source: "platform", parameters: {} },
            args,
          ),
        );

        return suite.current.sendBotThreadMessage(source, call, thread.id, text, delivery);
      };

      const first = await send("Start checking", "queue");
      await expectStatus(first.turn_id, "running");

      for (const text of ["Check the title", "Check the references", "Check the summary"]) {
        const steer = await send(text, "steer");
        expect(steer).toMatchObject({ delivery: "steer", turn_id: first.turn_id });
      }

      const steers = () =>
        query<{ status: string }>("SELECT status FROM turn_steers WHERE turn_id=$1 ORDER BY id", [first.turn_id]);

      expect(
        await eventually(steers, (rows) => rows.filter((row) => row.status === "delivered").length === 3),
      ).toHaveLength(3);

      const second = await send("Check the report again", "queue");
      expect(second.turn_id).not.toBe(first.turn_id);
      await bots.run((s) => s.finish(source, "completed", ""));

      const completion = worker.finish(thread.id, first.turn_id, result);
      await expectStatus(first.turn_id, "completed");
      const restarted = new GatewayCore({ runtime, userId, instanceId: Bun.randomUUIDv7() });
      await Promise.all([deliver(), deliver(restarted)]);
      expect(await reports()).toEqual([{ input: expect.stringContaining(result) }]);

      // Replay the same journal event after its first delivery, as on reconnect.
      expect(await coreIngest(suite.current, link.connections.get(workerId)!, [completion])).toBeUndefined();
      await deliver(restarted);
      expect(await reports()).toHaveLength(1);

      await expectStatus(second.turn_id, "running");
      worker.finish(thread.id, second.turn_id, result);
      await expectStatus(second.turn_id, "completed");
      await deliver(restarted);

      const queued = await reports();
      expect(queued).toHaveLength(2);
      expect(queued[0]?.input).toBe(queued[1]?.input);

      const handled: string[] = [];
      suite.model = async (input) => {
        handled.push(lastInput(input));

        return reply("Report received.");
      };

      bots.start();
      await eventually(
        () => read(bot.id),
        ({ working }) => !working,
      );
      expect(handled).toEqual(queued.map(({ input }) => input));
    } finally {
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 15_000);

  for (const kind of ["completion", "question", "failure"] as const) {
    test(`a long title in a ${kind} notice leaves other completion notices deliverable`, async () => {
      const bot = await add(`Watch ${kind}`);
      const { bots } = suite.current;
      const { userId } = suite.gw;
      const worker = suite.currentWorker;
      await bots.stop();

      // The cutoff falls between the emoji's UTF-16 surrogates.
      const prefix = "x".repeat(198);
      const title = prefix + "😀" + "x".repeat(kind === "question" ? 99_700 : 21_000);
      const long = await createThread(title);
      const normal = await createThread("Normal thread");
      expect(long.title).toBe(title);
      worker.holdTurns = true;

      try {
        await bots.run((s) => s.enqueue(userId, bot.id, "Send follow-ups", crypto.randomUUID()));
        const source = (await bots.run((s) => s.claim(userId)))!;

        expect(source.bot_id).toBe(bot.id);

        const send = async (threadId: string) => {
          const args = { thread_id: threadId, text: "Follow up", delivery: "queue" };

          const call = await bots.run((s) =>
            s.planCall(
              source,
              threadId,
              { name: "send_message", description: "", source: "platform", parameters: {} },
              args,
            ),
          );

          const sent = await suite.current.sendBotThreadMessage(source, call, threadId, args.text, args.delivery);
          await expectStatus(sent.turn_id, "running");

          return { callId: call.id, turnId: sent.turn_id };
        };

        const first = await send(long.id);
        const second = await send(normal.id);
        await bots.run((s) => s.finish(source, "completed", ""));

        const requestId = Bun.randomUUIDv7();

        if (kind === "question") {
          const result = await worker.callTool({
            threadId: long.id,
            turnId: first.turnId,
            tool: "ask_user",
            callId: requestId,
            args: {
              wait: false,
              questions: [{ id: "detail", header: "Detail", question: "Which branch should I use?", kind: "text" }],
            },
          });

          expect(result.isError).toBe(false);
        } else if (kind === "failure") {
          failAfterCommentary(
            worker,
            long.id,
            first.turnId,
            "Stream disconnected",
            "Partial result " + "y".repeat(85_000),
          );
          await expectStatus(first.turnId, "failed");
        } else {
          worker.finish(long.id, first.turnId, "Long result " + "y".repeat(85_000));
          await expectStatus(first.turnId, "completed");
        }

        worker.finish(normal.id, second.turnId, "Normal result");
        await expectStatus(second.turnId, "completed");
        await bots.run((s) => s.deliver(userId));
        await bots.run((s) => s.deliver(userId));

        const firstRequest =
          kind === "question" ? `thread-question:${first.callId}:${requestId}` : `thread:${first.callId}`;

        const firstResult = await query<{ input: string }>("SELECT input FROM bot_turns WHERE client_request_id=$1", [
          firstRequest,
        ]);

        const secondResult = await query<{ input: string }>("SELECT input FROM bot_turns WHERE client_request_id=$1", [
          `thread:${second.callId}`,
        ]);

        expect(firstResult).toEqual([{ input: expect.stringContaining(`${prefix}…`) }]);

        if (kind === "completion") {
          const report = firstResult[0]?.input.split("\n", 2)[1];

          expect(report?.startsWith("Long result ")).toBe(true);
          expect(report?.length).toBe(80_000);
        } else if (kind === "failure") {
          const report = firstResult[0]!.input.split("\n").slice(1).join("\n");
          expect(report).toStartWith("Turn failed: Stream disconnected\n\nPartial result ");
          expect(report).toHaveLength(80_000);
        } else expect(firstResult[0]?.input).toContain(requestId);
        expect(secondResult).toEqual([{ input: expect.stringContaining("Normal result") }]);
        const events = (await read(bot.id)).messages.filter((m) => m.kind === "event");

        const notice =
          kind === "failure"
            ? `Turn failed: Stream disconnected (“${prefix}…”)`
            : `“${prefix}…” ${kind === "completion" ? "finished" : "needs input"}`;

        expect(events.map((m) => m.text).toSorted()).toEqual([notice, "“Normal thread” finished"].toSorted());
        expect(events.find((m) => m.text === notice)?.threadReplyExcerpt).toBe(
          kind === "question"
            ? ""
            : `${kind === "completion" ? "Long result" : "Partial result"} ${"y".repeat(
                kind === "completion" ? 227 : 224,
              )}…`,
        );
        const normalReport = events.find((m) => m.text === "“Normal thread” finished")!;
        expect(normalReport.threadReplyExcerpt).toBe("Normal result");

        if (kind === "completion") {
          const later = await suite.gw.api.sendMessage({
            threadId: normal.id,
            text: "Independent work",
            clientRequestId: crypto.randomUUID(),
          });

          await expectStatus(later.turn!.id, "running");
          worker.finish(normal.id, later.turn!.id, "Unrelated newer answer");
          await expectStatus(later.turn!.id, "completed");
          const messages = (await read(bot.id)).messages;
          expect(messages.find((m) => m.id === normalReport.id)?.threadReplyExcerpt).toBe("Normal result");
        }

        if (kind === "question") {
          worker.finish(long.id, first.turnId, "Result after asking");
          await expectStatus(first.turnId, "completed");
        }
      } finally {
        worker.holdTurns = false;
        await bots.remove(bot.id);
      }
    }, 15_000);
  }
});
