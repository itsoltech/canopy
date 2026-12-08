import { describe, expect, test } from "bun:test";
import { Provider, ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases } from "./support/harness-bots.ts";

describe.each(botTestDatabases)("private thread subscription on %s", (database) => {
  const { suite, add, read, send } = botsSuite({ database });

  const query = <A extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<A>(text, values)));

  async function running(thread: string) {
    const [turn] = await eventually(
      () => query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1 AND status='running'", [thread]),
      (rows) => rows.length === 1,
    );

    if (!turn) throw new Error("The owner turn did not start");

    return turn.id;
  }

  test("follows owner turns once and stops on unsubscribe without archiving the thread", async () => {
    const bot = await add("Invoice watcher", { approvalPolicy: "full_auto" });
    const worker = suite.currentWorker;
    const api = suite.gw.api;
    const firstInput = "Check invoice 218.";
    const firstResult = "Invoice 218 has all required lines.";
    const firstNotice = "Invoice 218 is complete.";
    const ownerSteer = "Also check the invoice tax.";
    const secondResult = "Invoice 219 has the correct tax.";
    const secondNotice = "Invoice 219 is complete.";
    const laterInput = "Check invoice 220.";
    const laterResult = "Invoice 220 matches the register.";
    const laterNotice = "Invoice 220 is complete.";
    const received: string[] = [];

    worker.holdTurns = true;

    try {
      const { thread } = await api.createThread({
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        title: "Invoices to check",
        provider: Provider.CODEX,
        initialMessage: firstInput,
      });

      if (!thread) throw new Error("The owner thread was not created");

      const firstTurn = await running(thread.id);
      suite.model = async (input) => {
        const prompt = lastInput(input);
        const continued = input.messages.at(-1)?.role === "tool";

        if (prompt.includes(firstResult)) {
          if (continued) return reply("Reported.");
          received.push(prompt);

          return tool("message_user", { text: firstNotice });
        }

        if (prompt.includes(secondResult)) {
          received.push(prompt);

          return reply(secondNotice);
        }

        if (prompt.includes(laterResult)) {
          if (continued) return reply("Reported.");
          received.push(prompt);

          return tool("message_user", { text: laterNotice });
        }

        if (prompt === "Follow this thread.")
          return continued ? reply("Following.") : tool("subscribe_thread", { thread_id: thread.id });

        if (prompt === "Stop following this thread.")
          return continued ? reply("Unfollowed.") : tool("unsubscribe_thread", { thread_id: thread.id });

        if (prompt === "Remind the thread to check the totals.")
          return continued
            ? reply("Sent the reminder.")
            : tool("send_message", { thread_id: thread.id, delivery: "steer", text: "Check the totals too." });

        return reply("Acknowledged.");
      };

      await send(bot.id, "Follow this thread.");

      const subscribed = await eventually(
        () => read(bot.id),
        (chat) => chat.triggers.length === 1 && !chat.working,
      );

      expect(subscribed.triggers).toHaveLength(1);
      expect(subscribed.triggers[0]?.enabled).toBe(true);
      expect(await query("SELECT id FROM turns WHERE thread_id=$1 AND bot_call_id IS NOT NULL", [thread.id])).toEqual(
        [],
      );

      worker.finish(thread.id, firstTurn, firstResult);

      const firstChat = await eventually(
        () => read(bot.id),
        (chat) => chat.messages.some((message) => message.text === firstNotice),
      );

      expect(firstChat.messages.filter((message) => message.text === firstNotice)).toHaveLength(1);
      expect(received[0]).toContain(firstInput);

      await api.sendMessage({ threadId: thread.id, text: "Check invoice 219." });
      const secondTurn = await running(thread.id);
      await api.sendMessage({ threadId: thread.id, text: ownerSteer, delivery: ui.MessageDelivery.STEER });
      await send(bot.id, "Remind the thread to check the totals.");

      const steers = await eventually(
        () => query("SELECT id FROM turn_steers WHERE turn_id=$1 AND status='delivered'", [secondTurn]),
        (rows) => rows.length === 2,
      );

      expect(steers).toHaveLength(2);
      worker.finish(thread.id, secondTurn, secondResult);

      const secondChat = await eventually(
        () => read(bot.id),
        (chat) => chat.messages.some((message) => message.text === secondNotice),
      );

      expect(secondChat.messages.filter((message) => message.text === secondNotice)).toHaveLength(1);
      await api.sendMessage({ threadId: thread.id, text: laterInput });
      worker.finish(thread.id, await running(thread.id), laterResult);

      const laterChat = await eventually(
        () => read(bot.id),
        (chat) => chat.messages.some((message) => message.text === laterNotice),
      );

      expect(laterChat.messages.filter((message) => message.text === laterNotice)).toHaveLength(1);

      await send(bot.id, "Stop following this thread.");

      const unsubscribed = await eventually(
        () => read(bot.id),
        (chat) => chat.triggers.length === 0 && chat.messages.some((message) => message.text === "Unfollowed."),
      );

      expect(unsubscribed.triggers).toHaveLength(0);

      await api.sendMessage({ threadId: thread.id, text: "Check invoice 221." });
      const finalTurn = await running(thread.id);
      worker.finish(thread.id, finalTurn, "Invoice 221 matches too.");

      const completed = await eventually(
        () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [finalTurn]),
        (rows) => rows[0]?.status === "completed",
      );

      expect(completed).toEqual([{ status: "completed" }]);
      await suite.current.bots.run((store) => store.deliverRoutines(suite.gw.userId, new Date()));

      const runInputs = await query<{ input: string }>(
        "SELECT input FROM bot_turns WHERE bot_id=$1 AND (client_request_id LIKE 'trigger:%' OR client_request_id LIKE 'thread:%') ORDER BY created_at",
        [bot.id],
      );

      expect(runInputs).toEqual([
        { input: expect.stringContaining(firstResult) },
        { input: expect.stringContaining(secondResult) },
        { input: expect.stringContaining(laterResult) },
      ]);
      expect(received[1]).toContain(ownerSteer);
      expect(received[1]).toContain("Check invoice 219.");
      expect(received[2]).toContain(laterInput);
    } finally {
      worker.holdTurns = false;
      await suite.current.bots.remove(bot.id);
    }
  }, 20_000);

  test("revoking project access removes a subscription, drops its queued event and tells the bot", async () => {
    const bot = await add("Project watcher", { approvalPolicy: "full_auto" });
    const worker = suite.currentWorker;
    const { bots } = suite.current;
    const api = suite.gw.api;
    const result = "The project contains a new confidential decision.";
    const awareness = "I no longer follow the thread.";

    worker.holdTurns = true;

    try {
      const { thread } = await api.createThread({
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        title: "Project review",
        provider: Provider.CODEX,
        initialMessage: "Review the pending decision.",
      });

      if (!thread) throw new Error("The owner thread was not created");
      const turnId = await running(thread.id);
      suite.model = async (input) => {
        const prompt = lastInput(input);

        if (prompt.includes("Your project access changed.") && prompt.includes(thread.id)) return reply(awareness);

        if (prompt === "Follow the project review." && input.messages.at(-1)?.role !== "tool")
          return tool("subscribe_thread", { thread_id: thread.id });

        return reply("Acknowledged.");
      };

      await send(bot.id, "Follow the project review.");

      const subscribed = await eventually(
        () => read(bot.id),
        (chat) => chat.triggers.length === 1 && !chat.working,
      );

      expect(subscribed.triggers).toHaveLength(1);

      await bots.stop();
      worker.finish(thread.id, turnId, result);

      const pending = await eventually(
        () => query("SELECT id FROM bot_trigger_events WHERE occurrence=$1", [turnId]),
        (rows) => rows.length === 1,
      );

      expect(pending).toHaveLength(1);

      await api.updateBot({
        botId: bot.id,
        configuration: bot.configuration!,
        projectScope: { allProjects: false, projectIds: [] },
      });
      expect((await read(bot.id)).triggers).toHaveLength(0);

      await api.updateBot({
        botId: bot.id,
        configuration: bot.configuration!,
        projectScope: { allProjects: true },
      });
      await bots.run((store) => store.deliverRoutines(suite.gw.userId, new Date()));
      expect((await read(bot.id)).triggers).toHaveLength(0);
      expect(
        await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'trigger:%'", [bot.id]),
      ).toEqual([]);

      bots.start();

      const chat = await eventually(
        () => read(bot.id),
        (conversation) =>
          conversation.messages.some((message) => message.senderId === bot.id && message.text === awareness),
      );

      expect(chat.messages.filter((message) => message.text === awareness)).toHaveLength(1);
    } finally {
      worker.holdTurns = false;
      bots.start();
      await bots.remove(bot.id);
    }
  }, 20_000);
});
