import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { purgedWorkerStorage } from "../../apps/gateway/src/store/worker-storage.ts";
import { pruneDatabase } from "../../apps/gateway/src/maintenance/prune.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, failure, startTestGateway, type ScriptedTestGateway } from "./support/gateway.ts";

const databases = dockerAvailable ? ["sqlite", "postgres"] : ["sqlite"];

describe.each(databases)("permanent thread deletion on %s", (database) => {
  let gateway: ScriptedTestGateway;
  let projectId: string;
  let workspaceId: string;

  const query = <T extends object = Record<string, string>>(sql: string, args: readonly unknown[] = []) =>
    gateway.core.linkedAgents.query<T>(sql, [...args]);

  const createThread = async (message?: string) => {
    const thread = (
      await gateway.api.createThread({
        projectId,
        workspaceId,
        provider: Provider.CODEX,
        ...(message && { initialMessage: message }),
      })
    ).thread!;

    if (message) {
      const completed = await eventually(
        () => query("SELECT id FROM turns WHERE thread_id=$1 AND status='completed' LIMIT 1", [thread.id]),
        (turns) => turns.length === 1,
      );

      expect(completed).toHaveLength(1);
    }

    await waitForIdle(thread.id);

    return thread.id;
  };

  const waitForIdle = async (id: string) => {
    const result = await eventually(
      () => gateway.api.getThread({ threadId: id }),
      (row) => row.thread?.status === "idle",
    );

    expect(result.thread?.status).toBe("idle");
  };

  const prune = async () => {
    await query("UPDATE database_maintenance SET next_run_at='2000-01-01T00:00:00.000000Z' WHERE owner_user_id=$1", [
      gateway.userId,
    ]);
    await gateway.runtime.runPromise(pruneDatabase(gateway.userId));
  };

  const row = async (thread: string) =>
    (
      await query<{ deleted_at: string | null; purged_at: string | null; purge_completed_at: string | null }>(
        "SELECT deleted_at,purged_at,purge_completed_at FROM threads WHERE id=$1",
        [thread],
      )
    )[0]!;

  const waitForUnload = async (thread: string) => {
    const complete = (rows: readonly { status: string }[]) =>
      rows.length > 0 && rows.every((r) => r.status === "completed");

    const commands = await eventually(
      () =>
        query<{ status: string }>("SELECT status FROM worker_commands WHERE thread_id=$1 AND kind='unloadThread'", [
          thread,
        ]),
      complete,
    );

    expect(complete(commands)).toBe(true);
  };

  const purge = async (thread: string) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if ((await row(thread)).purge_completed_at) return;
      await prune();
    }

    throw new Error("Deleted thread purge did not finish");
  };

  beforeAll(async () => {
    gateway = database === "sqlite" ? await startScriptedSqliteTestGateway() : await startTestGateway();
    projectId = (await gateway.api.createProject({ name: "Deleted thread retention" })).project!.id;
    workspaceId = (
      await gateway.api.createWorkspace({ projectId, workerId: gateway.workerId, rootPath: "/repo/deleted-retention" })
    ).workspace!.id;
  }, 60_000);
  afterAll(async () => gateway?.close());

  test("purge splits grants by executor and protects a session still bound in another thread's history", async () => {
    const deleted = await createThread("deleted");
    const live = await createThread("keep this thread");
    const shared = Bun.randomUUIDv7();
    const sourceWorker = Bun.randomUUIDv7();
    const sourceWorkspace = Bun.randomUUIDv7();
    await query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES ($1,$2,'source','unused')", [
      sourceWorker,
      gateway.userId,
    ]);
    await query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/old')", [
      sourceWorkspace,
      projectId,
      sourceWorker,
    ]);

    for (const thread of [deleted, live]) {
      await query(
        `INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_profile_id,
        source_session_id,target_provider,target_profile_id,target_session_id,state,through_seq,created_at)
        SELECT u.id,t.id,$2,'claude','acct',$3,'codex','native',t.provider_thread_id,'completed',0,'2000-01-01T00:00:00.000000Z'
        FROM threads t JOIN turns u ON u.thread_id=t.id WHERE t.id=$1`,
        [thread, Bun.randomUUIDv7(), shared],
      );
      const session = (await gateway.api.getThread({ threadId: thread })).thread!.providerThreadId;
      await query(
        `INSERT INTO thread_transfers(id,owner_user_id,thread_id,family,source_worker_id,target_worker_id,
        source_workspace_id,target_workspace_id,source_cwd,state,sessions)
        VALUES($2,$3,$1,$8,$4,$5,$6,$7,'/old','done',$9)`,
        [
          thread,
          Bun.randomUUIDv7(),
          gateway.userId,
          sourceWorker,
          gateway.workerId,
          sourceWorkspace,
          workspaceId,
          database === "sqlite" ? JSON.stringify([thread]) : `{${thread}}`,
          JSON.stringify([
            {
              threadId: thread,
              provider: "codex",
              providerThreadId: session,
              sourceProfileId: "",
              targetProfileId: "",
            },
          ]),
        ],
      );
    }

    const session = (await gateway.api.getThread({ threadId: deleted })).thread!.providerThreadId;
    await gateway.api.deleteThread({ threadId: deleted });
    await waitForUnload(deleted);
    await purge(deleted);

    const scopes = (worker: string, completed: string[]) =>
      gateway.runtime.runPromise(purgedWorkerStorage(gateway.userId, worker, completed));

    expect((await scopes(sourceWorker, [])).find((g) => g.threadId === deleted)).toEqual({
      threadId: deleted,
      provider: Provider.CLAUDE,
      providerProfileId: "acct",
      providerThreadIds: [],
    });
    expect((await scopes(gateway.workerId, [])).find((g) => g.threadId === deleted)).toEqual({
      threadId: deleted,
      provider: Provider.CODEX,
      providerProfileId: "native",
      providerThreadIds: [session],
    });
  });

  test("delete rejects restore before maintenance and purges history with archive retention disabled", async () => {
    const beforeActivity = database === "sqlite" ? (await gateway.api.getOwnerActivity({})).totals : undefined;
    const thread = await createThread("history to purge");
    const recordedActivity = beforeActivity ? (await gateway.api.getOwnerActivity({})).totals : undefined;

    if (beforeActivity) {
      expect(recordedActivity).toMatchObject({
        threads: beforeActivity.threads + 1n,
        turns: beforeActivity.turns + 1n,
        messages: beforeActivity.messages + 1n,
        agents: 1n,
      });
    }

    expect((await gateway.api.getSettings({})).user?.threadRetention?.archivedThreadDays).toBe(0);
    expect(await query("SELECT 1 FROM thread_events WHERE thread_id=$1", [thread])).not.toHaveLength(0);
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [thread])).not.toHaveLength(0);

    await gateway.api.deleteThread({ threadId: thread });
    const before = await row(thread);
    expect(before.deleted_at).toBeTruthy();
    expect(before.purged_at).toBeNull();
    expect(await failure(gateway.api.restoreThread({ threadId: thread }))).toContain("permanently deleted");
    await waitForUnload(thread);
    await purge(thread);
    expect((await row(thread)).deleted_at).toEqual(before.deleted_at);
    expect(await query("SELECT 1 FROM thread_events WHERE thread_id=$1", [thread])).toHaveLength(0);
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [thread])).toHaveLength(0);
    expect(await failure(gateway.api.restoreThread({ threadId: thread }))).toContain("permanently deleted");

    if (recordedActivity) expect((await gateway.api.getOwnerActivity({})).totals).toEqual(recordedActivity);
  });

  test("a retained archived fork keeps source history until the fork is deleted", async () => {
    const source = await createThread("fork history");

    const [turn] = await query<{ id: string }>(
      "SELECT id FROM turns WHERE thread_id=$1 AND status='completed' ORDER BY ordinal DESC LIMIT 1",
      [source],
    );

    const fork = (await gateway.api.createThread({ forkThreadId: source, forkAtTurnId: turn!.id })).thread!.id;
    await waitForIdle(fork);
    await gateway.api.setThreadArchived({ threadId: fork, archived: true });
    await gateway.api.deleteThread({ threadId: source });
    await waitForUnload(source);

    await prune();
    expect((await row(source)).purged_at).toBeNull();
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [source])).not.toHaveLength(0);
    expect((await gateway.api.setThreadArchived({ threadId: fork, archived: false })).thread?.status).toBe("idle");

    await gateway.api.deleteThread({ threadId: fork });
    await waitForUnload(fork);
    await purge(fork);
    await purge(source);
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [source])).toHaveLength(0);
  });

  test("Delete purges stale history in its first batch when there is no worker to unload", async () => {
    const thread = Bun.randomUUIDv7();
    await query(
      `INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
       VALUES($1,$1,$2,$3,'main','gateway','openai','idle')`,
      [thread, projectId, gateway.userId],
    );
    await query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
      VALUES($1,'closed-process','background_task','in_progress','{}',1,1)`,
      [thread],
    );
    await gateway.api.deleteThread({ threadId: thread });
    expect((await row(thread)).purged_at).toBeTruthy();
    expect(await query("SELECT 1 FROM thread_items WHERE thread_id=$1", [thread])).toHaveLength(0);
  });
});
