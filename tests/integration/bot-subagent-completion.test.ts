import { describe, expect, test } from "bun:test";
import { Provider, ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases } from "./support/harness-bots.ts";

describe.each(botTestDatabases)("bot reports after side-thread input on %s", (database) => {
  const { suite, add, read, send } = botsSuite({ database });

  const query = <T extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<T>(text, values)));

  async function turnStatus(turnId: string, status: string) {
    const rows = await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turnId]),
      (rows) => rows[0]?.status === status,
    );

    expect(rows).toEqual([{ status }]);
  }

  async function running(threadId: string) {
    const [turn] = await eventually(
      () => query<{ id: string }>("SELECT id FROM turns WHERE thread_id=$1 AND status='running'", [threadId]),
      (rows) => rows.length === 1,
    );

    if (!turn) throw new Error("The worker did not start the turn");

    return turn.id;
  }

  async function waitForSteers(turnId: string, count: number) {
    const rows = await eventually(
      () => query("SELECT id FROM turn_steers WHERE turn_id=$1 AND status='delivered'", [turnId]),
      (rows) => rows.length === count,
    );

    expect(rows).toHaveLength(count);
  }

  async function startWatchedThread(botId: string, title: string, request: string) {
    await send(botId, request);

    const thread = await eventually(
      async () => (await suite.current.listThreads(suite.projectId)).find((candidate) => candidate.title === title),
      Boolean,
    );

    if (!thread) throw new Error("The bot did not start the thread");
    const turnId = await running(thread.id);

    const delegated = await eventually(
      () => read(botId),
      (chat) => chat.messages.some((message) => message.senderId === botId && message.text === "I started the check."),
    );

    expect(delegated.messages.some((message) => message.text === "I started the check.")).toBe(true);

    return { threadId: thread.id, turnId };
  }

  async function createIndependentTurn(title: string) {
    const thread = (
      await suite.gw.api.createThread({
        projectId: suite.projectId,
        workspaceId: suite.workspaceId,
        provider: Provider.CODEX,
        title,
        initialMessage: "Review a different invoice.",
      })
    ).thread!;

    return { threadId: thread.id, turnId: await running(thread.id) };
  }

  async function expectWatchDelivered(turnId: string) {
    const watches = await eventually(
      () =>
        query<{ delivered: number }>(
          "SELECT CAST(delivered AS INTEGER) AS delivered FROM bot_thread_watches WHERE target_turn_id=$1",
          [turnId],
        ),
      (rows) => rows[0]?.delivered === 1,
    );

    expect(watches).toEqual([{ delivered: 1 }]);
  }

  async function expectNoQuestions(botId: string) {
    expect(
      await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread-question:%'", [botId]),
    ).toEqual([]);
  }

  async function expectBotCallback(botId: string, callback: string) {
    const chat = await eventually(
      () => read(botId),
      (chat) => chat.messages.some((message) => message.senderId === botId && message.text === callback),
    );

    expect(chat.messages.filter((message) => message.senderId === botId && message.text === callback)).toHaveLength(1);
  }

  test.each([
    { source: "a child of the observed turn", outsideInput: false, sendsMessage: true, notify: true },
    {
      source: "a message from a child with an independent steer",
      outsideInput: true,
      sendsMessage: true,
      notify: false,
    },
    {
      source: "a report from a child with an independent steer",
      outsideInput: true,
      sendsMessage: false,
      notify: true,
    },
  ])(
    "delivers one private completion after input from $source",
    async ({ source, outsideInput, sendsMessage, notify }) => {
      const bot = await add("Report coordinator", { approvalPolicy: "full_auto" });
      const worker = suite.currentWorker;
      const { bots } = suite.current;
      const request = "Check the invoice and let me know.";
      const title = `Invoice check with ${source}`;
      const result = "The invoice is reconciled.";
      const callback = "The invoice check is complete.";

      suite.model = async (input) => {
        const prompt = lastInput(input);

        if (prompt.includes(result)) return reply(callback);

        if (input.messages.some((message) => message.role === "tool")) return reply("I started the check.");

        if (prompt !== request) return reply("Acknowledged.");

        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: request,
        });
      };

      worker.holdTurns = true;

      try {
        const { threadId, turnId } = await startWatchedThread(bot.id, title, request);

        const spawn = await worker.callTool({
          threadId,
          turnId,
          tool: "spawn_thread",
          args: { title: "Check invoice lines", prompt: "Check quantities.", notify },
        });

        expect(spawn.isError).toBe(false);
        const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
        expect(await running(child.thread_id)).toBe(child.turn_id);

        if (outsideInput) {
          const independent = await createIndependentTurn("Independent check");

          const sent = await worker.callTool({
            threadId: independent.threadId,
            turnId: independent.turnId,
            tool: "send_message",
            args: {
              thread_id: child.thread_id,
              delivery: "steer",
              notify: false,
              prompt: "Use the separate invoice details.",
            },
          });

          expect(sent.isError).toBe(false);
          await waitForSteers(child.turn_id, 1);
          worker.finish(independent.threadId, independent.turnId);
        }

        if (sendsMessage) {
          const message = await worker.callTool({
            threadId: child.thread_id,
            turnId: child.turn_id,
            tool: "send_message",
            args: { thread_id: threadId, notify: false, prompt: "The invoice quantities match." },
          });

          expect(message.isError).toBe(false);
          await waitForSteers(turnId, 1);
        }

        worker.finish(child.thread_id, child.turn_id, "The invoice line totals also match.");

        if (notify) await waitForSteers(turnId, sendsMessage ? 2 : 1);

        worker.finish(threadId, turnId, result);
        await expectWatchDelivered(turnId);

        await expectBotCallback(bot.id, callback);
      } finally {
        worker.holdTurns = false;
        await bots.remove(bot.id);
      }
    },
    20_000,
  );

  test("delivers a single private report after sibling steers and an owner steer", async () => {
    const bot = await add("Invoice coordinator", { approvalPolicy: "full_auto" });
    const worker = suite.currentWorker;
    const { bots } = suite.current;
    const request = "Compare the two invoice checks and report back.";
    const title = "Invoice comparison";
    const result = "The two invoice checks agree.";
    const callback = "The invoice comparison is complete.";

    suite.model = async (input) => {
      const prompt = lastInput(input);

      if (prompt.includes(result)) return reply(callback);

      if (input.messages.some((message) => message.role === "tool")) return reply("I started the check.");

      if (prompt !== request) return reply("Acknowledged.");

      return tool("start_thread", {
        title,
        project_id: suite.projectId,
        workspace_id: suite.workspaceId,
        provider: "codex",
        provider_instance: "bots-test",
        prompt: request,
      });
    };

    worker.holdTurns = true;

    try {
      const parent = await startWatchedThread(bot.id, title, request);

      async function spawn(title: string, notify: boolean) {
        const started = await worker.callTool({
          ...parent,
          tool: "spawn_thread",
          args: { title, prompt: `Check ${title}.`, notify },
        });

        expect(started.isError, started.content).toBe(false);
        const child: { thread_id: string; turn_id: string } = JSON.parse(started.resultJson);
        expect(await running(child.thread_id)).toBe(child.turn_id);

        return { threadId: child.thread_id, turnId: child.turn_id };
      }

      async function steer(source: typeof parent, target: typeof parent, text: string) {
        const sent = await worker.callTool({
          ...source,
          tool: "send_message",
          args: { thread_id: target.threadId, delivery: "steer", notify: false, prompt: text },
        });

        expect(sent.isError, sent.content).toBe(false);
        await waitForSteers(target.turnId, 1);
      }

      const reporter = await spawn("Line totals", true);
      const sibling = await spawn("Tax totals", false);

      await steer(sibling, reporter, "The tax matches.");
      await steer(reporter, sibling, "The line totals match.");
      worker.finish(sibling.threadId, sibling.turnId);
      worker.finish(reporter.threadId, reporter.turnId, "The sibling checks are consistent.");
      await waitForSteers(parent.turnId, 1);
      const ownerSteer = "Include the owner's invoice adjustment.";
      await suite.gw.api.sendMessage({
        threadId: parent.threadId,
        text: ownerSteer,
        delivery: ui.MessageDelivery.STEER,
      });
      await waitForSteers(parent.turnId, 2);
      const current = await suite.gw.api.getThread({ threadId: parent.threadId });
      expect(current.thread).toMatchObject({ startedAutomatically: true, startedByBotId: bot.id });

      // Threads created before the marker still have the original bot delegation.
      await query(
        database === "sqlite"
          ? "UPDATE threads SET settings=json_remove(settings,'$.startedAutomatically') WHERE id=$1"
          : "UPDATE threads SET settings=settings-'startedAutomatically' WHERE id=$1",
        [parent.threadId],
      );
      const { threads } = await suite.gw.api.listThreads({ projectId: suite.projectId });
      expect(threads.find((thread) => thread.id === parent.threadId)).toMatchObject({
        startedAutomatically: true,
        startedByBotId: bot.id,
      });
      worker.finish(parent.threadId, parent.turnId, result);
      await expectWatchDelivered(parent.turnId);

      const reports = await query<{ input: string }>(
        "SELECT input FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'",
        [bot.id],
      );

      expect(reports).toEqual([{ input: expect.stringContaining(result) }]);
      expect(reports[0]?.input).toContain(ownerSteer);
      await expectBotCallback(bot.id, callback);
    } finally {
      worker.holdTurns = false;
      await bots.remove(bot.id);
    }
  }, 20_000);

  test.each(["steer", "queue"] as const)(
    "delivers questions and completion after the watched turn sends a %s follow-up to its child",
    async (delivery) => {
      const bot = await add("Question coordinator", { approvalPolicy: "full_auto" });
      const worker = suite.currentWorker;
      const { bots } = suite.current;
      const request = `Coordinate the subagent with ${delivery} follow-up.`;
      const title = `Subagent ${delivery} coordination`;
      const questionId = Bun.randomUUIDv7();
      const questionReply = "The thread needs a decision on the next step.";
      const result = "The coordinated work is complete.";
      const completionReply = "The coordinated result is ready.";

      suite.model = async (input) => {
        const prompt = lastInput(input);

        if (prompt.includes(questionId)) return reply(questionReply);

        if (prompt.includes(result)) return reply(completionReply);

        if (input.messages.some((message) => message.role === "tool")) return reply("I started the check.");

        if (prompt !== request) return reply("Acknowledged.");

        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: request,
        });
      };

      worker.holdTurns = true;

      try {
        const { threadId, turnId } = await startWatchedThread(bot.id, title, request);

        const spawn = await worker.callTool({
          threadId,
          turnId,
          tool: "spawn_thread",
          args: { title: "Check Wapro operation", prompt: "Inspect the menu registration.", notify: true },
        });

        expect(spawn.isError).toBe(false);
        const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
        expect(await running(child.thread_id)).toBe(child.turn_id);

        if (delivery === "steer") {
          const midTask = await worker.callTool({
            threadId: child.thread_id,
            turnId: child.turn_id,
            tool: "send_message",
            args: { thread_id: threadId, notify: false, prompt: "GUI list is read-only. Should I inspect SQL?" },
          });

          expect(midTask.isError).toBe(false);
          await waitForSteers(turnId, 1);

          const clarify = await worker.callTool({
            threadId,
            turnId,
            tool: "send_message",
            args: { thread_id: child.thread_id, delivery: "steer", notify: true, prompt: "Inspect SQL only." },
          });

          expect(clarify.isError).toBe(false);
          await waitForSteers(child.turn_id, 1);

          worker.finish(child.thread_id, child.turn_id, "SQL verified without menu entry.");
          await waitForSteers(turnId, 2);
        } else {
          worker.finish(child.thread_id, child.turn_id, "First pass finished.");
          await waitForSteers(turnId, 1);

          const followup = await worker.callTool({
            threadId,
            turnId,
            tool: "send_message",
            args: {
              thread_id: child.thread_id,
              delivery: "queue",
              notify: true,
              prompt: "Check the session restart behavior.",
            },
          });

          expect(followup.isError).toBe(false);
          const secondTurn: { turn_id: string } = JSON.parse(followup.resultJson);
          expect(await running(child.thread_id)).toBe(secondTurn.turn_id);

          const update = await worker.callTool({
            threadId: child.thread_id,
            turnId: secondTurn.turn_id,
            tool: "send_message",
            args: { thread_id: threadId, notify: false, prompt: "Same session kept the old menu cache." },
          });

          expect(update.isError).toBe(false);
          await waitForSteers(turnId, 2);

          worker.finish(child.thread_id, secondTurn.turn_id, "Second pass finished.");
          await waitForSteers(turnId, 3);
        }

        const asked = await worker.callTool({
          threadId,
          turnId,
          tool: "ask_user",
          callId: questionId,
          args: {
            wait: false,
            questions: [
              {
                id: "next",
                header: "Next step",
                kind: "single_choice",
                question: "How should we finish the check?",
                options: [{ label: "Retry after restart" }, { label: "Defer to stage 3" }],
              },
            ],
          },
        });

        expect(asked.isError, asked.content).toBe(false);

        const askedChat = await eventually(
          () => read(bot.id),
          (chat) => chat.messages.some((message) => message.senderId === bot.id && message.text === questionReply),
        );

        expect(askedChat.messages.filter((m) => m.senderId === bot.id && m.text === questionReply)).toHaveLength(1);
        expect(
          await query<{ client_request_id: string }>(
            "SELECT client_request_id FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread-question:%'",
            [bot.id],
          ),
        ).toEqual([{ client_request_id: expect.stringContaining(questionId) }]);

        worker.finish(threadId, turnId, result);
        await expectWatchDelivered(turnId);

        const completedChat = await eventually(
          () => read(bot.id),
          (chat) => chat.messages.some((message) => message.senderId === bot.id && message.text === completionReply),
        );

        expect(completedChat.messages.filter((m) => m.senderId === bot.id && m.text === completionReply)).toHaveLength(
          1,
        );
        expect(
          await query<{ input: string }>(
            "SELECT input FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'",
            [bot.id],
          ),
        ).toEqual([{ input: expect.stringContaining(result) }]);
      } finally {
        worker.holdTurns = false;
        await bots.remove(bot.id);
      }
    },
    20_000,
  );

  test.each(["prior_interaction", "foreign_turn", "earlier_parent_turn"] as const)(
    "keeps questions private and reports completion when child history includes %s",
    async (contamination) => {
      const bot = await add("Isolation coordinator", { approvalPolicy: "full_auto" });
      const worker = suite.currentWorker;
      const { bots } = suite.current;
      const request = `Verify isolation for ${contamination}.`;
      const title = `Isolation check ${contamination}`;
      const questionId = Bun.randomUUIDv7();
      let preExistingThreadId = "";

      suite.model = async (input) => {
        const prompt = lastInput(input);

        if (input.messages.some((message) => message.role === "tool")) return reply("I started the check.");

        if (prompt !== request) return reply("Acknowledged.");

        if (preExistingThreadId)
          return tool("send_message", {
            thread_id: preExistingThreadId,
            delivery: "queue",
            text: request,
          });

        return tool("start_thread", {
          title,
          project_id: suite.projectId,
          workspace_id: suite.workspaceId,
          provider: "codex",
          provider_instance: "bots-test",
          prompt: request,
        });
      };

      worker.holdTurns = true;

      try {
        let threadId = "";
        let turnId = "";
        let childThreadId = "";

        if (contamination === "earlier_parent_turn") {
          const initial = await createIndependentTurn(title);
          preExistingThreadId = initial.threadId;

          const spawn = await worker.callTool({
            threadId: initial.threadId,
            turnId: initial.turnId,
            tool: "spawn_thread",
            args: { title: "Earlier turn child", prompt: "Start earlier work.", notify: false },
          });

          expect(spawn.isError).toBe(false);
          const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
          childThreadId = child.thread_id;
          expect(await running(child.thread_id)).toBe(child.turn_id);
          worker.finish(child.thread_id, child.turn_id, "Earlier work done.");
          await turnStatus(child.turn_id, "completed");
          worker.finish(initial.threadId, initial.turnId, "Owner turn finished.");
          await turnStatus(initial.turnId, "completed");

          await send(bot.id, request);
          threadId = initial.threadId;
          turnId = await running(threadId);
          const listed = await suite.current.listThreads(suite.projectId);
          expect(listed.find((thread) => thread.id === threadId)).toMatchObject({
            startedAutomatically: false,
            startedByBotId: "",
          });

          const delegated = await eventually(
            () => read(bot.id),
            (chat) =>
              chat.messages.some((message) => message.senderId === bot.id && message.text === "I started the check."),
          );

          expect(delegated.messages.some((message) => message.text === "I started the check.")).toBe(true);
        } else {
          const started = await startWatchedThread(bot.id, title, request);
          threadId = started.threadId;
          turnId = started.turnId;

          const spawn = await worker.callTool({
            threadId,
            turnId,
            tool: "spawn_thread",
            args: { title: "Prefixed child", prompt: "First turn.", notify: false },
          });

          expect(spawn.isError).toBe(false);
          const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
          childThreadId = child.thread_id;
          expect(await running(child.thread_id)).toBe(child.turn_id);

          if (contamination === "prior_interaction") {
            const childQuestionId = Bun.randomUUIDv7();

            const childAsk = await worker.callTool({
              threadId: child.thread_id,
              turnId: child.turn_id,
              tool: "ask_user",
              callId: childQuestionId,
              args: {
                wait: false,
                questions: [{ id: "q1", header: "Choice", kind: "text", question: "Need input?" }],
              },
            });

            expect(childAsk.isError).toBe(false);
            await suite.gw.api.answerInteraction({
              requestId: childQuestionId,
              answerJson: JSON.stringify({ answers: [{ id: "q1", kind: "text", text: "Private owner detail" }] }),
            });
            await waitForSteers(child.turn_id, 1);
          }

          worker.finish(child.thread_id, child.turn_id, "First turn finished.");
          await turnStatus(child.turn_id, "completed");

          if (contamination === "foreign_turn") {
            const independent = await createIndependentTurn("Independent sender");

            const foreign = await worker.callTool({
              threadId: independent.threadId,
              turnId: independent.turnId,
              tool: "send_message",
              args: {
                thread_id: childThreadId,
                delivery: "queue",
                notify: false,
                prompt: "Inject separate context.",
              },
            });

            expect(foreign.isError).toBe(false);
            const foreignTurn: { turn_id: string } = JSON.parse(foreign.resultJson);
            expect(await running(childThreadId)).toBe(foreignTurn.turn_id);
            worker.finish(childThreadId, foreignTurn.turn_id, "Foreign turn finished.");
            await turnStatus(foreignTurn.turn_id, "completed");
            worker.finish(independent.threadId, independent.turnId);
          }
        }

        const followup = await worker.callTool({
          threadId,
          turnId,
          tool: "send_message",
          args: { thread_id: childThreadId, delivery: "queue", notify: true, prompt: "Send final summary." },
        });

        expect(followup.isError).toBe(false);
        const replyTurn: { turn_id: string } = JSON.parse(followup.resultJson);
        expect(await running(childThreadId)).toBe(replyTurn.turn_id);
        worker.finish(childThreadId, replyTurn.turn_id, "Summary with prior context.");
        await waitForSteers(turnId, 1);

        const asked = await worker.callTool({
          threadId,
          turnId,
          tool: "ask_user",
          callId: questionId,
          args: {
            wait: false,
            questions: [{ id: "next", header: "Next", kind: "text", question: "Should we continue?" }],
          },
        });

        expect(asked.isError).toBe(false);
        // Run an explicit delivery pass while the question is pending and before the turn ends.
        await bots.run((s) => s.deliver(suite.gw.userId));
        await expectNoQuestions(bot.id);

        worker.finish(threadId, turnId, "Completed with contaminated subagent.");
        await expectWatchDelivered(turnId);
        await expectNoQuestions(bot.id);
        expect(
          await query("SELECT input FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'", [bot.id]),
        ).toEqual([{ input: expect.stringContaining("Completed with contaminated subagent.") }]);
      } finally {
        worker.holdTurns = false;
        await bots.remove(bot.id);
      }
    },
    20_000,
  );
});
