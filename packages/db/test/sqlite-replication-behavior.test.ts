import { upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { statSync } from "node:fs";
import { tempDir } from "@canopy/testing";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createSqliteImportTables, finishSqliteImportSchema } from "../src/sqlite-schema/index.ts";
import { sqliteLayer } from "../src/sqlite-client/index.ts";

const directory = tempDir("canopy-replication-");
const at = "2026-03-10T12:20:00.000000Z";

function family(path: string) {
  using db = new Database(path, { create: true });
  createSqliteImportTables(db);
  const owner = crypto.randomUUID();
  const project = crypto.randomUUID();
  const root = crypto.randomUUID();
  const fork = crypto.randomUUID();
  const turn = crypto.randomUUID();
  db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'User','user')").run(owner, owner);
  db.query("INSERT INTO projects (id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(project, owner);

  const thread =
    db.query(`INSERT INTO threads (id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,fork_source_thread_id,fork_after_turn_id)
    VALUES(?,?,?,?,'main','gateway','openai','idle',?,?)`);

  thread.run(root, root, project, owner, null, null);
  db.query(`INSERT INTO turns (id,thread_id,ordinal,trigger,author_user_id,input,status,first_seq,last_seq)
    VALUES(?,?,1,'user',?,'{}','completed',1,2)`).run(turn, root, owner);
  db.query(`INSERT INTO thread_items (thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
    VALUES(?,'job',?,'background_task','completed','{}',1,1)`).run(root, turn);
  thread.run(fork, fork, project, owner, root, turn);
  finishSqliteImportSchema(db);
  upgradeSqliteSchema(db);

  return { owner, project, root, fork, turn };
}

test("idle transactions write no WAL frames across reopen and the next edit advances exact counters", async () => {
  const path = join(directory, "idle.sqlite");
  const { root, owner } = family(path);
  const base = 9007199254740993n;
  const open = sqliteLayer(path, { existing: true });
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO computer_thread_clock(owner_user_id,revision) VALUES(${owner},${base})`;
          yield* sql`INSERT INTO thread_replication_sources VALUES(${root})`;
          yield* sql`INSERT INTO thread_replication_clock(thread_id,owner_user_id,head_seq,checkpoint_seq,change_version)
      VALUES(${root},${owner},${base},${base},${base})`;
        }),
      ),
    ).pipe(Effect.provide(open)),
  );
  const sizes = () => ["", "-wal"].map((suffix) => statSync(path + suffix, { throwIfNoEntry: false })?.size ?? 0);

  for (let cycle = 0; cycle < 2; cycle++) {
    await Effect.runPromise(
      SqlClient.SqlClient.use((sql) =>
        Effect.gen(function* () {
          const state = sql`SELECT revision,head_seq,change_version FROM computer_thread_clock c
        JOIN thread_replication_clock r ON r.owner_user_id=c.owner_user_id WHERE r.thread_id=${root}`.values.pipe(
            Effect.provideService(SqlClient.SafeIntegers, true),
          );

          const edit = sql`UPDATE thread_items SET content=${JSON.stringify({ cycle })} WHERE thread_id=${root} AND item_id='job'`;
          // Checkpointing seals the previous key. The next edit allocates two positions (item and header).
          yield* sql`UPDATE thread_replication_clock SET checkpoint_seq=head_seq WHERE thread_id=${root}`;
          yield* sql`PRAGMA wal_checkpoint(TRUNCATE)`;
          const before = sizes();
          const total = yield* sql`SELECT total_changes()`.values;

          const poll = sql.withTransaction(
            Effect.gen(function* () {
              yield* state;
              yield* sql`DELETE FROM worker_commands WHERE status='completed' AND id=${root}`;
            }),
          );

          for (let n = 0; n < 32; n++) yield* poll;
          expect(sizes()).toEqual(before);
          expect(yield* sql`SELECT total_changes()`.values).toEqual(total);
          yield* Effect.flip(sql.withTransaction(edit.pipe(Effect.andThen(Effect.fail("cancel edit")))));
          const previous = BigInt(cycle);
          expect(yield* state).toEqual([[base + previous, base + 2n * previous, base + 2n * previous]]);
          yield* edit;
          expect(yield* state).toEqual([[base + previous + 1n, base + 2n * previous + 2n, base + 2n * previous + 2n]]);
          expect(yield* sql`SELECT 1 FROM canopy_replication_pending`).toEqual([]);
          expect(yield* sql`PRAGMA foreign_key_check`).toEqual([]);
        }),
      ).pipe(Effect.provide(open)),
    );
  }
});

test("journals see final transaction membership, discard rolled-back notices and resume contiguous changes after restart", async () => {
  const path = join(directory, "journal.sqlite");
  const { root, fork, owner, turn } = family(path);
  const targets = [root, fork];
  const seq = 9007199254740993n;
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const notice = (
          number: bigint,
        ) => sql`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at)
      VALUES(${root},${number},${crypto.randomUUID()},'gateway','notice','{}',${at})`;

        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* notice(seq);
            yield* Effect.flip(sql.withTransaction(notice(seq + 1n).pipe(Effect.andThen(Effect.fail("cancel edit")))));

            // In production the peer may first subscribe in the same transaction that changes a source entity.
            for (const thread of targets) {
              yield* sql`INSERT INTO thread_replication_sources VALUES(${thread})`;
              yield* sql`INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES(${thread},${owner})`;
            }

            expect(yield* sql`SELECT revision FROM computer_thread_changes`).toEqual([]);
          }),
        );
        expect(yield* sql`SELECT revision,entity_kind,entity_id FROM computer_thread_changes`.values).toEqual([
          [1, "thread_events", String(seq)],
        ]);

        for (const thread of targets) {
          expect(
            yield* sql`SELECT seq,kind,entity_id FROM thread_replication_journal WHERE thread_id=${thread} ORDER BY seq`
              .values,
          ).toEqual([
            [1, "notice", String(seq)],
            [2, "thread", thread],
          ]);
        }

        // Updating an unpublished entity increments its change version without consuming another sequence.
        yield* sql`UPDATE thread_events SET payload='{"edited":true}' WHERE thread_id=${root}`;
        expect(
          yield* sql`SELECT head_seq,change_version FROM thread_replication_clock ORDER BY thread_id`.values,
        ).toEqual([
          [2, 4],
          [2, 4],
        ]);
        yield* sql`UPDATE thread_replication_clock SET checkpoint_seq=2,replay_floor_seq=2`;
        yield* sql`DELETE FROM thread_events WHERE thread_id=${root}`;
        yield* sql`INSERT INTO background_task_notes(thread_id,item_id,wake,ended_at,hops,turn_id)
      VALUES(${root},'job',0,${at},1,${turn})`;
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
  // Reopen the gateway connection. Checkpointed revisions remain immutable, including pending
  // rows at or below the checkpoint. A dependent turn update reaches the fork as well.
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        for (const thread of targets) {
          expect(
            yield* sql`SELECT seq,kind,entity_id FROM thread_replication_journal WHERE thread_id=${thread} ORDER BY seq`
              .values,
          ).toEqual([
            [1, "notice", String(seq)],
            [2, "thread", thread],
            [3, "notice", String(seq)],
            [4, "thread", thread],
            [5, "turn", turn],
          ]);
        }

        expect(yield* sql`SELECT * FROM canopy_replication_pending`).toEqual([]);
        yield* sql`INSERT INTO computer_thread_changes(owner_user_id,revision,thread_id,entity_kind)
      VALUES(${owner},100,${root},'history_reset')`;

        for (const thread of targets) {
          expect(
            yield* sql`SELECT checkpoint_seq,replay_floor_seq,head_seq FROM thread_replication_clock WHERE thread_id=${thread}`
              .values,
          ).toEqual([[0, 0, 3]]);
          expect(
            yield* sql`SELECT j.seq,j.kind,j.entity_id FROM thread_replication_journal j
        JOIN thread_replication_clock c ON c.thread_id=j.thread_id AND c.epoch=j.epoch
        WHERE j.thread_id=${thread} ORDER BY j.seq`.values,
          ).toEqual([
            [1, "thread", thread],
            [2, "item", "job"],
            [3, "turn", turn],
          ]);
        }
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("same-row assignments inside thread creation and turn admission consume no extra replication revisions", async () => {
  const path = join(directory, "assignments.sqlite");
  const { owner, project } = family(path);
  const thread = crypto.randomUUID();
  const turn = crypto.randomUUID();
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO threads (id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
      VALUES(${thread},${thread},${project},${owner},'main','gateway','openai','idle')`;
        yield* sql`UPDATE threads SET title='renamed',updated_at=${at} WHERE id=${thread}`;
        yield* sql`INSERT INTO turns (id,thread_id,ordinal,trigger,author_user_id,input)
      VALUES(${turn},${thread},1,'user',${owner},'{}')`;
        expect(
          yield* sql`SELECT revision,entity_kind,entity_id FROM computer_thread_changes WHERE thread_id=${thread} ORDER BY revision`
            .values,
        ).toEqual([
          [1, "history_reset", thread],
          [2, "threads", thread],
          [3, "turns", turn],
        ]);
        expect(yield* sql`SELECT * FROM canopy_replication_adjustments`).toEqual([]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("late title and settings writes on a purged thread leave its dependent turn journal untouched", async () => {
  const path = join(directory, "redaction.sqlite");
  const { owner, root, fork } = family(path);
  const request = crypto.randomUUID();
  const response = crypto.randomUUID();
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO interaction_requests(id,thread_id,kind,request,routed_to)
          VALUES(${request},${root},'question','{}','human')`;
        yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,interaction_request_id,input)
          VALUES(${response},${fork},1,'interaction',${request},'{}')`;
        yield* sql`INSERT INTO thread_replication_sources VALUES(${fork})`;
        yield* sql`INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES(${fork},${owner})`;
        yield* sql`UPDATE threads SET title='New title' WHERE id=${root}`;
        expect(yield* sql`SELECT entity_id FROM thread_replication_journal WHERE kind='turn'`.values).toEqual([
          [response],
        ]);
        yield* sql`UPDATE threads SET title='',purged_at=${at},deleted_at=${at} WHERE id=${root}`;
        const clock = sql`SELECT head_seq,change_version FROM thread_replication_clock WHERE thread_id=${fork}`.values;
        const before = yield* clock;
        yield* sql`UPDATE threads SET title='Late title',settings='{"model":"late"}' WHERE id=${root}`;
        expect(yield* sql`SELECT title,settings FROM threads WHERE id=${root}`.values).toEqual([["", "{}"]]);
        expect(yield* clock).toEqual(before);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test("metadata advances each owner's mirror while only affected threads publish ranges", async () => {
  const path = join(directory, "owners.sqlite");
  const { owner, root, fork, project } = family(path);
  const other = crypto.randomUUID();
  const otherProject = crypto.randomUUID();
  const otherThread = crypto.randomUUID();
  const worker = crypto.randomUUID();
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO users (id,email,display_name,role) VALUES(${other},${other},'Other','user')`;
        yield* sql`INSERT INTO projects(id,owner_user_id,name,slug) VALUES(${otherProject},${other},'Other','other')`;
        yield* sql`INSERT INTO threads(id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status)
          VALUES(${otherThread},${otherThread},${otherProject},${other},'main','gateway','openai','idle')`;
        yield* sql`INSERT INTO workers(id,owner_user_id,name,credential_hash,capabilities)
          VALUES(${worker},${owner},'Worker','fixture',
          '{"cliTools":{"tools":[{"provider":"PROVIDER_ACP"}]},"agentTools":{"tools":[{"ready":true}]}}')`;

        for (const [thread, user] of [
          [root, owner],
          [fork, owner],
          [otherThread, other],
        ] as const) {
          yield* sql`INSERT INTO thread_replication_sources VALUES(${thread})`;
          yield* sql`INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES(${thread},${user})`;
        }

        yield* sql`UPDATE workers SET last_seen_at=${at},capabilities=' ' || capabilities WHERE id=${worker}`;
        const revisions = sql`SELECT owner_user_id,revision FROM computer_thread_clock ORDER BY owner_user_id`.values;
        const beforeUpdate = yield* revisions;
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.updateCommand',json('{"id":"install"}'),
          '$.update',json('{"state":"downloading","downloadProgress":1}')) WHERE id=${worker}`;
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.update.downloadProgress',42) WHERE id=${worker}`;
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.cliTools.checkedAt',${at}) WHERE id=${worker}`;
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.agentTools.checkedAt',${at}) WHERE id=${worker}`;
        expect(yield* revisions).toEqual(beforeUpdate);
        expect(
          yield* sql`SELECT capabilities->'cliTools'->>'checkedAt',capabilities->'agentTools'->>'checkedAt'
          FROM workers WHERE id=${worker}`.values,
        ).toEqual([[at, at]]);

        // A release check belongs to the individual CLI. Both it and automation tool readiness reach the mirror.
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.cliTools.tools[0].latestCheckedAt',${at},
          '$.cliTools.checkedAt','2026-03-11T00:00:00Z') WHERE id=${worker}`;
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.agentTools.tools[0].ready',json('false'),
          '$.agentTools.checkedAt','2026-03-11T00:00:00Z') WHERE id=${worker}`;

        // A visible capability changing in the same report still invalidates the mirrored worker.
        yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.threadProviderSwitch',json('true'),
          '$.update.downloadProgress',43) WHERE id=${worker}`;
        yield* sql`UPDATE projects SET name='Renamed' WHERE id=${project}`;

        for (const user of [owner, other]) {
          expect(
            yield* sql`SELECT entity_kind,entity_id FROM computer_thread_changes
            WHERE owner_user_id=${user} AND thread_id IS NULL ORDER BY revision`.values,
          ).toEqual([
            ["projects", otherProject],
            ["workers", worker],
            ["workers", worker],
            ["workers", worker],
            ["workers", worker],
            ["projects", project],
          ]);
        }

        for (const thread of [root, fork]) {
          expect(
            yield* sql`SELECT j.seq,j.kind,j.entity_id,c.change_version FROM thread_replication_journal j
            JOIN thread_replication_clock c ON c.thread_id=j.thread_id WHERE j.thread_id=${thread}`.values,
          ).toEqual([[1, "thread", thread, 1]]);
        }

        expect(
          yield* sql`SELECT head_seq,change_version FROM thread_replication_clock WHERE thread_id=${otherThread}`
            .values,
        ).toEqual([[0, 0]]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});

test.each([
  ["BEGIN IMMEDIATE", "COMMIT"],
  ["SAVEPOINT caller", "RELEASE caller"],
])("%s retains deferred events when a failed commit is repaired and retried", async (begin, commit) => {
  const path = join(directory, commit + ".sqlite");
  const { root, owner, turn } = family(path);
  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const reserved = yield* sql.reserve;

            const execute = (statement: string, ...args: string[]) =>
              reserved.executeUnprepared(statement, args, undefined);

            yield* execute(begin);
            yield* execute("PRAGMA defer_foreign_keys=ON");
            yield* execute(
              "INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at) VALUES(?,9,?,'gateway','notice','{}',?)",
              root,
              crypto.randomUUID(),
              at,
            );
            yield* execute("SAVEPOINT edit");
            // A seed without a clock fails its deferred FK only when committing.
            yield* execute(
              "INSERT INTO thread_replication_seed_entities(thread_id,kind,entity_id,payload) VALUES(?,'turn',?,x'01')",
              root,
              turn,
            );
            expect((yield* Effect.flip(execute(commit))).reason._tag).toBe("ConstraintError");
            expect(yield* execute("SELECT revision FROM computer_thread_changes")).toEqual([]);

            if (begin === "SAVEPOINT caller") yield* execute("ROLLBACK TO edit");
            yield* execute("INSERT INTO thread_replication_sources VALUES(?)", root);
            yield* execute("INSERT INTO thread_replication_clock(thread_id,owner_user_id) VALUES(?,?)", root, owner);
            yield* execute(commit);
          }),
        );
        expect(
          yield* sql`SELECT seq,kind,entity_id FROM thread_replication_journal WHERE thread_id=${root} ORDER BY seq`
            .values,
        ).toEqual([
          [1, "notice", "9"],
          [2, "thread", root],
        ]);
      }),
    ).pipe(Effect.provide(sqliteLayer(path, { existing: true }))),
  );
});
