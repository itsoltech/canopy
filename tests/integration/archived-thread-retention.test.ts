import { setModules } from "./support/module-settings.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ItemStatus, Provider } from "@canopy/contracts";
import { GatewayCore } from "@canopy/gateway/core";
import { AttachmentStore } from "@canopy/gateway/store";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { pruneDatabase } from "../../apps/gateway/src/maintenance/prune.ts";
import { retentionCandidate } from "../../apps/gateway/src/maintenance/thread-retention.ts";
import { startTestGateway, eventually, failure, type TestGateway } from "./support/gateway.ts";

interface CountRow {
  n: number;
}

describe("archived thread retention", () => {
  let gateway: TestGateway;
  let projectId: string;
  let workspaceId: string;

  const query = <T extends object = Record<string, string>>(text: string, args: readonly unknown[] = []) =>
    gateway.core.linkedAgents.query<T>(text, [...args]);

  const due = () =>
    query(
      "UPDATE database_maintenance SET next_run_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') WHERE owner_user_id=$1",
      [gateway.userId],
    );

  const prune = async (threadsChanged?: (ids: readonly string[]) => Promise<void>) => {
    await due();

    return gateway.runtime.runPromise(pruneDatabase(gateway.userId, threadsChanged));
  };

  const setRetention = async (days: number) => {
    const current = (await gateway.api.getSettings({})).user!;

    return gateway.api.updateUserSettings({
      expectedVersion: current.version,
      threadRetention: { archivedThreadDays: days },
    });
  };

  const createThread = async (title: string, initialMessage?: string, parentThreadId?: string) => {
    const thread = (
      await gateway.api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        title,
        ...(initialMessage && { initialMessage }),
        ...(parentThreadId && { parentThreadId }),
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!;

    await eventually(
      () => gateway.api.getThread({ threadId: thread.id }),
      (result) => result.thread?.status === "idle",
    );

    return thread;
  };

  const waitUnloaded = (threadId: string) =>
    eventually(
      () =>
        query<{ status: string }>("SELECT status FROM worker_commands WHERE thread_id=$1 AND kind='unloadThread'", [
          threadId,
        ]),
      (rows) => rows.every((row) => row.status === "completed"),
    );

  const archiveAndAge = async (threadId: string, days = 2) => {
    await gateway.api.setThreadArchived({ threadId, archived: true });
    await waitUnloaded(threadId);
    await query(
      `UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-' || $2 || ' days'),updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')
       WHERE id=$1`,
      [threadId, days],
    );
  };

  const retentionRow = async (threadId: string) =>
    (
      await query<{
        archived_at: string | null;
        deleted_at: string | null;
        purged_at: string | null;
        purge_completed_at: string | null;
      }>("SELECT archived_at,deleted_at,purged_at,purge_completed_at FROM threads WHERE id=$1", [threadId])
    )[0];

  const purgeUntilComplete = async (threadId: string) => {
    await waitUnloaded(threadId);

    for (let attempt = 0; attempt < 40; attempt++) {
      if ((await retentionRow(threadId))?.purge_completed_at) return;
      await prune();
    }

    throw new Error(`thread ${threadId} did not finish content purge`);
  };

  const seedSchedule = async (threadId: string) => {
    const id = crypto.randomUUID();
    await query(
      `INSERT INTO schedules(id,thread_id,project_id,kind,prompt,run_at,next_run_at,created_by_user_id)
       VALUES($1,$2,$3,'once','retained schedule',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 day'),
         strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+1 day'),$4)`,
      [id, threadId, projectId, gateway.userId],
    );

    return id;
  };

  const seedBatchEvents = (threadId: string, count = 300) =>
    gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= count; n++)
              yield* sql`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at)
                VALUES(${threadId},${1000 + n},${crypto.randomUUID()},'worker','notice','{}',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))`;
          }),
        );
      }),
    );

  const seedBatchItems = (threadId: string, count = 300) =>
    gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= count; n++)
              yield* sql`INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
                VALUES(${threadId},${`batch-${n}`},'agentMessage','completed','{}',${n},${n})`;
          }),
        );
      }),
    );

  const seedPayload = async (threadId: string, turnId?: string, sharedWith?: string) => {
    const eventId = crypto.randomUUID();
    const sha256 = "a".repeat(64);
    const sharedSha256 = "c".repeat(64);
    const visualId = crypto.randomUUID();
    await query(
      `INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at)
       VALUES($1,900,$2,'worker','notice','{}',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
       ON CONFLICT DO NOTHING`,
      [threadId, eventId],
    );
    await query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
       VALUES($1,'retention-item','agentMessage','completed','{}',900,900)
       ON CONFLICT DO NOTHING`,
      [threadId],
    );
    await query(
      `INSERT INTO blobs(sha256,size_bytes,mime_type,data)
       VALUES($1,3,'text/plain',CAST('old' AS BLOB)) ON CONFLICT DO NOTHING`,
      [sha256],
    );
    await query("INSERT INTO thread_blobs(thread_id,sha256,verified) VALUES($1,$2,true) ON CONFLICT DO NOTHING", [
      threadId,
      sha256,
    ]);

    if (sharedWith) {
      await query(
        `INSERT INTO blobs(sha256,size_bytes,mime_type,data)
         VALUES($1,6,'text/plain',CAST('shared' AS BLOB)) ON CONFLICT DO NOTHING`,
        [sharedSha256],
      );
      await query("INSERT INTO thread_blobs(thread_id,sha256,verified) VALUES($1,$2,true) ON CONFLICT DO NOTHING", [
        threadId,
        sharedSha256,
      ]);
      await query("INSERT INTO thread_blobs(thread_id,sha256,verified) VALUES($1,$2,true) ON CONFLICT DO NOTHING", [
        sharedWith,
        sharedSha256,
      ]);
    }

    if (turnId) {
      await query(
        `INSERT INTO thread_visuals(visual_id,version,thread_id,owner_user_id,turn_id,call_id,item_id,title,
          description,height,schema_version,kit_version,spec,sha256,html_document)
         VALUES($1,1,$2,$3,$4,$5,'retention-item','Retention visual',
          'Visual payload',320,1,1,'{}','${"b".repeat(64)}',false)
         ON CONFLICT DO NOTHING`,
        [visualId, threadId, gateway.userId, turnId, crypto.randomUUID()],
      );
    }
  };

  beforeAll(async () => {
    gateway = await startTestGateway();
    projectId = (await gateway.api.createProject({ name: "Archived retention" })).project!.id;
    workspaceId = (
      await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/retention" })
    ).workspace!.id;
  }, 60_000);

  afterAll(async () => {
    await gateway?.close();
  });

  test("defaults to off, persists days across a new core, checks version and rejects values above 36500", async () => {
    const before = (await gateway.api.getSettings({})).user!;
    expect(before.threadRetention?.archivedThreadDays).toBe(0);
    const disabled = await createThread("retention disabled");
    await archiveAndAge(disabled.id);
    await prune();
    expect((await retentionRow(disabled.id))?.purged_at).toBeNull();
    await gateway.api.setThreadArchived({ threadId: disabled.id, archived: false });

    const saved = (
      await gateway.api.updateUserSettings({
        expectedVersion: before.version,
        threadRetention: { archivedThreadDays: 7 },
      })
    ).settings!;

    expect(saved.threadRetention?.archivedThreadDays).toBe(7);
    expect(saved.version).toBe(before.version + 1n);

    const restarted = new GatewayCore({
      runtime: gateway.runtime,
      userId: gateway.userId,
      instanceId: "retention-settings-restart",
    });

    try {
      expect((await restarted.settings()).user?.threadRetention?.archivedThreadDays).toBe(7);
    } finally {
      restarted.secrets.stop();
    }

    expect(
      await failure(
        gateway.api.updateUserSettings({
          expectedVersion: before.version,
          threadRetention: { archivedThreadDays: 14 },
        }),
      ),
    ).toContain("changed");
    expect(
      await failure(
        gateway.api.updateUserSettings({
          expectedVersion: saved.version,
          threadRetention: { archivedThreadDays: 36501 },
        }),
      ),
    ).toContain("36500");
  });

  test("uses archived_at, resets the timer on unarchive/rearchive, and leaves disabled or recent threads alone", async () => {
    await setRetention(1);
    const expired = await createThread("expired by archive time");
    const recent = await createThread("recent archive");
    const reset = await createThread("timer reset");
    const active = await createThread("active old activity");
    await query("UPDATE threads SET updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-30 days') WHERE id=$1", [
      active.id,
    ]);
    await archiveAndAge(expired.id);
    await gateway.api.setThreadArchived({ threadId: recent.id, archived: true });
    await query("UPDATE threads SET updated_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-30 days') WHERE id=$1", [
      recent.id,
    ]);
    await gateway.api.setThreadArchived({ threadId: reset.id, archived: true });
    await query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days') WHERE id=$1", [
      reset.id,
    ]);
    await gateway.api.setThreadArchived({ threadId: reset.id, archived: false });
    await gateway.api.setThreadArchived({ threadId: reset.id, archived: true });

    await setModules(gateway, "bots");
    await prune();
    expect((await retentionRow(expired.id))?.purged_at).toBeNull();
    await setModules(gateway, "threads", "bots");
    await prune();
    expect((await retentionRow(expired.id))?.purged_at).toBeTruthy();
    expect((await retentionRow(recent.id))?.purged_at).toBeNull();
    expect((await retentionRow(reset.id))?.purged_at).toBeNull();
    expect((await retentionRow(active.id))?.deleted_at).toBeNull();
    await purgeUntilComplete(expired.id);

    await query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days') WHERE id=$1", [
      reset.id,
    ]);
    await prune();
    expect((await retentionRow(reset.id))?.purged_at).toBeTruthy();
    await purgeUntilComplete(reset.id);
  });

  test("is owner scoped and does not purge an active recent thread from another owner", async () => {
    await setRetention(1);
    const owner = crypto.randomUUID();
    const project = crypto.randomUUID();
    const archived = crypto.randomUUID();
    const active = crypto.randomUUID();
    await query("INSERT INTO users(id,email,display_name,role) VALUES($1,$2,'Other','user')", [
      owner,
      `${owner}@example.test`,
    ]);
    await query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Other','other-retention')", [
      project,
      owner,
    ]);
    const other = new GatewayCore({ runtime: gateway.runtime, userId: owner, instanceId: "retention-other-owner" });

    try {
      expect((await other.settings()).user?.threadRetention?.archivedThreadDays).toBe(0);
    } finally {
      other.secrets.stop();
    }

    await query(
      `INSERT INTO user_settings(user_id,version,settings)
       VALUES($1,1,'{"threadRetention":{"archivedThreadDays":1}}')`,
      [owner],
    );
    await query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,title,archived_at)
       VALUES($1,$1,$3,$2,'main','gateway','openai','archived','foreign old',strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days')),
             ($4,$4,$3,$2,'main','gateway','openai','idle','foreign active',NULL)`,
      [archived, owner, project, active],
    );

    await prune();
    expect((await retentionRow(archived))?.purged_at).toBeNull();
    expect(
      (
        await query<{ status: string; deleted_at: Date | null }>("SELECT status,deleted_at FROM threads WHERE id=$1", [
          active,
        ])
      )[0],
    ).toEqual({
      status: "idle",
      deleted_at: null,
    });
  });

  test("SQLite reads both retention queues in order and probes connector executions by thread and status", async () => {
    const plan = await gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql<{ detail: string }>`EXPLAIN QUERY PLAN ${retentionCandidate(sql, gateway.userId, { days: 1 })}`,
      ),
    );

    const details = plan.map((row) => row.detail).join("\n");

    expect(details).toContain("threads_archived_owner");
    expect(details).toContain("threads_deleted_retention");
    expect(details).not.toMatch(/TEMP B-TREE .*ORDER BY/);
    expect(details).toMatch(/SEARCH .*connector_executions_thread \(thread_id=\? AND status=\?\)/);
  });

  test("skips a busy thread and merges expired archives and deletions by date then id", async () => {
    await setRetention(1);
    const blocked = crypto.randomUUID();
    const archived = "00000000-0000-4000-8000-000000000001";
    const deleted = "00000000-0000-4000-8000-000000000002";
    const newer = crypto.randomUUID();
    const account = crypto.randomUUID();
    const bot = crypto.randomUUID();
    const oldest = "2020-01-01T00:00:00.000000Z";
    const tied = "2020-01-02T00:00:00.000000Z";
    const latest = "2020-01-03T00:00:00.000000Z";
    await query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,archived_at,deleted_at)
       VALUES($1,$1,$5,$6,'main','gateway','openai','archived',$7,NULL),
             ($2,$2,$5,$6,'main','gateway','openai','archived',$8,NULL),
             ($3,$3,$5,$6,'main','gateway','openai','archived',$7,$8),
             ($4,$4,$5,$6,'main','gateway','openai','archived',$9,NULL)`,
      [blocked, archived, deleted, newer, projectId, gateway.userId, oldest, tied, latest],
    );
    await query(
      `INSERT INTO connector_accounts(id,owner_user_id,connector_type,name,namespace,url,transport,auth_kind,status)
       VALUES($1,$2,'linear','Retention',$1,'https://example.test/mcp','http','headers','connected')`,
      [account, gateway.userId],
    );
    await query(
      `INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
       VALUES($1,$2,$1,'{}','codex','native')`,
      [bot, gateway.userId],
    );
    await query(
      `INSERT INTO connector_executions(id,account_id,owner_user_id,thread_id,bot_id,tool,fingerprint,status)
       VALUES($1,$4,$5,$6,NULL,'read','busy','running'),
             ($2,$4,$5,$7,NULL,'read','done','completed'),
             ($3,$4,$5,NULL,$8,'read','bot','running')`,
      [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), account, gateway.userId, blocked, archived, bot],
    );

    await prune();
    expect((await retentionRow(archived))?.purged_at).toBeTruthy();
    expect((await retentionRow(deleted))?.purged_at).toBeNull();
    await prune();
    expect((await retentionRow(deleted))?.purged_at).toBeTruthy();
    expect((await retentionRow(blocked))?.purged_at).toBeNull();
    await query("UPDATE connector_executions SET status='completed' WHERE thread_id=$1", [blocked]);
    await prune();
    expect((await retentionRow(blocked))?.purged_at).toBeTruthy();
    expect((await retentionRow(newer))?.purged_at).toBeNull();
    await purgeUntilComplete(newer);
    await query("DELETE FROM connector_accounts WHERE id=$1", [account]);
    await query("DELETE FROM bots WHERE id=$1", [bot]);
  });

  test("defers a live background task, then purges its tombstone and payloads", async () => {
    await setRetention(1);
    const thread = await createThread("background retention");
    const shared = await createThread("shared blob owner");
    await gateway.api.setThreadArchived({ threadId: thread.id, archived: true });
    await waitUnloaded(thread.id);
    await query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
       VALUES($1,'live-background','background_task','in_progress','{}',1,1)`,
      [thread.id],
    );
    await query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days') WHERE id=$1", [
      thread.id,
    ]);
    await prune();
    expect((await retentionRow(thread.id))?.purged_at).toBeNull();

    await query("UPDATE thread_items SET status='completed' WHERE thread_id=$1", [thread.id]);
    await seedPayload(thread.id, undefined, shared.id);
    const legacySha256 = "d".repeat(64);
    await query(
      `INSERT INTO blobs(sha256,size_bytes,mime_type,data,retention_exempt,legacy_retention_until)
      VALUES($1,6,'text/plain',CAST('legacy' AS BLOB),true,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '+30 days'))`,
      [legacySha256],
    );
    await query("INSERT INTO thread_blobs(thread_id,sha256) VALUES($1,$2)", [thread.id, legacySha256]);
    await prune();
    await purgeUntilComplete(thread.id);
    expect((await retentionRow(thread.id))?.purged_at).toBeTruthy();
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_events WHERE thread_id=$1", [thread.id]))[0]?.n,
    ).toBe(0);
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_items WHERE thread_id=$1", [thread.id]))[0]?.n,
    ).toBe(0);
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_visuals WHERE thread_id=$1", [thread.id]))[0]?.n,
    ).toBe(0);
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_blobs WHERE thread_id=$1", [thread.id]))[0]?.n,
    ).toBe(0);
    expect((await query<CountRow>("SELECT count(*) AS n FROM blobs WHERE sha256=$1", ["a".repeat(64)]))[0]?.n).toBe(0);
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_blobs WHERE thread_id=$1", [shared.id]))[0]?.n,
    ).toBe(1);
    expect((await query<CountRow>("SELECT count(*) AS n FROM blobs WHERE sha256=$1", ["c".repeat(64)]))[0]?.n).toBe(1);
    expect((await query<CountRow>("SELECT count(*) AS n FROM blobs WHERE sha256=$1", [legacySha256]))[0]?.n).toBe(1);
    await gateway.runtime.runPromise(
      AttachmentStore.use((store) =>
        store.stagePreview({
          workerId: gateway.workerId,
          journalId: "late-preview",
          threadId: thread.id,
          sha256: "089001a35679a33ef3db0ca350db9b9a2f0136e0e327577b04b3b98127470961",
          data: new TextEncoder().encode("late"),
          mimeType: "text/plain",
        }),
      ),
    );
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_blobs WHERE thread_id=$1", [thread.id]))[0]?.n,
    ).toBe(0);
    expect(
      (
        await query<CountRow>("SELECT count(*) AS n FROM blobs WHERE sha256=$1", [
          "089001a35679a33ef3db0ca350db9b9a2f0136e0e327577b04b3b98127470961",
        ])
      )[0]?.n,
    ).toBe(0);
  });

  test("retains an expired archive for its live fork and releases the source after the fork is deleted", async () => {
    await setRetention(1);
    const source = await createThread("fork source", "source history");
    await eventually(
      () => gateway.api.getThread({ threadId: source.id }),
      (result) => result.thread?.status === "idle",
    );

    const sourceTurns = await eventually(
      () =>
        query<{ id: string }>(
          "SELECT id FROM turns WHERE thread_id=$1 AND status='completed' ORDER BY ordinal DESC LIMIT 1",
          [source.id],
        ),
      (rows) => rows.length === 1,
    );

    const sourceTurn = sourceTurns[0]!.id;
    await seedPayload(source.id, sourceTurn);
    const dependent = (await gateway.api.createThread({ forkThreadId: source.id, forkAtTurnId: sourceTurn })).thread!;
    await eventually(
      () => gateway.api.getThread({ threadId: dependent.id }),
      (result) => result.thread?.status === "idle",
    );
    await archiveAndAge(source.id);

    const unloaded = await eventually(
      () =>
        query<{ status: string }>("SELECT status FROM worker_commands WHERE thread_id=$1 AND kind='unloadThread'", [
          source.id,
        ]),
      (rows) => rows[0]?.status === "completed",
    );

    expect(unloaded[0]?.status).toBe("completed");
    await prune();
    expect((await retentionRow(source.id))?.purged_at).toBeNull();

    const decodeTurnInput = Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Struct({ text: Schema.optional(Schema.String) })),
    );

    const readTurnInput = async (turnId: string) => {
      const raw = (await query<{ input: string }>("SELECT input FROM turns WHERE id=$1", [turnId]))[0]?.input ?? "{}";

      return decodeTurnInput(raw);
    };

    expect((await readTurnInput(sourceTurn)).text ?? "").toContain("source history");
    await gateway.api.deleteThread({ threadId: dependent.id });
    await waitUnloaded(dependent.id);
    await purgeUntilComplete(dependent.id);
    await purgeUntilComplete(source.id);
    expect(await query("SELECT 1 FROM thread_visuals WHERE thread_id=$1", [source.id])).toHaveLength(0);
    expect(await readTurnInput(sourceTurn)).toEqual({});

    const commands = await query<{ status: string; size: number }>(
      "SELECT status,octet_length(payload) AS size FROM worker_commands WHERE thread_id=$1",
      [source.id],
    );

    expect(commands.length).toBeGreaterThan(0);
    expect(commands.every((command) => command.status === "completed" && command.size === 0)).toBe(true);
  });

  test("purges the leaf before its parent and publishes only committed deletion ids", async () => {
    await setRetention(1);
    const parent = await createThread("retention parent");
    const leaf = await createThread("retention leaf", undefined, parent.id);
    await archiveAndAge(parent.id);
    await query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days') WHERE id=$1", [
      leaf.id,
    ]);
    const published: string[] = [];

    const notify = async (ids: readonly string[]) => {
      for (const id of ids) {
        // This uses a separate SQL execution; an uncommitted fence would still read as null.
        const committed = await retentionRow(id);
        expect(committed?.purged_at).toBeTruthy();
        expect(committed?.deleted_at).toBeTruthy();
        published.push(id);
      }
    };

    await prune(notify);
    expect(published).toEqual([leaf.id]);
    expect((await retentionRow(parent.id))?.purged_at).toBeNull();
    expect((await retentionRow(leaf.id))?.purged_at).toBeTruthy();
    await prune(notify);
    expect(published).toEqual([leaf.id, parent.id]);
    expect((await retentionRow(parent.id))?.purged_at).toBeTruthy();
    await prune(notify);
    expect(published).toEqual([leaf.id, parent.id]);
    await purgeUntilComplete(leaf.id);
    await purgeUntilComplete(parent.id);
  });

  test("purges payloads in 256-record batches across restart and rolls back atomically", async () => {
    await setRetention(1);
    const batch = await createThread("batch purge");
    await archiveAndAge(batch.id);
    await seedBatchEvents(batch.id);
    await seedBatchItems(batch.id);

    const beforeEvents = (
      await query<CountRow>("SELECT count(*) AS n FROM thread_events WHERE thread_id=$1", [batch.id])
    )[0]!.n;

    const items = async () =>
      (await query<CountRow>("SELECT count(*) AS n FROM thread_items WHERE thread_id=$1", [batch.id]))[0]!.n;

    const beforeItems = await items();

    await prune();
    expect((await retentionRow(batch.id))?.purged_at).toBeTruthy();
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_events WHERE thread_id=$1", [batch.id]))[0]?.n,
    ).toBe(beforeEvents - 256);
    expect(await items()).toBe(beforeItems);

    const storage = {
      db: gateway.db,
      secretsKey: gateway.secretsKey,
      workerId: gateway.workerId,
      workerCredential: gateway.workerCredential,
    };

    await gateway.close(true);
    gateway = await startTestGateway({ storage });
    await prune();
    expect(
      (await query<CountRow>("SELECT count(*) AS n FROM thread_events WHERE thread_id=$1", [batch.id]))[0]?.n,
    ).toBe(0);
    expect(await items()).toBe(beforeItems + beforeEvents - 2 * 256);
    expect((await retentionRow(batch.id))?.purge_completed_at).toBeNull();
    await prune();
    expect(await items()).toBe(0);
    await purgeUntilComplete(batch.id);
    expect((await retentionRow(batch.id))?.purge_completed_at).toBeTruthy();

    const rollback = await createThread("rollback purge");
    await archiveAndAge(rollback.id);

    const eventsBeforeRollback = await query("SELECT seq FROM thread_events WHERE thread_id=$1 ORDER BY seq", [
      rollback.id,
    ]);

    await due();
    await expect(
      gateway.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* pruneDatabase(gateway.userId);

              const rows = yield* sql<{ purged: number | boolean }>`SELECT purged_at IS NOT NULL AS purged
                FROM threads WHERE id=${rollback.id}`;

              expect(Boolean(rows[0]?.purged)).toBe(true);

              return yield* Effect.fail(new Error("crash before commit"));
            }),
          );
        }),
      ),
    ).rejects.toThrow("crash before commit");
    expect((await retentionRow(rollback.id))?.purged_at).toBeNull();
    expect((await retentionRow(rollback.id))?.deleted_at).toBeNull();
    expect(await query("SELECT seq FROM thread_events WHERE thread_id=$1 ORDER BY seq", [rollback.id])).toEqual(
      eventsBeforeRollback,
    );
    expect(
      Boolean(
        (
          await query<{ due: number | boolean }>(
            "SELECT next_run_at<=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now') AS due FROM database_maintenance WHERE owner_user_id=$1",
            [gateway.userId],
          )
        )[0]?.due,
      ),
    ).toBe(true);
    await purgeUntilComplete(rollback.id);
  }, 60_000);

  test("keeps the purged tombstone and ACKs a late worker event without recreating history or allowing restore", async () => {
    await setRetention(1);
    const thread = await createThread("late event");
    await gateway.api.setThreadArchived({ threadId: thread.id, archived: true });
    await waitUnloaded(thread.id);
    await query("UPDATE threads SET archived_at=strftime('%Y-%m-%dT%H:%M:%f000Z', 'now', '-2 days') WHERE id=$1", [
      thread.id,
    ]);
    await prune();
    const row = await retentionRow(thread.id);
    expect(row?.purged_at).toBeTruthy();
    expect(row?.deleted_at).toBeTruthy();

    const before = (
      await query<{ acked_seq: string }>("SELECT acked_seq FROM worker_journal_cursors WHERE thread_id=$1", [thread.id])
    )[0]!.acked_seq;

    const lateTurn = crypto.randomUUID();
    gateway.worker.emit(thread.id, lateTurn, {
      case: "itemStarted",
      value: {
        item: {
          itemId: "late-item",
          status: ItemStatus.IN_PROGRESS,
          content: { case: "agentMessage", value: { text: "late" } },
        },
      },
    });

    const acknowledged = await eventually(
      () =>
        query<{ acked_seq: string }>("SELECT acked_seq FROM worker_journal_cursors WHERE thread_id=$1", [thread.id]),
      (rows) => rows.length > 0 && BigInt(rows[0]!.acked_seq) > BigInt(before),
    );

    expect(BigInt(acknowledged[0]!.acked_seq)).toBeGreaterThan(BigInt(before));
    expect(await query("SELECT 1 FROM thread_events WHERE thread_id=$1", [thread.id])).toHaveLength(0);
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [thread.id])).toHaveLength(0);
    expect(await failure(gateway.api.restoreThread({ threadId: thread.id }))).toMatch(/purged|permanent/i);
    expect((await retentionRow(thread.id))?.purged_at).toBeTruthy();
    await purgeUntilComplete(thread.id);
  });

  test("archive cancels schedules preserving their prompt while delete cancels and clears them", async () => {
    for (const operation of ["archive", "delete"] as const) {
      const thread = await createThread(`concurrent ${operation}`);
      const schedule = await seedSchedule(thread.id);
      await query("UPDATE schedules SET prompt='writer committed' WHERE id=$1", [schedule]);

      const closing =
        operation === "archive"
          ? gateway.api.setThreadArchived({ threadId: thread.id, archived: true }, { timeoutMs: 5000 })
          : gateway.api.deleteThread({ threadId: thread.id }, { timeoutMs: 5000 });

      expect(await failure(closing)).toBe("");

      if (operation === "delete") await purgeUntilComplete(thread.id);

      const [closedSchedule] = await query<{ status: string; prompt: string }>(
        "SELECT status,prompt FROM schedules WHERE id=$1",
        [schedule],
      );

      expect(closedSchedule?.status).toBe("cancelled");
      expect(closedSchedule?.prompt).toBe(operation === "archive" ? "writer committed" : "");
    }
  }, 15_000);

  test("maintenance fences once without duplicate notifications and purges schedule prompts", async () => {
    await setRetention(1);
    const thread = await createThread("maintenance writer");
    const schedule = await seedSchedule(thread.id);
    await archiveAndAge(thread.id);
    await query("UPDATE schedules SET prompt='writer committed' WHERE id=$1", [schedule]);
    const published: string[] = [];

    const notify = async (ids: readonly string[]) => {
      published.push(...ids);
    };

    expect((await query<{ prompt: string }>("SELECT prompt FROM schedules WHERE id=$1", [schedule]))[0]?.prompt).toBe(
      "writer committed",
    );
    await prune(notify);
    expect(published).toEqual([thread.id]);
    expect((await retentionRow(thread.id))?.purge_completed_at).toBeTruthy();
    await prune(notify);
    expect(published).toEqual([thread.id]);
    expect((await query<{ prompt: string }>("SELECT prompt FROM schedules WHERE id=$1", [schedule]))[0]?.prompt).toBe(
      "",
    );
  }, 15_000);

  test("a fenced thread blocks direct schedule mutations outside the purge context", async () => {
    await setRetention(1);
    const thread = await createThread("purge locked schedule");
    const schedule = await seedSchedule(thread.id);
    await archiveAndAge(thread.id);
    await seedBatchEvents(thread.id);
    await prune();
    expect((await retentionRow(thread.id))?.purged_at).toBeTruthy();
    expect((await retentionRow(thread.id))?.purge_completed_at).toBeNull();
    await query("UPDATE schedules SET prompt='writer committed' WHERE id=$1", [schedule]);
    expect((await query<{ prompt: string }>("SELECT prompt FROM schedules WHERE id=$1", [schedule]))[0]?.prompt).toBe(
      "retained schedule",
    );
    await purgeUntilComplete(thread.id);
    expect((await query<{ prompt: string }>("SELECT prompt FROM schedules WHERE id=$1", [schedule]))[0]?.prompt).toBe(
      "",
    );
  }, 15_000);

  test("finishes an existing purge after auto-delete is disabled and retains the remaining archive", async () => {
    await setRetention(1);
    const started = await createThread("purge already started");
    await archiveAndAge(started.id);
    await seedBatchEvents(started.id);
    await prune();
    const fenced = await retentionRow(started.id);
    expect(fenced?.purged_at).toBeTruthy();
    expect(fenced?.purge_completed_at).toBeNull();
    await setRetention(0);
    const retained = await createThread("disabled archive");
    await archiveAndAge(retained.id);
    await purgeUntilComplete(started.id);
    expect((await retentionRow(started.id))?.purge_completed_at).toBeTruthy();
    expect(await query("SELECT 1 FROM thread_events WHERE thread_id=$1", [started.id])).toHaveLength(0);
    expect((await retentionRow(retained.id))?.purged_at).toBeNull();
    expect((await retentionRow(retained.id))?.deleted_at).toBeNull();
    expect((await gateway.api.getSettings({})).user?.threadRetention?.archivedThreadDays).toBe(0);
  });
});
