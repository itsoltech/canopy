import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayStore, SettingsStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { inactiveArchiveCandidates } from "../../apps/gateway/src/store/thread-inactivity-archive.ts";
import { startTestGateway, type TestGateway } from "./support/gateway.ts";

interface Placement {
  ownerId: string;
  workerId: string;
  projectId: string;
  workspaceId: string;
}

describe.skipIf(!dockerAvailable)("inactivity archive", () => {
  let gateway: TestGateway;
  let primary: Placement;

  const sql = <A, E>(use: (db: SqlClient.SqlClient) => Effect.Effect<A, E>) =>
    gateway.runtime.runPromise(SqlClient.SqlClient.use(use));

  const placement = (ownerId: string, workerId: string) =>
    gateway.runtime.runPromise(
      GatewayStore.use((store) =>
        Effect.gen(function* () {
          const project = yield* store.createProject(ownerId, "Inactivity archive");

          const workspace = yield* store.createWorkspace({
            projectId: project.id,
            workerId,
            rootPath: "/repo",
            label: "",
          });

          return { ownerId, workerId, projectId: project.id, workspaceId: workspace.id };
        }),
      ),
    );

  const idleThread = async (title: string, target = primary, parentId: string | null = null) => {
    const id = Bun.randomUUIDv7();
    await sql(
      (db) => db`INSERT INTO threads (id, owner_user_id, project_id, workspace_id, worker_id, root_thread_id,
        parent_thread_id, depth, kind, runtime, provider, provider_thread_id, cwd, title, status, created_at, updated_at)
      VALUES (${id}::uuid, ${target.ownerId}::uuid, ${target.projectId}::uuid, ${target.workspaceId}::uuid,
        ${target.workerId}::uuid, ${parentId ?? id}::uuid, ${parentId}::uuid, ${parentId ? 1 : 0},
        ${parentId ? "side" : "main"}, 'worker', 'codex', ${`codex-${id}`}, '/repo', ${title}, 'idle',
        now() - interval '30 days', now() - interval '30 days')`,
    );

    return id;
  };

  const settings = async () => (await gateway.api.getSettings({})).user!;

  const setDays = async (inactiveThreadDays: number) =>
    gateway.api.updateUserSettings({
      expectedVersion: (await settings()).version,
      threadAutoArchive: { inactiveThreadDays },
    });

  const ageSetting = (owner = gateway.userId) =>
    sql(
      (db) => db`UPDATE user_settings SET inactivity_archive_changed_at = now() - interval '30 days'
        WHERE user_id = ${owner}::uuid`,
    );

  const candidates = async (owner = gateway.userId) =>
    (await sql((db) => inactiveArchiveCandidates(db, owner))).map(({ id }) => id).sort();

  const archive = (id: string) =>
    gateway.runtime.runPromise(
      GatewayStore.use((store) => store.setThreadArchived(gateway.userId, id, true, "inactivity")),
    );

  const thread = async (id: string) => (await gateway.api.getThread({ threadId: id })).thread!;

  beforeEach(async () => {
    gateway = await startTestGateway();
    primary = await placement(gateway.userId, gateway.workerId);
  }, 60_000);

  afterEach(async () => {
    await gateway?.close();
  }, 30_000);

  test("owners opt in independently and only a changed duration restarts the grace period", async () => {
    const local = await idleThread("Local thread");

    const foreign = await gateway.runtime.runPromise(
      GatewayStore.use((store) =>
        Effect.gen(function* () {
          const ownerId = yield* store.ensureUser("other-archive@example.test", "Other owner");
          const worker = yield* store.addWorker({ name: "Other worker", ownerUserId: ownerId });

          return { ownerId, workerId: worker.workerId };
        }),
      ),
    );

    const other = await idleThread("Other owner's thread", await placement(foreign.ownerId, foreign.workerId));

    expect((await settings()).threadAutoArchive?.inactiveThreadDays).toBe(0);
    expect(await candidates()).toEqual([]);
    expect(await archive(local)).toEqual({ ids: [], commands: [] });
    expect((await setDays(7)).settings?.threadAutoArchive?.inactiveThreadDays).toBe(7);
    expect(await candidates()).toEqual([]);
    expect(await archive(local)).toEqual({ ids: [], commands: [] });

    await ageSetting();
    expect(await candidates()).toEqual([local]);
    expect(await candidates(foreign.ownerId)).toEqual([]);
    await gateway.runtime.runPromise(
      SettingsStore.use((store) =>
        store.updateUser({
          userId: foreign.ownerId,
          expectedVersion: 0n,
          threadAutoArchive: create(ui.ThreadAutoArchiveSettingsSchema, { inactiveThreadDays: 7 }),
        }),
      ),
    );
    await ageSetting(foreign.ownerId);
    expect(await candidates(foreign.ownerId)).toEqual([other]);
    expect(await candidates()).toEqual([local]);
    expect(await archive(other)).toEqual({ ids: [], commands: [] });

    await setDays(7);
    expect(await candidates()).toEqual([local]);
    await gateway.api.updateUserSettings({
      expectedVersion: (await settings()).version,
      general: { confirmUnpin: true },
    });
    expect(await candidates()).toEqual([local]);

    await setDays(3);
    expect(await candidates()).toEqual([]);
    expect(await archive(local)).toEqual({ ids: [], commands: [] });

    await ageSetting();
    expect(await candidates()).toEqual([local]);
    await setDays(0);
    expect(await candidates()).toEqual([]);
    expect(await candidates(foreign.ownerId)).toEqual([other]);
    expect(await archive(local)).toEqual({ ids: [], commands: [] });
  });

  test("rechecks queued work on a child and archives the idle family once per inactivity period", async () => {
    const parent = await idleThread("Parent");
    const child = await idleThread("Side thread", primary, parent);
    const deletedChild = await idleThread("Deleted side thread", primary, parent);
    const turnId = Bun.randomUUIDv7();
    await gateway.api.deleteThread({ threadId: deletedChild });
    await setDays(7);
    await ageSetting();
    expect(await candidates()).toEqual([parent]);

    await sql(
      (
        db,
      ) => db`INSERT INTO turns (id, thread_id, ordinal, status, trigger, author_user_id, client_request_id, input, queued_at)
        VALUES (${turnId}::uuid, ${child}::uuid, 1, 'queued', 'user', ${gateway.userId}::uuid, ${turnId},
          '{"text":"Queued work"}'::jsonb, now() - interval '30 days')`,
    );
    expect(await candidates()).toEqual([]);
    expect(await archive(parent)).toEqual({ ids: [], commands: [] });
    expect((await thread(parent)).status).toBe("idle");
    expect((await thread(child)).status).toBe("idle");
    expect(await sql((db) => db`SELECT status FROM turns WHERE id = ${turnId}::uuid`)).toEqual([{ status: "queued" }]);

    await sql((db) => db`UPDATE turns SET status = 'cancelled', completed_at = queued_at WHERE id = ${turnId}::uuid`);
    expect(await candidates()).toEqual([parent]);
    const archived = await archive(parent);
    const family = [parent, child].sort();
    expect(archived.ids.sort()).toEqual(family);
    expect((await thread(parent)).archivedBy).toBe("inactivity");
    expect(await thread(child)).toMatchObject({ archivedBy: "cascade", archivedByThreadId: parent });
    expect(await candidates()).toEqual([]);
    await expect(gateway.api.restoreThread({ threadId: deletedChild })).rejects.toThrow(
      "unarchive the parent thread first",
    );

    expect(await archive(parent)).toEqual({ ids: [], commands: [] });

    const outbox = await sql(
      (db) => db<{ thread_id: string }>`SELECT thread_id FROM worker_commands
        WHERE thread_id = ANY(${family}::uuid[]) AND kind = 'unloadThread'`,
    );

    expect(outbox.map(({ thread_id }) => thread_id).sort()).toEqual(family);

    await gateway.api.setThreadArchived({ threadId: parent, archived: false });
    expect((await thread(parent)).status).toBe("idle");
    expect((await thread(child)).status).toBe("idle");
    expect(await candidates()).toEqual([]);
    expect(await archive(parent)).toEqual({ ids: [], commands: [] });

    await sql(
      (db) => db`UPDATE threads SET inactivity_archive_reopened_at = now() - interval '30 days'
        WHERE id = ANY(${family}::uuid[]) AND inactivity_archive_reopened_at IS NOT NULL`,
    );
    expect(await candidates()).toEqual([parent]);
    expect((await archive(parent)).ids.sort()).toEqual(family);
  });

  test("an attached side thread on another computer protects its local parent", async () => {
    const parent = await idleThread("Parent");
    const callId = Bun.randomUUIDv7();
    await setDays(7);
    await ageSetting();
    expect(await candidates()).toEqual([parent]);

    await sql(
      (db) => db`INSERT INTO computer_agent_calls
        (owner_user_id, peer_node_id, call_id, direction, actor_id, actor_kind,
         target_id, target_kind, operation, hops, parent_link)
        VALUES (${gateway.userId}::uuid, 'peer-fixture', ${callId}::uuid, 'outgoing', ${parent}::uuid, 'thread',
          ${Bun.randomUUIDv7()}::uuid, 'thread', 'spawn', 1, true)`,
    );
    expect(await candidates()).toEqual([]);
    expect(await archive(parent)).toEqual({ ids: [], commands: [] });
  });

  test("recent event recording and turn completion each restart an idle thread's timer", async () => {
    const quiet = await idleThread("No recent activity");
    const withEvent = await idleThread("Recently recorded event");
    const withTurn = await idleThread("Recently finished turn");
    const turnId = Bun.randomUUIDv7();
    await setDays(7);
    await ageSetting();

    await sql(
      (db) => db`INSERT INTO thread_events (thread_id, seq, event_id, origin, kind, payload, occurred_at, recorded_at)
        VALUES (${withEvent}::uuid, 1, ${Bun.randomUUIDv7()}::uuid, 'worker', 'notice', '{}'::jsonb,
          now() - interval '30 days', now())`,
    );
    await sql((db) => db`UPDATE threads SET last_seq = 1 WHERE id = ${withEvent}::uuid`);
    await sql(
      (
        db,
      ) => db`INSERT INTO turns (id, thread_id, ordinal, status, trigger, author_user_id, input, queued_at, completed_at)
        VALUES (${turnId}::uuid, ${withTurn}::uuid, 1, 'cancelled', 'user', ${gateway.userId}::uuid,
          '{"text":"Cancelled work"}'::jsonb, now() - interval '30 days', now())`,
    );
    expect(await candidates()).toEqual([quiet]);

    await sql((db) => db`UPDATE thread_events SET recorded_at = occurred_at WHERE thread_id = ${withEvent}::uuid`);
    expect(await candidates()).toEqual([quiet, withEvent].sort());

    await sql((db) => db`UPDATE turns SET completed_at = queued_at WHERE id = ${turnId}::uuid`);
    expect(await candidates()).toEqual([quiet, withEvent, withTurn].sort());
  });
});
