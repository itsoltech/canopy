import { createHash } from "node:crypto";
import { sqliteArchiveVersion, upgradeSqliteSchema } from "../src/sqlite-schema/upgrade.ts";
import { unexpectedIndexCollations, uuidCollations } from "./support/uuid-collations.ts";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { dockerAvailable, startPostgres } from "../src/testing.ts";
import {
  assertSqliteSchema,
  createSqliteImportTables,
  createSqliteSchema,
  createSqliteSchemaV3,
  finishSqliteImportSchema,
  isSqliteSchemaInternalTable,
  restoreSqliteSequence,
} from "../src/sqlite-schema/index.ts";

const user = (db: Database) => {
  const id = crypto.randomUUID();
  db.query("INSERT INTO users (id,email,display_name,role) VALUES(?,?,'User','user')").run(id, id);

  return id;
};

describe("SQLite database baseline", () => {
  test("all installed views and trigger programs compile at their table entry points", () => {
    using db = new Database();
    createSqliteSchema(db);

    const objects = db
      .query<{ name: string; type: string }, []>("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view')")
      .all();

    const columns = db.query<{ name: string }, [string]>("SELECT name FROM pragma_table_xinfo(?) WHERE hidden=0");

    for (const { name, type } of objects) {
      if (isSqliteSchemaInternalTable(name)) continue;

      if (type === "view") {
        db.prepare(`EXPLAIN SELECT * FROM "${name}"`).finalize();
        continue;
      }

      // SQLite validates many trigger references only while compiling writes. Compiling all columns
      // activates UPDATE OF guards even for columns a minimal insert fixture does not mention.
      const assignments = columns.all(name).map((c) => `"${c.name}"="${c.name}"`);
      db.prepare(`EXPLAIN INSERT INTO "${name}" DEFAULT VALUES`).finalize();
      db.prepare(`EXPLAIN UPDATE "${name}" SET ${assignments.join(",")}`).finalize();
      db.prepare(`EXPLAIN DELETE FROM "${name}"`).finalize();
    }
  });

  test("opens only recognized complete schemas and preserves existing seeds and user data on startup", () => {
    using db = new Database(":memory:", { safeIntegers: true });
    createSqliteSchema(db);
    const id = user(db);
    db.run("UPDATE provider_instances SET label='Local' WHERE harness='codex'");
    createSqliteSchema(db);
    expect(db.query("SELECT label FROM provider_instances WHERE harness='codex'").get()).toEqual({ label: "Local" });
    expect(db.query("SELECT id FROM users").get()).toEqual({ id });
    expect(db.query("SELECT singleton FROM gateway_onboarding").values()).toEqual([[1n]]);
    expect(db.query("SELECT slot FROM github_api_slots ORDER BY slot").values()).toEqual([[0n], [1n]]);
    db.run("DROP INDEX secrets_owner_name");
    db.run("CREATE INDEX secrets_owner_name ON secrets(name)");
    expect(() => assertSqliteSchema(db)).toThrow("definition mismatch for secrets_owner_name");
  });

  test("a Boat base requires its owner's pool and keeps the pool and origin lease until cleanup", () => {
    using db = new Database();
    createSqliteSchema(db);
    const owner = user(db);
    const lease = crypto.randomUUID();
    const generation = crypto.randomUUID();

    const configure =
      db.query(`INSERT INTO worker_pool_configurations(owner_user_id,pool_id,revision,config,credentials)
      VALUES(?,'build',?,'{"pool":{"id":"build","driver":"boat","image":"canopy:auto"}}',X'')`);

    configure.run(user(db), crypto.randomUUID());
    db.query(`INSERT INTO worker_pool_leases
      (id,owner_user_id,pool_id,template_hash,provider,profile_id,state,created_ms,updated_ms)
      VALUES(?,?,'build','hash','codex','build','creating',1,1)`).run(lease, owner);

    const claim = db.query(`INSERT INTO worker_pool_boat_bases
      (owner_user_id,pool_id,generation,job_id,lease_id,build,state,updated_ms)
      VALUES(?,'build',?,?,?,'1.0.0','creating',1)`);

    expect(() => claim.run(owner, generation, crypto.randomUUID(), lease)).toThrow("FOREIGN KEY constraint failed");
    configure.run(owner, generation);
    claim.run(owner, generation, crypto.randomUUID(), lease);
    expect(() => claim.run(owner, generation, crypto.randomUUID(), lease)).toThrow(
      "worker_pool_boat_bases.owner_user_id, worker_pool_boat_bases.pool_id",
    );
    const removePool = db.query("DELETE FROM worker_pool_configurations WHERE owner_user_id=? AND pool_id='build'");

    expect(() => removePool.run(owner)).toThrow("FOREIGN KEY constraint failed");
    expect(() => db.query("DELETE FROM worker_pool_leases WHERE id=?").run(lease)).toThrow(
      "FOREIGN KEY constraint failed",
    );
    db.query("DELETE FROM worker_pool_boat_bases WHERE owner_user_id=?").run(owner);
    expect(removePool.run(owner).changes).toBe(1);
  });

  test("rejects cross-owner references, preserves the owner when its selected account is deleted", () => {
    using db = new Database();
    createSqliteSchema(db);
    const a = user(db);
    const b = user(db);
    const account = crypto.randomUUID();
    db.query(`INSERT INTO github_accounts (id,owner_user_id,github_user_id,login,auth_kind,status)
      VALUES (?,?,'11','user','device','disconnected')`).run(account, a);
    const bind = db.query("INSERT INTO github_update_accounts(owner_user_id, account_id) VALUES(?,?)");
    expect(() => bind.run(b, account)).toThrow("FOREIGN KEY");
    bind.run(a, account);
    db.query("DELETE FROM github_accounts WHERE id=?").run(account);
    expect(db.query("SELECT owner_user_id, account_id FROM github_update_accounts").get()).toEqual({
      owner_user_id: a,
      account_id: null,
    });
  });

  test("worker update interrupts belong to the turn and its owner independently of the outbox", () => {
    using db = new Database();
    createSqliteSchema(db);
    const owner = user(db);
    const otherOwner = user(db);
    const worker = crypto.randomUUID();
    const project = crypto.randomUUID();
    const thread = crypto.randomUUID();
    const otherThread = crypto.randomUUID();
    const turn = crypto.randomUUID();
    const otherTurn = crypto.randomUUID();
    const command = crypto.randomUUID();
    db.query("INSERT INTO workers(id,name,credential_hash) VALUES(?,'Worker','test')").run(worker);
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(project, owner);

    const addThread =
      db.query(`INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status)
      VALUES(?,?,?,?,'main','gateway','openai','idle')`);

    addThread.run(thread, project, thread, owner);
    addThread.run(otherThread, project, otherThread, owner);
    db.query(`INSERT INTO turns(id,thread_id,ordinal,trigger,status,input,author_user_id)
      VALUES(?,?,1,'user','interrupted','{}',?),(?,?,1,'user','interrupted','{}',?)`).run(
      turn,
      thread,
      owner,
      otherTurn,
      otherThread,
      owner,
    );

    const insert =
      db.query(`INSERT INTO worker_update_interrupts(command_id,worker_id,owner_user_id,thread_id,turn_id,interrupt_id)
      VALUES(?,?,?,?,?,?)`);

    const interrupt = (userId: string, threadId: string, turnId: string) =>
      insert.run(command, worker, userId, threadId, turnId, crypto.randomUUID());

    expect(() => interrupt(otherOwner, thread, turn)).toThrow("FOREIGN KEY");
    expect(() => interrupt(owner, otherThread, turn)).toThrow("FOREIGN KEY");
    interrupt(owner, thread, turn);
    interrupt(owner, otherThread, otherTurn);
    expect(() => interrupt(owner, thread, turn)).toThrow("UNIQUE");
    db.query("DELETE FROM turns WHERE id=?").run(turn);
    expect(db.query("SELECT turn_id FROM worker_update_interrupts").values()).toEqual([[otherTurn]]);
  });

  test("keeps NULLS NOT DISTINCT scopes and binary values intact", () => {
    using db = new Database();
    createSqliteSchema(db);
    const owner = user(db);
    const bytes = Uint8Array.of(0xff, 0, 1);
    const insert = db.query("INSERT INTO secrets (id,name,ciphertext,key_id,created_by) VALUES (?,'key',?,'k',?)");
    insert.run(crypto.randomUUID(), bytes, owner);
    expect(() => insert.run(crypto.randomUUID(), bytes, owner)).toThrow("UNIQUE");
    expect(db.query("SELECT ciphertext FROM secrets").get()).toEqual({ ciphertext: bytes });
  });

  test("maintains a config snapshot and immutable version history without replaying historical writes", () => {
    using db = new Database();
    createSqliteImportTables(db);
    const owner = user(db);
    const worker = crypto.randomUUID();
    db.query("INSERT INTO workers(id,name,credential_hash) VALUES(?,'Worker','test')").run(worker);
    const json = '{"profiles":[{"id":"native","displayName":"Default"}],"revision":9007199254740993}';
    db.query("INSERT INTO worker_configs(worker_id,version,config,updated_by) VALUES(?,2,?,?)").run(
      worker,
      json,
      owner,
    );
    finishSqliteImportSchema(db);
    upgradeSqliteSchema(db);
    expect(db.query("SELECT count(*) FROM worker_config_history").values()).toEqual([[0]]);
    expect(db.query("SELECT profile_names FROM worker_configs").values()).toEqual([['{"native": "Default"}']]);
    // Different spacing does not alter a JSON value, and adjacent bigint revisions do.
    db.query("UPDATE worker_configs SET config=?").run(json.replace(',"revision"', ', "revision"'));
    const next = json.replace("9007199254740993", "9007199254740992");
    expect(() => db.query("UPDATE worker_configs SET config=?").run(next)).toThrow("higher version");
    db.query("UPDATE worker_configs SET version=3,config=?").run(next);
    expect(db.query("SELECT version,config FROM worker_config_history").values()).toEqual([[3, next]]);
  });

  test("prevents late worker events from restoring a purged conversation", () => {
    using db = new Database();
    createSqliteImportTables(db);
    const owner = user(db);
    const thread = crypto.randomUUID();
    const project = crypto.randomUUID();
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(project, owner);
    const at = "2026-01-02T03:04:05.001002Z";
    db.query(`INSERT INTO threads (id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,deleted_at,purged_at)
      VALUES (?,?,?,?,'main','gateway','openai','archived',?,?)`).run(thread, thread, project, owner, at, at);
    finishSqliteImportSchema(db);
    upgradeSqliteSchema(db);
    db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,payload,occurred_at)
      VALUES(?,1,?,'worker','notice','{"late":true}',?)`).run(thread, crypto.randomUUID(), at);
    expect(db.query("SELECT count(*) FROM thread_events").values()).toEqual([[0]]);
    db.query("UPDATE threads SET title='late title' WHERE id=?").run(thread);
    expect(db.query("SELECT title FROM threads WHERE id=?").values(thread)).toEqual([[""]]);
    expect(() => db.query("UPDATE threads SET purged_at=NULL WHERE id=?").run(thread)).toThrow("permanently deleted");
  });

  test("removing a Slack author redacts transitive replies and reschedules surviving evidence", () => {
    using db = new Database();
    createSqliteSchema(db);
    const owner = user(db);
    const route = crypto.randomUUID();
    const account = crypto.randomUUID();
    const bot = crypto.randomUUID();
    const conversation = crypto.randomUUID();
    db.query(
      "INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials) VALUES(?,?,'Slack','T1',x'')",
    ).run(account, owner);
    db.query(
      "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,'bot','{}','codex','native')",
    ).run(bot, owner);
    db.query(`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
      VALUES(?,?,?,?, '["C1","D1"]','["keep","remove"]')`).run(route, owner, bot, account);
    db.query(`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until)
      VALUES(?,?,'C1','thread','infinity')`).run(conversation, route);
    db.query(`INSERT INTO bot_turns(id,bot_id,client_request_id,input,conversation_id)
      VALUES(?,?,'turn','input',?)`).run(crypto.randomUUID(), bot, conversation);
    db.query(`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,
      provider_timestamp,received_at,slack_file_ids) VALUES(?,'a','a','remove','input','1','infinity','["F1"]')`).run(
      conversation,
    );

    const message = db.query(`INSERT INTO slack_channel_context_messages(route_id,channel_id,message_id,thread_id,
      slack_ts,author_id,text,change_no,own_reply,reply_sources) VALUES(?,'C1',?,'thread','1',?,'private',?,?,?)`);

    message.run(route, "a", "remove", 1, 0, "[]");
    message.run(route, "b", "keep", 2, 1, '["a"]');
    message.run(route, "c", "keep", 3, 1, '["b"]');
    message.run(route, "d", "keep", 4, 0, "[]");
    message.run(route, "e", "keep", 5, 0, "[]");
    db.query("UPDATE slack_channel_contexts SET head=5,cursor=5 WHERE route_id=?").run(route);

    const topic = db.query(`INSERT INTO slack_channel_topics(route_id,channel_id,id,title,aliases,summary,is_open,
      source_ids,roots,authors,dependencies,search,activity) VALUES(?,'C1',?,?,'[]','',1,'[]','[]','[]',?,'','1')`);

    topic.run(route, crypto.randomUUID(), "removed", '["c","d"]');
    topic.run(route, crypto.randomUUID(), "retained", '["e"]');

    db.query(`UPDATE bot_channel_routes SET user_ids='["keep"]' WHERE id=?`).run(route);
    expect(
      db
        .query("SELECT message_id,deleted,text,change_no FROM slack_channel_context_messages ORDER BY message_id")
        .values(),
    ).toEqual([
      ["a", 1, "", 1],
      ["b", 1, "", 2],
      ["c", 1, "", 3],
      ["d", 0, "private", 6],
      ["e", 0, "private", 5],
    ]);
    expect(db.query("SELECT channel_id,epoch,head,cursor FROM slack_channel_contexts").values()).toEqual([
      ["C1", 2, 6, 5],
    ]);
    expect(db.query("SELECT title FROM slack_channel_topics").values()).toEqual([["retained"]]);
    expect(
      db.query("SELECT content FROM slack_topics_search WHERE slack_topics_search MATCH 'removed'").values(),
    ).toEqual([]);
    expect(db.query("SELECT slack_context_epoch FROM bot_turns").values()).toEqual([[1]]);
    expect(db.query("SELECT deleted,slack_file_ids FROM bot_channel_messages").values()).toEqual([[1, "[]"]]);

    db.query("UPDATE messenger_accounts SET enabled=0 WHERE id=?").run(account);
    expect(db.query("SELECT epoch,cursor FROM slack_channel_contexts").values()).toEqual([[3, 6]]);
    expect(db.query("SELECT message_id FROM slack_channel_context_messages WHERE NOT deleted").values()).toEqual([]);
    expect(db.query("SELECT id FROM slack_channel_topics").values()).toEqual([]);
  });

  test("imported Telegram history preserves deletions, then revokes only messages outside the route grants", () => {
    using db = new Database(":memory:", { safeIntegers: true });
    createSqliteImportTables(db);
    const owner = user(db);
    const account = crypto.randomUUID();
    db.query(`INSERT INTO messenger_accounts(id,owner_user_id,name,provider,external_id,credentials)
      VALUES(?,?,'News','telegram','telegram:777',x'')`).run(account, owner);

    function route() {
      const bot = crypto.randomUUID();
      const id = crypto.randomUUID();
      db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
        VALUES(?,?,?,'{}','codex','native')`).run(bot, owner, bot);
      db.query(`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
        VALUES(?,?,?,?,'["-800","-900"]','["41","42"]')`).run(id, owner, bot, account);

      return id;
    }

    const selected = route();
    const untouched = route();
    const conversation = crypto.randomUUID();
    db.query(`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until)
      VALUES(?,?,'-800','10','infinity')`).run(conversation, selected);
    // This inbound message survived delivery but its history entry was subsequently removed.
    // Replaying the PostgreSQL 0245 backfill on import would resurrect its text.
    db.query(`INSERT INTO bot_channel_messages(conversation_id,message_id,source_message_id,author_id,text,
      provider_timestamp,received_at) VALUES(?,'99:0','99','42','Removed history','900','infinity')`).run(conversation);

    const latest = 9007199254740993n;

    const insert = db.query(`INSERT INTO telegram_channel_history(route_id,channel_id,message_id,author_id,
      author_name,text,provider_timestamp,edit_date,update_id) VALUES(?,?,?,?,?,?,'900',?,?)`);

    for (const id of [selected, untouched]) {
      insert.run(id, "-800", 1, "41", null, "removed author", latest, latest);
      insert.run(id, "-800", 2, "42", "😀".repeat(256), "😀".repeat(4096), latest, latest);
      insert.run(id, "-900", 1, "42", "Name", "removed channel", latest, latest);
    }

    expect(() => insert.run(selected, "-800", 3, "42", "😀".repeat(257), "", latest, latest)).toThrow("CHECK");
    expect(() => insert.run(selected, "-800", 3, "42", null, "😀".repeat(4097), latest, latest)).toThrow("CHECK");
    expect(() => insert.run(selected, "-800", 2147483648, "42", null, "", latest, latest)).toThrow("CHECK");
    finishSqliteImportSchema(db);
    upgradeSqliteSchema(db);

    const keys = db.query("SELECT channel_id,message_id FROM telegram_channel_history WHERE route_id=? ORDER BY 1,2");

    const original = [
      ["-800", 1n],
      ["-800", 2n],
      ["-900", 1n],
    ];

    expect(keys.values(selected)).toEqual(original);
    db.query(`UPDATE bot_channel_routes SET channel_ids='["-800"]' WHERE id=?`).run(selected.toUpperCase());
    expect(keys.values(selected)).toEqual([
      ["-800", 1n],
      ["-800", 2n],
    ]);
    db.query(`UPDATE bot_channel_routes SET user_ids='["42"]' WHERE id=?`).run(selected);
    expect(keys.values(selected)).toEqual([["-800", 2n]]);
    expect(
      db
        .query(`SELECT length(author_name),length(text),edit_date,update_id FROM telegram_channel_history
      WHERE route_id=?`)
        .values(selected),
    ).toEqual([[256n, 4096n, latest, latest]]);
    db.query("UPDATE bot_channel_routes SET deleted_at='infinity' WHERE id=?").run(selected);
    expect(keys.values(selected)).toEqual([]);
    expect(keys.values(untouched)).toEqual(original);
    db.query("DELETE FROM bot_channel_routes WHERE id=?").run(untouched);
    expect(keys.values(untouched)).toEqual([]);
  });

  test("imports before enabling new-write checks and continues 64-bit sequences at the source water mark", () => {
    using db = new Database();
    createSqliteImportTables(db);
    expect(db.query("SELECT count(*) FROM provider_instances").values()).toEqual([[0]]);
    expect(() => assertSqliteSchema(db)).toThrow("incomplete");
    const id = user(db);
    const thread = crypto.randomUUID();
    const project = crypto.randomUUID();
    db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'Project','p')").run(project, id);
    db.query(`INSERT INTO threads (id,root_thread_id,project_id,owner_user_id,kind,runtime,provider,status,archived_by)
      VALUES (?,?,?,?,'main','gateway','openai','archived','legacy')`).run(thread, thread, project, id);
    const prior = 9007199254740993n;
    restoreSqliteSequence(db, "connector_audit_id_seq", prior, true);
    finishSqliteImportSchema(db);
    expect(sqliteArchiveVersion(db)).toBe(3);
    const objects = db.query("SELECT name,type,tbl_name,sql FROM sqlite_schema ORDER BY name,type").values();

    // Historical DDL captured from the v3 gateway before SQLite-native data migrations.
    expect(createHash("sha256").update(JSON.stringify(objects)).digest("hex")).toBe(
      "b2e5ed0c1d05037e1a7154168d0e480ba37a5d9b3ee72f2f4abcb861456d2d9c",
    );
    upgradeSqliteSchema(db);
    expect(() => db.query("UPDATE threads SET title='Updated' WHERE id=?").run(thread)).toThrow(
      "threads_archived_by_check",
    );
    expect(
      db
        .query("INSERT INTO connector_audit(owner_user_id,tool,outcome) VALUES(?,'x','ok') RETURNING id")
        .safeIntegers(true)
        .values(id),
    ).toEqual([[prior + 1n]]);
  });
});

test.skipIf(!dockerAvailable)(
  "the v3 import baseline matches every live PostgreSQL column, referenced key and secondary index after all migrations",
  async () => {
    const pg = await startPostgres({ migrated: true });
    const runtime = ManagedRuntime.make(pg.layer);
    using db = new Database();

    try {
      createSqliteSchemaV3(db);

      const schema = await runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const columns = yield* sql<{
            table_name: string;
            name: string;
            storage: string;
            required: number;
            generated: number;
          }>`
        SELECT c.relname AS table_name,a.attname AS name,
          CASE t.typname WHEN 'bool' THEN 'INTEGER' WHEN 'int2' THEN 'INTEGER' WHEN 'int4' THEN 'INTEGER'
            WHEN 'int8' THEN 'INTEGER' WHEN 'bytea' THEN 'BLOB' WHEN 'float8' THEN 'REAL' ELSE 'TEXT' END AS storage,
          a.attnotnull::int AS required,(a.attgenerated<>'')::int AS generated
        FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid JOIN pg_type t ON t.oid=a.atttypid
        WHERE c.relkind='r' AND c.relnamespace='public'::regnamespace AND a.attnum>0 AND NOT a.attisdropped
        ORDER BY c.relname COLLATE "C",a.attnum`;

          const uuids = yield* sql<{ field: string }>`SELECT c.relname || '.' || a.attname AS field
            FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid
            WHERE c.relkind='r' AND c.relnamespace='public'::regnamespace AND a.attnum>0 AND NOT a.attisdropped
            AND a.atttypid='uuid'::regtype`;

          const foreign = yield* sql<{
            table_name: string;
            from_col: string;
            target: string;
            to_col: string;
            action: string;
          }>`
        SELECT c.relname AS table_name,a.attname AS from_col,p.relname AS target,b.attname AS to_col,
          CASE k.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'r' THEN 'RESTRICT'
            WHEN 'd' THEN 'SET DEFAULT' ELSE 'NO ACTION' END AS action
        FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
        CROSS JOIN LATERAL unnest(k.conkey,k.confkey) AS key_pair(a,b)
        JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=key_pair.a
        JOIN pg_attribute b ON b.attrelid=p.oid AND b.attnum=key_pair.b
        WHERE c.relnamespace='public'::regnamespace AND k.contype='f'`;

          const uniqueKeys = yield* sql<{ signature: string }>`
            SELECT c.relname || '/' || string_agg(a.attname,',' ORDER BY p.ord) AS signature
            FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
            CROSS JOIN LATERAL unnest(k.conkey) WITH ORDINALITY p(num,ord)
            JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=p.num
            WHERE k.contype IN ('p','u') AND c.relnamespace='public'::regnamespace
            GROUP BY c.relname,k.conname`;

          const checks = yield* sql<{ name: string; table_name: string; valid: boolean }>`
            SELECT k.conname AS name,c.relname AS table_name,k.convalidated AS valid
            FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
            WHERE k.contype='c' AND c.relnamespace='public'::regnamespace`;

          const indexes = yield* sql<{ name: string; signature: string; gin: boolean }>`
        SELECT ic.relname AS name,ic.relname||'/'||i.indisunique::int||'/'||(i.indpred IS NOT NULL)::int AS signature,
          am.amname='gin' AS gin
        FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
        WHERE ic.relnamespace='public'::regnamespace
        AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=ic.oid AND k.contype IN ('u','p'))`;

          const sample =
            '{"effort":{"a":1.2300,"x":null},"model":"M","ignored":true,"serviceTier":9.007199254740993e15}';

          const nested = "[".repeat(15) + sample + "]".repeat(15);
          const many = JSON.stringify(Object.fromEntries(Array.from({ length: 68 }, (_, i) => ["k" + (200 - i), i])));
          const preview = `[${JSON.stringify("😀a".repeat(1200))},${nested},${many},${sample}]`;

          const projections = yield* sql<{ settings: string; fingerprint: string; preview: string }>`
            SELECT canopy_thread_list_settings(${sample}::jsonb)::text AS settings,
              config_content_hash(${sample}::jsonb) AS fingerprint,thread_replication_json_preview(${preview}::jsonb)::text AS preview`;

          return { columns, uuids, foreign, indexes, uniqueKeys, checks, sample, preview, projections };
        }),
      );

      expect(
        db
          .query(
            "SELECT canopy_thread_list_settings(?) AS settings, config_content_hash(?) AS fingerprint, canopy_replication_json_preview(?) AS preview",
          )
          .get(schema.sample, schema.sample, schema.preview),
      ).toEqual(schema.projections[0]!);

      const cols = db
        .query<{ table_name: string; name: string; storage: string; required: number; generated: number }, []>(
          `SELECT t.name AS table_name,c.name,c.type AS storage,c."notnull" AS required,c.hidden<>0 AS generated
       FROM sqlite_schema t JOIN pragma_table_xinfo(t.name) c WHERE t.type='table'
       ORDER BY t.name COLLATE BINARY,c.cid`,
        )
        .all()
        .filter((c) => !isSqliteSchemaInternalTable(c.table_name));

      expect(cols).toEqual([...schema.columns]);
      expect(uuidCollations(db, cols)).toEqual(schema.uuids.map((row) => row.field).sort());
      expect(unexpectedIndexCollations(db, schema.uuids)).toEqual([]);

      const list = db
        .query<{ table_name: string; from_col: string; target: string; to_col: string; action: string }, []>(
          `SELECT t.name AS table_name,f."from" AS from_col,f."table" AS target,f."to" AS to_col,f.on_delete AS action
       FROM sqlite_schema t JOIN pragma_foreign_key_list(t.name) f WHERE t.type='table'`,
        )
        .all()
        .filter((c) => !isSqliteSchemaInternalTable(c.table_name));

      // SQLite implements the two composite ON DELETE SET NULL (one_column) actions with BEFORE DELETE triggers.
      for (const key of list) {
        if (
          (key.table_name === "github_update_accounts" && key.target === "github_accounts") ||
          (key.table_name === "messenger_accounts" && key.target === "connector_accounts" && key.action === "NO ACTION")
        )
          key.action = "SET NULL";
      }

      const keyText = (k: (typeof list)[number]) => [k.table_name, k.from_col, k.target, k.to_col, k.action].join("/");
      expect(list.map(keyText).sort()).toEqual(schema.foreign.map(keyText).sort());

      const declaredKeys = new Set(
        db
          .query<{ signature: string }, []>(`
        SELECT t.name || '/' || group_concat(c.name,',' ORDER BY c.pk) AS signature
        FROM sqlite_schema t JOIN pragma_table_xinfo(t.name) c
        WHERE t.type='table' AND c.pk > 0 GROUP BY t.name
        UNION ALL
        SELECT t.name || '/' || group_concat(c.name,',' ORDER BY c.seqno)
        FROM sqlite_schema t JOIN pragma_index_list(t.name) i JOIN pragma_index_info(i.name) c
        WHERE t.type='table' AND i."unique"=1 AND i.partial=0 GROUP BY t.name,i.name`)
          .all()
          .map((row) => row.signature),
      );

      expect(schema.uniqueKeys.filter((key) => !declaredKeys.has(key.signature))).toEqual([]);

      const installed = new Map(
        db
          .query<{ name: string; sql: string }, []>("SELECT name,sql FROM sqlite_schema")
          .all()
          .map((row) => [row.name, row.sql]),
      );

      expect(
        schema.checks.filter(({ name, table_name, valid }) =>
          valid
            ? !installed.get(table_name)?.includes(`CONSTRAINT ${name} CHECK (`)
            : !(installed.has(name + "_insert") && installed.has(name + "_update")),
        ),
      ).toEqual([]);

      const indexes = new Set(
        db
          .query<{ signature: string }, []>(`
        SELECT i.name||'/'||i."unique"||'/'||i.partial AS signature
        FROM sqlite_schema t JOIN pragma_index_list(t.name) i WHERE t.type='table'`)
          .all()
          .map((row) => row.signature),
      );

      expect(
        schema.indexes.filter((index) => (index.gin ? !installed.has(index.name) : !indexes.has(index.signature))),
      ).toEqual([]);
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  },
  60_000,
);
