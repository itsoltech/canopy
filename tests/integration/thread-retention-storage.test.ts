import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { ItemStatus, Provider } from "@canopy/contracts";
import { pruneDatabase } from "../../apps/gateway/src/maintenance/prune.ts";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";

describe("archived storage lifecycle", () => {
  let gateway: TestGateway;
  let projectId: string;
  let workspaceId: string;

  const query = <T extends object = Record<string, string>>(sql: string, args: readonly unknown[] = []) =>
    gateway.core.linkedAgents.query<T>(sql, [...args]);

  const createThread = async () => {
    const id = (await gateway.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
    await eventually(
      () => gateway.api.getThread({ threadId: id }),
      (value) => value.thread?.status === "idle",
    );

    return id;
  };

  const age = (thread: string) =>
    query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-32 days') WHERE id=$1", [thread]);

  const prune = async () => {
    await query(
      "UPDATE database_maintenance SET next_run_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') WHERE owner_user_id=$1",
      [gateway.userId],
    );
    await gateway.runtime.runPromise(pruneDatabase(gateway.userId));
  };

  const purge = async (thread: string) => {
    await eventually(
      async () => {
        await prune();

        return query("SELECT 1 FROM threads WHERE id=$1 AND purge_completed_at IS NOT NULL", [thread]);
      },
      (rows) => rows.length > 0,
      10_000,
    );
  };

  const count = async (thread: string) =>
    (
      await query<{ events: number; items: number; journal: number; content: number; blobs: number }>(
        `SELECT
        (SELECT count(*) FROM thread_events WHERE thread_id=$1) AS events,
        (SELECT count(*) FROM thread_items WHERE thread_id=$1) AS items,
        (SELECT count(*) FROM thread_replication_journal WHERE thread_id=$1) AS journal,
        (SELECT count(*) FROM thread_replication_content WHERE thread_id=$1) AS content,
        (SELECT count(*) FROM thread_blobs WHERE thread_id=$1) AS blobs`,
        [thread],
      )
    )[0]!;

  beforeAll(async () => {
    gateway = await startTestGateway();
    projectId = (await gateway.api.createProject({ name: "Storage lifecycle" })).project!.id;
    workspaceId = (
      await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/storage" })
    ).workspace!.id;
    const settings = (await gateway.api.getSettings({})).user!;
    await gateway.api.updateUserSettings({
      expectedVersion: settings.version,
      threadRetention: { archivedThreadDays: 31 },
    });
  }, 60_000);
  afterAll(async () => gateway?.close());

  test("purges legacy base64 and synchronization copies, preserving shared bytes until the last archive expires", async () => {
    const thread = await createThread();
    const shared = await createThread();
    const data = new TextEncoder().encode("shared attachment bytes");
    const sha256 = createHash("sha256").update(data).digest("hex");

    for (const id of [thread, shared]) {
      gateway.worker.uploadPreview(sha256, data, "text/plain", 64 * 1024, id);
      gateway.worker.emit(id, "", {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "retained",
            status: ItemStatus.COMPLETED,
            content: {
              case: "commandExecution",
              value: { outputBlob: { sha256, mimeType: "text/plain" } },
            },
          },
        },
      });
      await eventually(
        () => gateway.api.getThreadBlob({ threadId: id, sha256 }).catch(() => undefined),
        (response) => response !== undefined,
      );
    }

    gateway.worker.holdTurns = true;

    const turn = (
      await gateway.api.sendMessage({ threadId: thread, text: "Legacy output", clientRequestId: crypto.randomUUID() })
    ).turn!.id;

    await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turn]),
      (rows) => rows[0]?.status === "running",
    );

    const raw = JSON.stringify({
      method: "rawResponseItem/completed",
      params: {
        item: {
          call_id: "large-output",
          output: [
            { type: "input_image", image_url: `data:image/png;base64,${Buffer.alloc(4096, 7).toString("base64")}` },
          ],
        },
      },
    });

    gateway.worker.emit(
      thread,
      turn,
      {
        case: "itemCompleted",
        value: {
          item: {
            itemId: "large-output",
            status: ItemStatus.COMPLETED,
            content: { case: "toolCall", value: { name: "large", output: "retained output ".repeat(4096) } },
          },
        },
      },
      raw,
    );

    gateway.worker.finish(thread, turn);
    await eventually(
      () => query<{ status: string }>("SELECT status FROM turns WHERE id=$1", [turn]),
      (rows) => rows[0]?.status === "completed",
    );

    const abort = new AbortController();

    try {
      for await (const update of gateway.api.watchThread(
        { threadId: thread, sequence: true },
        { signal: abort.signal, timeoutMs: 5000 },
      ))
        if (update.change.case === "snapshot") break;
    } finally {
      abort.abort();
    }

    const stored = await query<{ raw: string }>(
      "SELECT raw FROM thread_events WHERE thread_id=$1 AND item_id='large-output' AND kind='item_completed'",
      [thread],
    );

    expect(JSON.parse(stored[0]!.raw)).toEqual(JSON.parse(raw));
    const before = await count(thread);
    expect(before.events).toBeGreaterThan(0);
    expect(before.items).toBeGreaterThan(0);
    expect(before.journal).toBeGreaterThan(0);
    expect(before.content).toBeGreaterThan(0);
    expect(before.blobs).toBe(1);

    await gateway.api.setThreadArchived({ threadId: thread, archived: true });
    await prune();
    expect((await count(thread)).events).toBe(before.events);
    expect((await gateway.api.getThreadBlob({ threadId: thread, sha256 })).data).toEqual(data);
    await age(thread);
    await purge(thread);
    expect(await count(thread)).toEqual({ events: 0, items: 0, journal: 0, content: 0, blobs: 0 });
    expect((await gateway.api.getThreadBlob({ threadId: shared, sha256 })).data).toEqual(data);

    await gateway.api.setThreadArchived({ threadId: shared, archived: true });
    await age(shared);
    await purge(shared);
    expect(await query("SELECT 1 FROM blobs WHERE sha256=$1", [sha256])).toHaveLength(0);
    expect(
      await query("SELECT 1 FROM threads WHERE id IN (SELECT value FROM json_each($1)) AND purged_at IS NOT NULL", [
        JSON.stringify([thread, shared]),
      ]),
    ).toHaveLength(2);
  }, 20_000);
});
