import { join } from "node:path";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer, withSqliteContext } from "../src/sqlite-client/index.ts";
import { createSqliteSchema } from "../src/sqlite-schema/index.ts";

const directory = tempDir("canopy-thread-invariants-");
const id = () => crypto.randomUUID();

function worker(db: Database, project: string) {
  const workerId = id();
  const workspace = id();
  db.query("INSERT INTO workers(id,name,credential_hash) VALUES(?,'Worker',?)").run(workerId, workerId);
  db.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(?,?,?,'/repo')").run(
    workspace,
    project,
    workerId,
  );

  return { workerId, workspace };
}

function world(path: string) {
  using db = new Database(path, { create: true });
  createSqliteSchema(db);
  const owner = id();
  const project = id();
  const thread = id();
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?,'User','user')").run(owner, owner);
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Test','p')").run(project, owner);
  const source = worker(db, project);
  db.query(`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,worker_id,workspace_id,cwd)
    VALUES(?,?,?,?,'main','worker','codex',?,?,'/repo')`).run(
    thread,
    thread,
    project,
    owner,
    source.workerId,
    source.workspace,
  );

  return { owner, thread, project, source };
}

test("a prepared transfer can change placement only for the authorized destination", async () => {
  const path = join(directory, "transfer.sqlite");
  const { owner, thread, project, source } = world(path);
  const transfer = id();
  using db = new Database(path, { readwrite: true });
  createSqliteSchema(db);
  const target = worker(db, project);
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO thread_transfers(owner_user_id,id,thread_id,family,source_worker_id,target_worker_id,
      source_workspace_id,target_workspace_id,source_cwd,target_cwd,state)
      VALUES(${owner},${transfer},${thread},${JSON.stringify([thread])},${source.workerId},${target.workerId},
        ${source.workspace},${target.workspace},'/repo','/repo','prepared')`;
        yield* sql`UPDATE threads SET transfer_pending_id=${transfer} WHERE id=${thread}`;

        const turn = yield* Effect.flip(sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES(${id()},${thread},1,'user',${owner},'{}')`);

        expect(turn.reason.cause).toHaveProperty(
          "message",
          "This thread is moving to another worker. Try again in a moment.",
        );

        const move = (
          cwd: string,
        ) => sql`UPDATE threads SET worker_id=${target.workerId}, workspace_id=${target.workspace},
      cwd=${cwd},transfer_pending_id=NULL WHERE id=${thread}`;

        expect((yield* Effect.flip(move("/repo"))).reason.cause).toHaveProperty(
          "message",
          "thread placement and lineage are immutable",
        );

        const wrong = yield* Effect.flip(
          withSqliteContext(sql, "canopy.thread_transfer", transfer, move("/different")),
        );

        expect(wrong.reason.cause).toHaveProperty("message", "thread placement and lineage are immutable");
        yield* withSqliteContext(sql, "canopy.thread_transfer", transfer, move("/repo"));
        expect(yield* sql`SELECT worker_id,transfer_pending_id FROM threads WHERE id=${thread}`.values).toEqual([
          [target.workerId, null],
        ]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("a staged provider switch requires the worker's successful result and a scoped grant before its turn starts", async () => {
  const path = join(directory, "provider.sqlite");
  const { owner, thread, source } = world(path);
  const turn = id();
  const command = id();
  const expiry = "2026-12-01T10:00:00.000000Z";
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`UPDATE threads SET provider_thread_id='old-session' WHERE id=${thread}`;

        const binding = {
          sourceBindingId: "",
          provider: "claude",
          profileId: "native",
          sourceProvider: "codex",
          sourceProfileId: "native",
          sourceSessionId: "old-session",
        };

        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,provider_switch)
      VALUES(${turn},${thread},1,'user',${owner},'{}',${JSON.stringify(binding)})`;
        yield* sql`INSERT INTO thread_provider_switches(id,thread_id,command_id,source_provider,source_session_id,target_provider,
      target_session_id,through_seq,state) VALUES(${turn},${thread},${command},'codex','old-session','claude','new-session',0,'completed')`;
        yield* sql`INSERT INTO worker_commands(id,worker_id,thread_id,turn_id,kind,payload,status,expires_at,result)
      VALUES(${command},${source.workerId},${thread},${turn},'prepareThreadProvider',x'','completed',${expiry},
        '{"ok":false,"preparedThreadProvider":{"providerThreadId":"new-session"}}')`;
        const approve = sql`UPDATE threads SET provider='claude',provider_binding_id=${turn},provider_thread_id='new-session' WHERE id=${thread}`;
        const allow = withSqliteContext(sql, "canopy.thread_provider_switch", turn, approve);
        const invalid = yield* Effect.flip(allow);
        expect(invalid.reason.cause).toHaveProperty(
          "message",
          "thread placement and lineage are immutable outside an approved provider switch",
        );
        yield* sql`UPDATE worker_commands SET result='{"ok":true,"preparedThreadProvider":{"providerThreadId":"new-session"}}' WHERE id=${command}`;
        yield* allow;

        const start = sql`INSERT INTO worker_commands(id,worker_id,thread_id,turn_id,kind,payload,expires_at)
      VALUES(${id()},${source.workerId},${thread},${turn},'startTurn',x'',${expiry})`;

        expect((yield* Effect.flip(start)).reason.cause).toHaveProperty(
          "message",
          "This turn requires its prepared provider session and context.",
        );
        yield* withSqliteContext(sql, "canopy.provider_switch_start", turn, start);
        expect(
          yield* sql`SELECT provider,provider_profile_id,provider_session_id FROM turns WHERE id=${turn}`.values,
        ).toEqual([["claude", "native", "new-session"]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("manual root savepoints publish one durable revision only after the outer release", async () => {
  const path = join(directory, "manual-savepoint.sqlite");
  const { thread } = world(path);
  const changes = "SELECT revision FROM computer_thread_changes WHERE thread_id=? AND entity_kind='threads'";
  using disk = new Database(path, { readonly: true });
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO thread_replication_sources VALUES(${thread})`;
        yield* sql`CREATE TABLE check_owner(owner TEXT REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED)`;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* sql.reserve;

            const run = (stmt: string, params: readonly unknown[] = []) =>
              conn.executeUnprepared(stmt, params, undefined);

            yield* run("SAVEPOINT 'Root;one'");
            yield* run("UPDATE threads SET title='retained' WHERE id=? RETURNING title", [thread]);
            yield* run('SAVEPOINT /* comment */ "root;ONE"');
            yield* run("UPDATE threads SET title='discard' WHERE id=?", [thread]);
            yield* run("ROLLBACK TRANSACTION TO SAVEPOINT [root;one]");
            yield* run('RELEASE SAVEPOINT "root;one"');
            expect(yield* run(changes, [thread])).toEqual([]);
            expect(disk.query(changes).all(thread)).toEqual([]);
            yield* run("SAVEPOINT before_invalid_owner");
            yield* run("INSERT INTO check_owner VALUES ('missing')");
            const failed = yield* Effect.flip(run("RELEASE [ROOT;one]"));
            expect(failed.reason._tag).toBe("ConstraintError");
            // Undoing a failed commit's flush restores the pending revision along with the savepoint.
            yield* run("ROLLBACK TO before_invalid_owner");
            expect(yield* run(changes, [thread])).toEqual([]);
            yield* run("RELEASE [ROOT;one]");
          }),
        );
        expect(disk.query(changes).all(thread)).toHaveLength(1);
        expect(disk.query("SELECT title FROM threads WHERE id=?").values(thread)).toEqual([["retained"]]);
        expect(yield* sql`UPDATE threads SET title='standalone' WHERE id=${thread} RETURNING title`.values).toEqual([
          ["standalone"],
        ]);
        expect(disk.query(changes).all(thread)).toHaveLength(2);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("forks use the latest visible completed source turn and respect its owner and pending rewind", async () => {
  const path = join(directory, "fork.sqlite");
  const { owner, thread, project, source } = world(path);

  const turn = id(),
    rewind = id(),
    other = id();

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${other},${other},'User','user')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,first_seq,last_seq)
      VALUES(${turn},${thread},1,'user',${owner},'{}','completed',1,2),(${id()},${thread},2,'user',${owner},'{}','failed',3,4)`;

        const fork = (
          target: string,
          recipient: string,
        ) => sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,worker_id,workspace_id,cwd,fork_source_thread_id)
      VALUES(${target},${target},${project},${recipient},'main','worker','codex',${source.workerId},${source.workspace},'/repo',${thread})`;

        const invalid = yield* Effect.flip(fork(id(), other));
        expect(invalid.reason.cause).toHaveProperty(
          "message",
          "a forked main thread must share project, owner and worker with its source",
        );
        const target = id();
        yield* fork(target, owner);
        expect(yield* sql`SELECT fork_after_turn_id FROM threads WHERE id=${target}`.values).toEqual([[turn]]);
        yield* sql`INSERT INTO thread_rewinds(id,thread_id,owner_user_id,turn_id,client_request_id,source_provider_thread_id,command_id)
      VALUES(${rewind},${thread},${owner},${turn},'rewind','original',${id()})`;
        yield* sql`UPDATE threads SET rewind_pending_id=${rewind} WHERE id=${thread}`;
        expect((yield* Effect.flip(fork(id(), owner))).reason.cause).toHaveProperty(
          "message",
          "Wait for the thread to finish rewinding.",
        );
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("rewind binding replacement checks the issuing generation and the worker's durable receipt", async () => {
  const path = join(directory, "rewind.sqlite");
  const { owner, thread, source } = world(path);

  const turn = id(),
    command = id(),
    rewind = id();

  const old = { provider: "codex", profileId: "native", generation: "" };
  const replacement = { provider: "claude", profileId: "native", generation: command };

  const receipt = (binding: string) =>
    JSON.stringify({ ok: true, rewind: { providerThreadId: "after", providerBindingId: binding } });

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`UPDATE threads SET provider_thread_id='before' WHERE id=${thread}`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,author_user_id,input,status,first_seq,last_seq)
      VALUES(${turn},${thread},1,'user',${owner},'{}','completed',1,2)`;
        yield* sql`INSERT INTO thread_rewinds(id,thread_id,owner_user_id,turn_id,client_request_id,status,source_provider_thread_id,
       replacement_provider_thread_id,command_id,source_binding,replacement_binding)
       VALUES(${rewind},${thread},${owner},${turn},'rewind','completed','before','after',${command},
       ${JSON.stringify({ ...old, generation: id() })},${JSON.stringify(replacement)})`;
        yield* sql`UPDATE threads SET rewind_pending_id=${rewind} WHERE id=${thread}`;
        yield* sql`INSERT INTO worker_commands(id,worker_id,thread_id,turn_id,kind,payload,status,expires_at,result)
      VALUES(${command},${source.workerId},${thread},${turn},'rewindThread',x'','completed','2026-03-10T12:20:00.000000Z',${receipt(command)})`;

        const bind = withSqliteContext(
          sql,
          "canopy.thread_rewind_binding",
          rewind,
          sql`UPDATE threads SET provider='claude',provider_binding_id=${command},provider_thread_id='after',rewind_pending_id=NULL WHERE id=${thread}`,
        );

        const rejected = "thread placement and lineage are immutable outside an approved provider switch";
        expect((yield* Effect.flip(bind)).reason.cause).toHaveProperty("message", rejected);
        yield* sql`UPDATE thread_rewinds SET source_binding=${JSON.stringify(old)} WHERE id=${rewind}`;
        yield* sql`UPDATE worker_commands SET result=${receipt(id())} WHERE id=${command}`;
        expect((yield* Effect.flip(bind)).reason.cause).toHaveProperty("message", rejected);
        yield* sql`UPDATE worker_commands SET result=${receipt(command)} WHERE id=${command}`;
        yield* bind;
        expect(
          yield* sql`SELECT provider_thread_id,provider_binding_id,rewind_pending_id FROM threads WHERE id=${thread}`
            .values,
        ).toEqual([["after", command, null]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("worktree cleanup fences cross-workspace branch users and releases admission with its transaction", async () => {
  const path = join(directory, "worktree.sqlite");
  const { owner, project, source } = world(path);
  const candidate = id();
  const linked = id();
  const alternateProject = id();
  const alternateWorkspace = id();
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${alternateProject},${owner},'Second','second')`;
        yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path)
      VALUES(${alternateWorkspace},${alternateProject},${source.workerId},'/elsewhere')`;
        yield* sql`INSERT INTO worktrees(id,owner_user_id,project_id,workspace_id,worker_id,repo_root,path,branch,base_ref)
      VALUES(${candidate},${owner},${project},${source.workspace},${source.workerId},'/repo','/repo/work','release','main'),
      (${linked},${owner},${alternateProject},${alternateWorkspace},${source.workerId},'/repo','/elsewhere/work','my-work','refs/remotes/origin/release')`;

        const create = (
          thread: string,
        ) => sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,worker_id,workspace_id,worktree_id,cwd)
      VALUES(${thread},${thread},${alternateProject},${owner},'main','worker','codex',${source.workerId},${alternateWorkspace},${linked},'/elsewhere/work')`;

        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE worktrees SET removal_token=${id()},branch_cleanup_authorized=1 WHERE id=${candidate}`;
            const denied = yield* Effect.flip(create(id()));
            expect(denied.reason.cause).toHaveProperty(
              "message",
              "Worktree cleanup is in progress. Wait for it to finish, then retry.",
            );
            yield* sql`UPDATE worktrees SET removal_token=NULL,branch_cleanup_authorized=0 WHERE id=${candidate}`;
          }),
        );
        const thread = id();
        yield* create(thread);
        expect(
          yield* sql`SELECT 1 FROM worktree_branch_usage WHERE worktree_id=${candidate} AND thread_id=${thread}`.values,
        ).toEqual([[1]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});
