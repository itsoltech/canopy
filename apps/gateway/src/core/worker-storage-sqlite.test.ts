import { join } from "node:path";
import { test, expect } from "bun:test";
import { Provider } from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { purgedWorkerStorage, type StorageCursor } from "../store/worker-storage.ts";

test("worker cleanup keeps live sessions on the original executor across an owner boundary and transfer", async () => {
  const file = join(tempDir("canopy-cleanup-scopes-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });

  const owner = Bun.randomUUIDv7(),
    other = Bun.randomUUIDv7(),
    before = Bun.randomUUIDv7(),
    after = Bun.randomUUIDv7();

  const expired = Bun.randomUUIDv7(),
    live = Bun.randomUUIDv7();

  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      for (const id of [owner, other])
        yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${id},${id},'User','user')`;

      for (const id of [before, after])
        yield* sql`INSERT INTO workers (id,name,credential_hash) VALUES (${id},'Worker',${id})`;

      expect((yield* purgedWorkerStorage(owner, before)).scopes).toEqual([]);

      for (const [thread, user] of [
        [expired, owner],
        [live, other],
      ] as const) {
        const project = Bun.randomUUIDv7(),
          source = Bun.randomUUIDv7(),
          target = Bun.randomUUIDv7(),
          turn = Bun.randomUUIDv7();

        yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES (${project},${user},'Project','p')`;
        yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path)
        VALUES(${source},${project},${before},'/old'),(${target},${project},${after},'/new')`;
        yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,provider_thread_id,worker_id,workspace_id,cwd)
        VALUES (${thread},${thread},${project},${user},'main','worker','codex',${thread},${after},${target},'/new')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,queued_at)
        VALUES (${turn},${thread},1,'user',${user},'{}','2026-01-01T00:00:00.000000Z')`;
        yield* sql`INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_profile_id,source_session_id,
        target_provider,target_profile_id,target_session_id,state,through_seq,created_at)
        VALUES (${turn},${thread},${Bun.randomUUIDv7()},'claude','acct','shared','codex','native',${thread},'completed',0,'2026-02-01T00:00:00.000000Z')`;
        yield* sql`INSERT INTO thread_transfers(id,owner_user_id,thread_id,family,source_worker_id,target_worker_id,source_workspace_id,target_workspace_id,
        source_cwd,state,sessions,created_at) VALUES (${Bun.randomUUIDv7()},${user},${thread},json_array(${thread}),${before},${after},${source},${target},
        '/old','done',json_array(json_object('threadId',${thread},'provider','codex','providerThreadId',${thread},'sourceProfileId','','targetProfileId','')),
        '2026-03-01T00:00:00.000000Z')`;
      }

      yield* sql`UPDATE threads SET deleted_at='2026-04-01T00:00:00.000000Z',purged_at='2026-05-01T00:00:00.000000Z',
      purge_completed_at='2026-05-01T00:00:00.000000Z' WHERE id=${expired}`;
      const first = yield* purgedWorkerStorage(owner, before);
      expect(first.scopes).toEqual([
        {
          threadId: expired,
          provider: Provider.CLAUDE,
          providerProfileId: "acct",
          providerThreadIds: [],
        },
      ]);

      const oldGrant = yield* purgedWorkerStorage(owner, before, {
        cursor: first.cursor,
        ready: first.remaining,
      });

      const newGrant = yield* purgedWorkerStorage(owner, after);
      expect(oldGrant.scopes).toEqual([
        { threadId: expired, provider: Provider.CODEX, providerProfileId: "native", providerThreadIds: [expired] },
      ]);
      expect(newGrant.scopes).toEqual(oldGrant.scopes);
      expect((yield* purgedWorkerStorage(other, after)).scopes).toEqual([]);
      expect((yield* purgedWorkerStorage(owner, before, { supportsSwitch: false })).scopes).toEqual([]);
    }).pipe(Effect.provide(sqliteLayer(file, { existing: true }))),
  );
});

test("worker cleanup advances past ties and recovers a backdated purge without replaying on every heartbeat", async () => {
  const file = join(tempDir("canopy-cleanup-cursor-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });
  const owner = Bun.randomUUIDv7();
  const worker = Bun.randomUUIDv7();
  const project = Bun.randomUUIDv7();
  const workspace = Bun.randomUUIDv7();
  const ids = Array.from({ length: 68 }, () => Bun.randomUUIDv7()).sort();
  // SAFETY: Both positions are inside the fixed set of 68 threads.
  const late = ids[61]!;
  const backdated = ids[67]!;
  const first = ids.filter((id) => id !== late && id !== backdated);

  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${owner},${owner},'User','user')`;
      yield* sql`INSERT INTO workers (id,name,credential_hash) VALUES (${worker},'Worker',${worker})`;
      yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES (${project},${owner},'Project','p')`;
      yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path)
        VALUES(${workspace},${project},${worker},'/repo')`;
      yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,worker_id,
        workspace_id,cwd,deleted_at,purged_at,purge_completed_at)
        SELECT value,value,${project},${owner},'main','worker','codex',${worker},${workspace},'/repo',
          '2026-04-01T00:00:00.000000Z','2026-04-02T00:00:00.000000Z',
          CASE WHEN value NOT IN (${late},${backdated}) THEN '2026-05-01T00:00:00.000001Z' END
        FROM json_each(${JSON.stringify(ids)})`;

      let cursor: StorageCursor = { recent: [] };

      const read = () =>
        purgedWorkerStorage(owner, worker, { cursor }).pipe(
          Effect.map((page) => {
            cursor = page.cursor;

            return page.scopes.map((scope) => scope.threadId);
          }),
        );

      expect(yield* read()).toEqual(first.slice(0, 32));
      expect(yield* read()).toEqual(first.slice(32, 64));
      expect(yield* read()).toEqual(first.slice(64));
      expect(yield* read()).toEqual([]);

      yield* sql`UPDATE threads SET purge_completed_at='2026-05-01T00:00:00.000001Z' WHERE id=${late}`;
      expect(yield* read()).toEqual([late]);
      expect(yield* read()).toEqual([]);

      yield* sql`UPDATE threads SET purge_completed_at='2026-05-01T00:00:00.000000Z' WHERE id=${backdated}`;
      const replay = [...(yield* read()), ...(yield* read()), ...(yield* read())];
      expect(replay.sort()).toEqual(ids);
      expect(yield* read()).toEqual([]);
      expect(yield* read()).toEqual([]);
    }).pipe(Effect.provide(sqliteLayer(file, { existing: true }))),
  );
});
