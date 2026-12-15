import { expect, test } from "bun:test";
import type { JsonObject } from "@bufbuild/protobuf";
import { GatewayStore } from "@canopy/gateway/store";
import { ItemStatus, Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { SqlClient } from "effect/sql";
import { eventually, startTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

for (const [engine, start] of [
  ["SQLite", startScriptedSqliteTestGateway],
  ["PostgreSQL", startTestGateway],
] as const) {
  test.skipIf(engine === "PostgreSQL" && !dockerAvailable)(
    `read_thread on ${engine} pages by the last update of interleaved messages`,
    async () => {
      const gw = await start();

      try {
        const projectId = (await gw.api.createProject({ name: "Read order" })).project!.id;

        const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" }))
          .workspace!.id;

        const threadId = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
        expect(
          (
            await eventually(
              () => gw.api.getThread({ threadId }),
              (r) => r.thread?.status === "idle",
            )
          ).thread?.status,
        ).toBe("idle");

        for (const [itemId, status] of [
          ["a", ItemStatus.IN_PROGRESS],
          ["b", ItemStatus.COMPLETED],
          ["a", ItemStatus.COMPLETED],
        ] as const) {
          gw.worker.emit(threadId, "", {
            case: status === ItemStatus.IN_PROGRESS ? "itemStarted" : "itemCompleted",
            value: { item: { itemId, status, content: { case: "agentMessage", value: { text: itemId } } } },
          });
        }

        const completed = await eventually(
          () =>
            gw.runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ item_id: string; seq: string }>`
            SELECT item_id, CAST(last_seq AS TEXT) AS seq FROM thread_items
            WHERE thread_id=${threadId} AND status='completed' ORDER BY first_seq`,
              ),
            ),
          (rows) => rows.length === 2,
        );

        expect(completed.map((row) => row.item_id)).toEqual(["a", "b"]);

        const caller = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!;

        const read = async (afterSeq: number) => {
          const result = await gw.worker.callTool({
            threadId: caller.id,
            tool: "read_thread",
            args: { thread_id: threadId, after_seq: afterSeq, limit: 1 },
          });

          expect(result.isError, result.content).toBe(false);

          return JSON.parse(result.resultJson);
        };

        let cursor = 0;

        for (const { item_id, seq } of [completed[1]!, completed[0]!]) {
          const page = await read(cursor);
          expect(page).toMatchObject({
            entries: [{ seq: Number(seq), agentMessage: { text: item_id } }],
            nextSeq: Number(seq),
          });
          cursor = page.nextSeq;
        }

        expect(await read(cursor)).toMatchObject({ entries: [], nextSeq: cursor });
      } finally {
        await gw.close();
      }
    },
    30_000,
  );
}

test("read_thread reconstructs long user and agent messages exactly and rejects their cursors after rewind", async () => {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: ["thread_rewind_v1", "thread_provider_switch_v1"] } },
  });

  try {
    const projectId = (await gw.api.createProject({ name: "Long messages" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo" }))
      .workspace!.id;

    const options = { projectId, workspaceId, provider: Provider.CODEX };
    const threadId = (await gw.api.createThread({ ...options, initialMessage: "keep" })).thread!.id;
    const caller = (await gw.api.createThread(options)).thread!.id;
    const turns = () => gw.runtime.runPromise(GatewayStore.use((store) => store.turnsOf(threadId)));

    expect((await eventually(turns, (rows) => rows[0]?.status === "completed"))[0]?.status).toBe("completed");
    gw.worker.holdTurns = true;
    const input = "x".repeat(7999) + "🍃" + "ą\n".repeat(3000);
    const output = " ".repeat(8191) + "🚀" + "Zażółć 👋🏽\r\n".repeat(2300) + "\t  ";
    const turnId = (await gw.api.sendMessage({ threadId, text: input, clientRequestId: "long" })).turn!.id;

    expect((await eventually(turns, (rows) => rows[1]?.status === "running"))[1]?.status).toBe("running");
    gw.worker.emit(threadId, turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: "user-input",
          status: ItemStatus.COMPLETED,
          content: { case: "userMessage", value: { text: input, clientId: turnId } },
        },
      },
    });
    gw.worker.finish(threadId, turnId, output);
    expect((await eventually(turns, (rows) => rows[1]?.status === "completed"))[1]?.status).toBe("completed");

    const read = (args: JsonObject, callId = Bun.randomUUIDv7()) =>
      gw.worker.callTool({ threadId: caller, tool: "read_thread", args: { thread_id: threadId, ...args }, callId });

    const own = (args: JsonObject) => gw.worker.callTool({ threadId, tool: "read_thread", args });
    const preview = await own({});
    expect(preview.isError, preview.content).toBe(false);
    const { entries, messages } = JSON.parse(preview.resultJson);
    expect(messages).toEqual([]);
    expect((await own({ thread_id: threadId, view: "items" })).content).toContain("Use the messages view");
    expect((await own({ thread_id: threadId })).resultJson).toBe(preview.resultJson);
    const user = entries.at(-2);
    const agent = entries.at(-1);
    expect(user.userMessage.text).toStartWith("x".repeat(7999) + "…");
    expect(agent.agentMessage.text).toContain("more characters]");
    const firstCall = Bun.randomUUIDv7();

    for (const [entry, expected] of [
      [user, input],
      [agent, output],
    ] as const) {
      expect(entry).toMatchObject({ truncated: true, read_more: expect.stringContaining("message_cursor") });
      let cursor = entry.message_cursor;
      let text = "";

      while (cursor !== null) {
        const args = { message_cursor: cursor };
        const response = entry === user ? await own(args) : await read(args, !text ? firstCall : Bun.randomUUIDv7());

        expect(response.isError, response.content).toBe(false);
        const page = JSON.parse(response.resultJson);
        expect(page.messages).toBeUndefined();
        expect(page.text.isWellFormed()).toBe(true);
        expect(Buffer.byteLength(page.text)).toBeWithin(1, 8193);
        text += page.text;
        expect(text.length).toBeLessThanOrEqual(expected.length);
        cursor = page.next_cursor;
      }

      expect(text).toBe(expected);
    }

    const page = { message_cursor: agent.message_cursor };
    expect((await read({ ...page, limit: 1 })).content).toContain("Omit view, limit and after_seq");
    expect((await read({ ...page, thread_id: caller })).content).toContain("Message unavailable");
    expect((await gw.api.rewindThread({ threadId, turnId, clientRequestId: "hide" })).status).toBe("completed");
    expect((await read(page)).content).toContain("Message unavailable");
    expect((await read(page, firstCall)).content).toContain("Message unavailable");
  } finally {
    await gw.close();
  }
}, 30_000);
