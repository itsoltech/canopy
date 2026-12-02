import { describe, expect, test } from "bun:test";
import { SqlClient } from "effect/sql";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";
import { botTestDatabases } from "./support/harness-bots.ts";

describe.each(botTestDatabases)("approved bot answers on %s", (database) => {
  const { suite, add, read, send } = botsSuite({ database });

  test.each(["same bot", "different bot"] as const)(
    "an approved answer to a watched turn from the %s",
    async (source) => {
      const { api, runtime } = suite.gw;
      const worker = suite.currentWorker;
      const bot = await add("Report coordinator", { approvalPolicy: "full_auto" });
      const sameBot = source === "same bot";
      const answerer = sameBot ? bot : await add("Format coordinator", { approvalPolicy: "full_auto" });
      const start = `Check the sample export with the ${source}`;
      const decision = "Use the short format";
      const result = "The sample export is ready.";
      const acknowledgment = "I passed on the format choice.";
      const report = "The agent confirms that the sample export is ready.";
      const questionId = Bun.randomUUIDv7();
      let targetThread = "";

      const findMessage = (text: string, botId = bot.id) =>
        eventually(
          async () => (await read(botId)).messages.find((m) => m.senderId === botId && m.text === text),
          Boolean,
        );

      suite.model = async (input) => {
        const last = input.messages.at(-1);
        const prompt = lastInput(input);

        if (last?.role === "tool") return reply(last.text.includes(questionId) ? acknowledgment : "Delegated.");

        if (prompt === start)
          return tool("start_thread", {
            title: start,
            project_id: suite.projectId,
            workspace_id: suite.workspaceId,
            provider: "codex",
            provider_instance: "bots-test",
            prompt: start,
          });

        if (prompt === decision)
          return tool("answer_interaction", {
            thread_id: targetThread,
            request_id: questionId,
            answers: [{ id: "format", kind: "text", text: decision }],
          });

        return reply(prompt.includes(result) ? report : "What format should the agent use?");
      };

      worker.holdTurns = true;

      try {
        await send(bot.id, start);

        const [started] = await eventually(
          () =>
            runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ threadId: string; turnId: string }>`
                SELECT th.id AS "threadId", t.id AS "turnId" FROM threads th JOIN turns t ON t.thread_id=th.id
                WHERE th.title=${start} AND t.status='running'`,
              ),
            ),
          (rows) => rows.length === 1,
        );

        if (!started) throw new Error("The delegated turn did not start");
        const { threadId, turnId } = started;
        targetThread = threadId;

        const question = await worker.callTool({
          threadId,
          turnId,
          tool: "ask_user",
          callId: questionId,
          args: {
            wait: false,
            questions: [{ id: "format", header: "Format", kind: "text", question: "Which format should I use?" }],
          },
        });

        expect(question.isError, question.content).toBe(false);
        expect(await findMessage("What format should the agent use?")).toBeDefined();
        await send(answerer.id, decision);

        const card = await eventually(
          async () => (await read(answerer.id)).approvals.find((a) => a.status === "pending"),
          Boolean,
        );

        if (!card) throw new Error("The bot did not request approval to answer");
        expect(card.prompt).toContain(`Answer: ${decision}`);
        await api.answerBotApproval({ approvalId: card.id, approve: true });

        const delivery = await eventually(
          () =>
            runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ turn_id: string; status: string }>`
                SELECT s.turn_id, s.status FROM interaction_requests q JOIN turn_steers s ON s.id=q.answer_steer_id
                WHERE q.id=${questionId} AND q.status='answered'`,
              ),
            ),
          (rows) => rows[0]?.status === "delivered",
        );

        expect(delivery).toEqual([{ turn_id: turnId, status: "delivered" }]);
        expect(await findMessage(acknowledgment, answerer.id)).toBeDefined();
        worker.finish(threadId, turnId, result);

        if (sameBot) {
          expect(await findMessage(report)).toMatchObject({ senderId: bot.id, recipientId: "user" });
        } else {
          const closed = await eventually(
            () =>
              runtime.runPromise(
                SqlClient.SqlClient.use(
                  (sql) => sql<{ callbacks: number }>`
                  SELECT CAST(count(t.id) AS INTEGER) AS callbacks FROM bot_thread_watches w
                  LEFT JOIN bot_turns t ON t.bot_id=w.bot_id AND t.client_request_id='thread:' || w.call_id
                  WHERE w.target_turn_id=${turnId} AND w.delivered GROUP BY w.call_id`,
                ),
              ),
            (rows) => rows.length > 0,
          );

          expect(closed).toEqual([{ callbacks: 0 }]);
        }
      } finally {
        worker.holdTurns = false;
        await suite.current.bots.remove(bot.id);

        if (!sameBot) await suite.current.bots.remove(answerer.id);
      }
    },
    20_000,
  );
});
