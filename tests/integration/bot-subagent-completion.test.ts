import { describe, expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { botsSuite, lastInput, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

describe("bot reports after side-thread input", () => {
  const { suite, add, read, send } = botsSuite({ database: "sqlite" });

  const query = <T extends object>(text: string, values: string[]) =>
    suite.gw.runtime.runPromise(SqlClient.SqlClient.use((sql) => sql.unsafe<T>(text, values)));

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
    "checks completion provenance after input from $source",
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
        await send(bot.id, request);

        const thread = await eventually(
          async () => (await suite.current.listThreads(suite.projectId)).find((candidate) => candidate.title === title),
          Boolean,
        );

        if (!thread) throw new Error("The bot did not start the thread");
        const turnId = await running(thread.id);

        const delegated = await eventually(
          () => read(bot.id),
          (chat) =>
            chat.messages.some((message) => message.senderId === bot.id && message.text === "I started the check."),
        );

        expect(delegated.messages.some((message) => message.text === "I started the check.")).toBe(true);

        const spawn = await worker.callTool({
          threadId: thread.id,
          turnId,
          tool: "spawn_thread",
          args: { title: "Check invoice lines", prompt: "Check quantities.", notify },
        });

        expect(spawn.isError).toBe(false);
        const child: { thread_id: string; turn_id: string } = JSON.parse(spawn.resultJson);
        expect(await running(child.thread_id)).toBe(child.turn_id);

        if (outsideInput) {
          const independent = (
            await suite.gw.api.createThread({
              projectId: suite.projectId,
              workspaceId: suite.workspaceId,
              provider: Provider.CODEX,
              title: "Independent check",
              initialMessage: "Review a different invoice.",
            })
          ).thread!;

          const independentTurn = await running(independent.id);

          const sent = await worker.callTool({
            threadId: independent.id,
            turnId: independentTurn,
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
          worker.finish(independent.id, independentTurn);
        }

        if (sendsMessage) {
          const message = await worker.callTool({
            threadId: child.thread_id,
            turnId: child.turn_id,
            tool: "send_message",
            args: { thread_id: thread.id, notify: false, prompt: "The invoice quantities match." },
          });

          expect(message.isError).toBe(false);
          await waitForSteers(turnId, 1);
        }

        worker.finish(child.thread_id, child.turn_id, "The invoice line totals also match.");

        if (notify) await waitForSteers(turnId, sendsMessage ? 2 : 1);

        worker.finish(thread.id, turnId, result);

        const watches = await eventually(
          () =>
            query<{ delivered: number }>("SELECT delivered FROM bot_thread_watches WHERE target_turn_id=$1", [turnId]),
          (rows) => Boolean(rows[0]?.delivered),
        );

        expect(watches).toEqual([{ delivered: 1 }]);

        if (outsideInput) {
          expect(
            await query("SELECT id FROM bot_turns WHERE bot_id=$1 AND client_request_id LIKE 'thread:%'", [bot.id]),
          ).toEqual([]);
        } else {
          const chat = await eventually(
            () => read(bot.id),
            (chat) => chat.messages.some((message) => message.senderId === bot.id && message.text === callback),
          );

          expect(
            chat.messages.filter((message) => message.senderId === bot.id && message.text === callback),
          ).toHaveLength(1);
        }
      } finally {
        worker.holdTurns = false;
        await bots.remove(bot.id);
      }
    },
    20_000,
  );
});
