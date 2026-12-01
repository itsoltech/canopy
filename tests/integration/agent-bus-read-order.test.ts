import { expect, test } from "bun:test";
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
