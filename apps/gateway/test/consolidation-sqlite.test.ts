import { create, toBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { outboxStore } from "../src/store/outbox.ts";
import { storeHooks } from "../src/store-hooks.ts";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { sqliteReviewSnapshot } from "../src/migration/consolidation-sqlite-review.ts";
import { consolidationReviewSchema } from "../src/migration/consolidation-target-state.ts";
import type { JoinRequest } from "@canopy/domain/cutover-protocol";
import { handleCutoverTarget } from "../src/migration/cutover-target.ts";
import { seedHistoricalJoin, seedPackedEvent, verifyHistoricalJoin } from "./support/sqlite-consolidation-history.ts";
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { encryptSecret, decryptSecret } from "@canopy/db/secrets";
import { openRelocationDatabase } from "../src/migration/sqlite-relocation.ts";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";
import { consolidationCatalog, consolidationDatabase } from "@canopy/consolidation/catalog";
import {
  exportConsolidationProjection,
  verifyConsolidationProjection,
  loadApprovedConsolidationSecrets,
} from "@canopy/consolidation/projection";
import { materializeConsolidationProjection } from "../src/migration/consolidation-projection-materialize.ts";
import { withTrialDatabase } from "../src/migration/migration-database.ts";
import {
  importConsolidation,
  inspectConsolidation,
  readConsolidationReceipt,
  consolidationSecretId,
} from "../src/migration/consolidation-import.ts";
import { parseApprovedSecrets } from "../src/migration/consolidation-approved.ts";
import { checkReferences } from "../src/migration/consolidation-sqlite-references.ts";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
import { tempDir } from "@canopy/testing";

async function gateway(directory: string, name: string) {
  const path = join(directory, name + ".sqlite");
  await bootstrapSqlite({ sqlitePath: path });
  const identity = await generateIdentity();
  const key = randomBytes(32);

  const owner = randomUUID(),
    project = randomUUID();

  using db = openRelocationDatabase(path);
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'dev@localhost','Owner','admin')").run(owner);
  db.query("INSERT INTO computer_identity(node_id,name,certificate,private_key,owner_user_id) VALUES(?,?,?,?,?)").run(
    identity.nodeId,
    name,
    identity.certificate,
    encryptSecret(key, identity.privateKey),
    owner,
  );
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,?,'common')").run(project, owner, name);

  return { path, key, owner, project, env: { CANOPY_SQLITE_PATH: path, CANOPY_SECRETS_KEY: key.toString("base64") } };
}

function historicalBot(db: Database, owner: string, message: string, seq: bigint, suffix: string) {
  const bot = randomUUID(),
    turn = randomUUID();

  db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance,last_read_seq) VALUES(?,?,?,'{}','codex','native',?)",
  ).run(bot, owner, bot, seq);
  db.query("INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES(?,?,?,'fixture','completed')").run(
    turn,
    bot,
    turn,
  );
  db.query(
    "INSERT INTO bot_messages(id,seq,bot_id,turn_id,message_key,sender_id,recipient_id,text) VALUES(?,?,?,?,?,?,?,'history')",
  ).run(message, seq, bot, turn, message, bot + suffix, bot);

  return { bot, turn };
}

function seed(source: Awaited<ReturnType<typeof gateway>>, op: string) {
  using db = openRelocationDatabase(source.path);

  const secret = randomUUID(),
    foreign = randomUUID(),
    blob = randomBytes(333 * 1024);

  const node = db.query<{ node_id: string }, []>("SELECT node_id FROM computer_identity").get()!.node_id;

  const message = randomUUID(),
    thread = randomUUID();

  const { bot, turn: generation } = historicalBot(
    db,
    source.owner,
    message,
    9007199254740995n,
    "~" + node.slice(0, 16),
  );

  const resetRequest = randomUUID();
  db.query("UPDATE bot_messages SET message_key='summary' WHERE id=?").run(message);
  db.query("UPDATE bots SET history_generation=? WHERE id=?").run(generation, bot);
  db.query("INSERT INTO bot_history_resets(id,bot_id,request_id,cutoff_seq) VALUES(?,?,?,9007199254740995)").run(
    generation,
    bot,
    resetRequest,
  );
  db.query(
    "INSERT INTO threads(id,project_id,root_thread_id,owner_user_id,kind,runtime,provider,status) VALUES(?1,?2,?1,?3,'main','gateway','openai','idle')",
  ).run(thread, source.project, source.owner);
  db.query("INSERT INTO user_settings(user_id,settings,version) VALUES(?,?,1)").run(
    source.owner,
    JSON.stringify({ sidebar: { pinnedBotIds: [bot + "~" + node.slice(0, 16), bot] } }),
  );
  const envelope = encryptSecret(source.key, "generated join fixture");
  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'other@example.test','Other','user')").run(foreign);
  db.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES(?,?,'foreign-project-marker','foreign')").run(
    randomUUID(),
    foreign,
  );
  db.query(
    "INSERT INTO secrets(id,owner_user_id,name,ciphertext,key_id,created_by) VALUES(?,?,'database',?,'env-v1',?)",
  ).run(secret, source.owner, envelope, source.owner);
  const hash = Bun.SHA256.hash(blob, "hex");
  db.query("INSERT INTO blobs(sha256,size_bytes,data) VALUES(?,?,?)").run(hash, blob.length, blob);
  db.query(
    "INSERT INTO attachments(id,owner_user_id,sha256,name,mime_type,kind,size_bytes) VALUES(?,?,?,'file','text/plain','file',?)",
  ).run(randomUUID(), source.owner, hash, blob.length);
  db.query("INSERT INTO agent_memory_scopes(owner_user_id,project_id,revision) VALUES(?,?,9007199254740993)").run(
    source.owner,
    source.project,
  );
  db.query(
    "INSERT INTO agent_memory_notes(id,owner_user_id,scope_key,title,body,aliases) VALUES(?, ?, ?, 'title','text','[\"one\"]')",
  ).run(randomUUID(), source.owner, "project:" + source.project);
  db.query("INSERT INTO gateway_relocation_fence(operation_id,state) VALUES(?,'drained')").run(op);

  return { secret, foreign, hash, envelope, bot, thread, message, generation, resetRequest };
}

async function completedBotCommand(source: Awaited<ReturnType<typeof gateway>>, botId: string) {
  const workerId = randomUUID();

  const command = create(CommandSchema, {
    commandId: randomUUID(),
    kind: { case: "runBotTurn", value: { botId, tools: [{ name: "lookup", description: "original schema" }] } },
  });

  await Effect.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(${workerId},'Worker',${workerId},${source.owner})`;
        const store = outboxStore(sql, storeHooks.admitBotCommand);
        yield* store.enqueueCommand({ workerId, command, ttlSeconds: 86400 });
        yield* store.commandDone(command.commandId, true, {});
      }),
    ).pipe(Effect.provide(sqliteLayer(source.path))),
  );

  return command;
}

function seedRoomWork(source: Awaited<ReturnType<typeof gateway>>, bot: string, historicalCommand: string) {
  using db = openRelocationDatabase(source.path);

  const room = randomUUID(),
    member = randomUUID(),
    discussion = randomUUID(),
    job = randomUUID(),
    material = randomUUID();

  const marker = "room-only-" + randomUUID();
  db.query("INSERT INTO bot_rooms(id,owner_user_id,name,last_seq) VALUES(?,?,'Room',1)").run(room, source.owner);
  db.query("INSERT INTO bot_room_members(id,room_id,epoch,bot_id,name) VALUES(?,?,1,?,'Reader')").run(
    member,
    room,
    bot,
  );
  db.query(
    "INSERT INTO bot_room_discussions(id,room_id,mode,epoch,status,recipient_ids,deadline_ms) VALUES(?,?,'opinions',1,'collecting',?,10000)",
  ).run(discussion, room, JSON.stringify([bot]));
  db.query(
    "INSERT INTO bot_room_entries(id,room_id,seq,epoch,discussion_id,kind,text) VALUES(?,?,1,1,?,'question',?)",
  ).run(discussion, room, discussion, marker);
  db.query(
    "INSERT INTO bot_room_jobs(id,room_id,epoch,discussion_id,membership_id,bot_id,role,prompt,through_seq,status) VALUES(?,?,1,?,?,?,'opinion',?,1,'running')",
  ).run(job, room, discussion, member, bot, marker);
  db.query(
    "INSERT INTO room_materials(id,room_id,epoch,entry_id,kind,source_id,source_revision,fields) SELECT ?,?,1,?,'attachment',id,'revision','[]' FROM attachments WHERE owner_user_id=? LIMIT 1",
  ).run(material, room, discussion, source.owner);
  db.query("INSERT INTO room_material_reads(job_id,material_id) VALUES(?,?)").run(job, material);

  const command = create(CommandSchema, {
    commandId: job,
    kind: {
      case: "runBotTurn",
      value: {
        botId: bot,
        turnId: job,
        historyJson: marker,
        room: {
          roomId: room,
          workId: job,
          membershipId: member,
          epoch: 1,
          discussionId: discussion,
          throughSeq: 1n,
        },
      },
    },
  });

  db.query(
    "INSERT INTO worker_commands(id,worker_id,kind,payload,status,expires_at) SELECT ?,worker_id,'runBotTurn',?,'completed',expires_at FROM worker_commands WHERE id=?",
  ).run(job, toBinary(CommandSchema, command), historicalCommand);
  db.query(
    "INSERT INTO bot_room_harness_runs(job_id,worker_id,command_id) SELECT id,worker_id,id FROM worker_commands WHERE id=?",
  ).run(job);

  return { room, job, material, marker };
}

function seedRoomCheck(source: Awaited<ReturnType<typeof gateway>>, bot: string, room: string, job: string) {
  using db = openRelocationDatabase(source.path);

  const check = randomUUID(),
    reservation = randomUUID();

  db.query(
    "INSERT INTO finish_policies(owner_user_id,kind,scope_id,mode,changed_ms) VALUES(?,'room',?,'correct',1)",
  ).run(source.owner, room);
  db.query(
    "INSERT INTO finish_checks(id,owner_user_id,kind,scope_id,source_id,actor_id,mode,created_ms,deadline_ms,state) VALUES(?,?,'room',?,?,?,'correct',1,10000,'checking')",
  ).run(check, source.owner, room, job, bot);
  db.query(
    "INSERT INTO finish_budget_reservations(id,owner_user_id,scope_kind,scope_id,day_ms,tokens) VALUES(?,?,'room',?,0,128)",
  ).run(reservation, source.owner, room);

  return { check, reservation };
}

test("SQLite join binds the approved file and owner, rekeys selected secrets and resumes after commit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-join-"));

  try {
    const source = await gateway(directory, "Source"),
      target = await gateway(directory, "Target");

    const operationId = randomUUID();

    const { secret, foreign, hash, envelope, bot, thread, message, generation, resetRequest } = seed(
      source,
      operationId,
    );

    const raw = await seedPackedEvent(source, thread);
    const eventId = randomUUID();

    const payload = JSON.stringify({
      threadId: thread,
      eventId,
      itemDelta: { itemId: "reply", field: "ITEM_DELTA_FIELD_TEXT", chunk: "🌿".repeat(512) },
    });

    const command = await completedBotCommand(source, bot);
    const roomWork = seedRoomWork(source, bot, command.commandId);
    const roomCheck = seedRoomCheck(source, bot, roomWork.room, roomWork.job);
    const history = seedHistoricalJoin(source, target, encryptSecret(source.key, "messenger fixture"));

    const archive = join(directory, "source"),
      preview = join(directory, "preview");

    const pending = randomUUID();
    const lease = randomUUID();
    const deployKey = encryptSecret(source.key, randomUUID());
    {
      using _live = acquireSqliteLifecycle(source.path);
      using db = openRelocationDatabase(source.path);
      db.query(`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,
        payload_storage,payload_bytes,occurred_at) VALUES(?1,2,?2,'worker','item_delta','reply','{}',
        canopy_pack(CAST(?3 AS BLOB)),octet_length(?3),'2026-01-02T03:04:06.123456Z')`).run(thread, eventId, payload);
      db.query("UPDATE threads SET last_seq=2 WHERE id=?").run(thread);
      db.query(`INSERT INTO worker_pool_git(owner_user_id,project_id,revision,public_key,private_key,url,branch,fingerprint)
        VALUES(?,?,?,'local-deploy-key',?,'','','')`).run(source.owner, source.project, randomUUID(), deployKey);
      db.query(`INSERT INTO worker_pool_configurations(owner_user_id,pool_id,revision,config,credentials)
        VALUES(?,'local-boat',?,'{}',X'')`).run(source.owner, randomUUID());
      db.query(`INSERT INTO worker_pool_leases(id,owner_user_id,pool_id,template_hash,provider,profile_id,state,created_ms,updated_ms)
        VALUES(?,?,'local-boat','hash','codex','build','stopped',1,1)`).run(lease, source.owner);
      db.query(`INSERT INTO worker_pool_boat_bases(owner_user_id,pool_id,generation,job_id,lease_id,build,sandbox_id,stop_id,state,updated_ms)
        VALUES(?,'local-boat',?,?,?,'1.0.0','sandbox','stop','ready',1)`).run(
        source.owner,
        randomUUID(),
        randomUUID(),
        lease,
      );
      db.query(
        "INSERT INTO bot_history_resets(id,bot_id,request_id,cutoff_seq,lease_until) VALUES(?,?,?,1,'9999-12-31T23:59:59.000000Z')",
      ).run(pending, bot, pending);
      expect(
        (await exportConsolidationProjection(source.env, preview, { operationId, offline: false })).fence,
      ).toBeNull();
      const report = await readFile(join(preview, "database.dump"), "utf8");
      expect(report).toContain(
        "consolidation_export_blockers\t" + JSON.stringify({ table_name: "bot", item_key: bot, reason: "active_work" }),
      );
      expect(report).not.toContain(pending);

      for (const reason of ["pool_in_use", "boat_base"])
        expect(report).toContain(
          "consolidation_export_blockers\t" +
            JSON.stringify({ table_name: "worker_pool", item_key: "local-boat", reason }),
        );

      db.query("UPDATE worker_pool_leases SET state='deleted' WHERE id=?").run(lease);
      db.query("DELETE FROM worker_pool_boat_bases WHERE lease_id=?").run(lease);
      db.query("UPDATE bot_history_resets SET lease_until='2000-01-01T00:00:00.000000Z' WHERE id=?").run(pending);
      await expect(exportConsolidationProjection(source.env, archive, { operationId, offline: true })).rejects.toThrow(
        "database is in use",
      );
    }

    const manifest = await exportConsolidationProjection(source.env, archive, { operationId, offline: true });
    const { archiveSha256 } = manifest;
    expect(await verifyConsolidationProjection(archive)).toEqual(manifest);
    const file = await readFile(join(archive, "database.dump"), "utf8");

    for (const omitted of [
      ...Object.values(roomWork),
      ...Object.values(roomCheck),
      foreign,
      pending,
      "foreign-project-marker",
      "local-deploy-key",
      deployKey.toString("hex"),
      "local-boat",
      lease,
      envelope.toString("hex"),
      "generated join fixture",
      "excluded group",
      "excluded author",
    ])
      expect(file).not.toContain(omitted);
    const id = consolidationSecretId("secrets", JSON.stringify([secret]), "ciphertext");
    const messengerId = consolidationSecretId("messenger_accounts", JSON.stringify([history.messenger]), "credentials");
    const approvedSecretIds = [id, messengerId];
    const options = { operationId, archiveSha256, approvedSecretIds };
    expect(await loadApprovedConsolidationSecrets(source.env, archive, { ...options, approvedSecretIds: [] })).toEqual(
      [],
    );
    const approvals = await loadApprovedConsolidationSecrets(source.env, archive, options);
    const approved = parseApprovedSecrets(JSON.stringify(approvals));
    expect(approved).toEqual(
      expect.arrayContaining([
        { id, plaintext: "generated join fixture" },
        { id: messengerId, plaintext: "messenger fixture" },
      ]),
    );
    {
      using db = openRelocationDatabase(source.path);
      db.query("UPDATE secrets SET ciphertext=? WHERE id=?").run(encryptSecret(source.key, "rotated fixture"), secret);
    }

    await expect(loadApprovedConsolidationSecrets(source.env, archive, options)).rejects.toThrow(
      "changed since review",
    );
    const targetDatabaseUrl = consolidationDatabase(target.env);
    await withTrialDatabase(target.env, async (trial) => {
      await materializeConsolidationProjection(trial, archive, { operationId, targetDatabaseUrl });
      {
        using db = new Database(trial["CANOPY_SQLITE_PATH"], { readonly: true });
        expect(db.query("SELECT cast(revision AS TEXT) AS revision FROM agent_memory_scopes").get()).toEqual({
          revision: "9007199254740993",
        });
        expect(db.query("SELECT ciphertext FROM secrets").get()).toEqual({ ciphertext: null });
      }

      const input = {
        sourceDatabaseUrl: consolidationDatabase(trial),
        targetDatabaseUrl,
        source: manifest.source,
        target: { ownerUserId: target.owner, secretsKey: target.key },
        archiveSha256,
        operationId,
      };

      const review = await inspectConsolidation(input);
      expect(review.blockers).toEqual([]);
      expect(review.secrets.map((s) => s.id).sort()).toEqual([...approvedSecretIds].sort());
      expect(review.conflicts.map((c) => c.table)).toEqual(["projects"]);

      const approval = {
        reviewDigest: review.reviewDigest,
        conflictChoices: Object.fromEntries(review.conflicts.map((c) => [c.id, "source" as const])),
        approvedSecretIds,
      };

      await expect(importConsolidation(input, approval, approved)).rejects.toThrow("matching drained fence");
      {
        using db = openRelocationDatabase(target.path);
        db.query("INSERT INTO gateway_relocation_fence(operation_id,state) VALUES(?,'drained')").run(operationId);
      }

      await expect(importConsolidation(input, { ...approval, approvedSecretIds: [] }, [])).rejects.toThrow(
        "explicit consent",
      );
      {
        using db = openRelocationDatabase(target.path);
        expect(db.query("SELECT id FROM secrets").all()).toEqual([]);
        db.query("UPDATE projects SET name='changed' WHERE id=?").run(target.project);
      }

      await expect(importConsolidation(input, approval, approved)).rejects.toThrow("no longer matches");
      const fresh = await inspectConsolidation(input);
      approval.reviewDigest = fresh.reviewDigest;
      {
        using db = openRelocationDatabase(target.path);
        historicalBot(db, target.owner, message, 9007199254740999n, "");
      }

      // The independent histories have different bot/turn/sequence identities, but claim the
      // same message UUID. Its target UNIQUE constraint fails after configuration writes.
      await expect(importConsolidation(input, approval, approved)).rejects.toThrow("bot_messages");
      {
        using db = openRelocationDatabase(target.path);
        expect(db.query("SELECT name FROM projects").get()).toEqual({ name: "changed" });
        expect(db.query("SELECT id FROM secrets").all()).toEqual([]);
        expect(db.query("SELECT operation_id FROM gateway_consolidation_receipts").all()).toEqual([]);
        db.query("DELETE FROM bot_messages WHERE id=?").run(message);
      }

      expect((await importConsolidation(input, approval, approved)).alreadyApplied).toBe(false);
      expect((await importConsolidation(input, approval, [])).alreadyApplied).toBe(true);
      expect((await readConsolidationReceipt(input))?.counts.secrets).toBe(1);
    });
    using db = openRelocationDatabase(target.path);

    verifyHistoricalJoin(target, history);
    expect(db.query("SELECT id FROM bot_rooms").all()).toEqual([]);
    expect(db.query("SELECT id FROM worker_commands WHERE id=?").get(roomWork.job)).toBeNull();
    expect(db.query("SELECT id FROM finish_checks").all()).toEqual([]);
    expect(db.query("SELECT id FROM finish_budget_reservations").all()).toEqual([]);
    // Consolidation transfers a self-contained wire command. The source dictionary IDs are local to its database.
    expect(
      db
        .query<{ payload: Uint8Array }, [string]>("SELECT payload FROM worker_commands WHERE id=?")
        .get(command.commandId)?.payload,
    ).toEqual(toBinary(CommandSchema, command));

    const result = db
      .query<{ ciphertext: Uint8Array; owner_user_id: string }, [string]>(
        "SELECT ciphertext,owner_user_id FROM secrets WHERE id=?",
      )
      .get(secret);

    expect(result?.owner_user_id).toBe(target.owner);
    expect(decryptSecret(target.key, result!.ciphertext)).toBe("generated join fixture");
    expect(() => decryptSecret(source.key, result!.ciphertext)).toThrow();
    expect(db.query("SELECT canopy_sha256(data) AS hash FROM blobs WHERE sha256=?").get(hash)).toEqual({ hash });
    expect(
      db
        .query(`SELECT s.raw FROM thread_event_sources s JOIN thread_events e USING(thread_id,seq)
      WHERE s.thread_id=? AND s.seq=1 AND e.raw IS NULL AND e.raw_bytes IS NOT NULL
        AND json_array_length(e.raw_images)=1`)
        .values(thread),
    ).toEqual([[raw]]);
    expect(
      db
        .query(`SELECT p.payload,e.payload_bytes FROM thread_event_payloads p JOIN thread_events e USING(thread_id,seq)
          WHERE p.thread_id=? AND p.seq=2 AND e.payload_storage IS NOT NULL`)
        .values(thread),
    ).toEqual([[payload, Buffer.byteLength(payload)]]);
    expect(db.query("SELECT id,name FROM projects").all()).toEqual([{ id: target.project, name: "Source" }]);
    expect(db.query("SELECT owner_user_id,scope_key,aliases FROM agent_memory_notes").get()).toEqual({
      owner_user_id: target.owner,
      scope_key: "project:" + target.project,
      aliases: '["one"]',
    });
    expect(
      db
        .query(
          "SELECT CAST(m.seq AS TEXT) AS seq,CAST(b.last_read_seq AS TEXT) AS read_seq,m.sender_id FROM bot_messages m JOIN bots b ON b.id=m.bot_id WHERE m.id=?",
        )
        .get(message),
    ).toEqual({ seq: "9007199254741000", read_seq: "9007199254741000", sender_id: bot });
    expect(
      db
        .query(`SELECT r.id,b.history_generation,r.request_id,CAST(r.cutoff_seq AS TEXT) AS cutoff,m.text
      FROM bot_history_resets r JOIN bots b ON b.id=r.bot_id JOIN bot_messages m ON m.turn_id=r.id AND m.message_key='summary'
      WHERE b.id=? AND r.lease_until IS NULL`)
        .values(bot),
    ).toEqual([[generation, generation, resetRequest, "9007199254740995", "history"]]);
    expect(
      db
        .query("SELECT json_extract(settings,'$.sidebar.pinnedBotIds') AS pins FROM user_settings WHERE user_id=?")
        .get(target.owner),
    ).toEqual({ pins: JSON.stringify([bot]) });
    expect(
      db
        .query(
          "SELECT home_node_id AS node FROM computer_redirects WHERE kind='thread' AND item_id=? AND from_node_id=?",
        )
        .get(thread, manifest.source.nodeId),
    ).toEqual({ node: db.query<{ node: string }, []>("SELECT node_id AS node FROM computer_identity").get()!.node });
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    await writeFile(join(archive, "database.dump"), file.replace("Source", "Changed"));
    await expect(verifyConsolidationProjection(archive)).rejects.toThrow();
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}, 30000);

test("the join operator accepts a native bundle, resumes the target and answers status from durable state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-join-transport-"));

  try {
    const source = await gateway(directory, "Source"),
      target = await gateway(directory, "Target");

    const runId = randomUUID();
    {
      using db = openRelocationDatabase(source.path);
      db.query("INSERT INTO gateway_relocation_fence(operation_id,state) VALUES(?,'drained')").run(runId);
    }

    const archive = join(directory, "bundle"),
      config = join(directory, "join.json"),
      marker = join(directory, "service-ready");

    const manifest = await exportConsolidationProjection(source.env, archive, { operationId: runId, offline: true });
    const hook = (code: string) => [process.execPath, "-e", code, marker];
    await writeFile(
      config,
      JSON.stringify({
        stateDirectory: directory,
        service: {
          stopped: hook("process.exit(0)"),
          stop: hook("process.exit(0)"),
          start: hook("await Bun.write(Bun.argv[1],'started')"),
          ready: hook("process.exit(await Bun.file(Bun.argv[1]).exists()?0:1)"),
        },
      }),
      { mode: 0o600 },
    );
    const env = { ...target.env, CANOPY_MIGRATION_JOIN_CONFIG: config };

    const dispatch = (request: JoinRequest, parts: BlobPart[] = []) =>
      handleCutoverTarget(env, new Blob([JSON.stringify(request) + "\n", ...parts]).stream());

    const files = [Bun.file(join(archive, "manifest.json")), Bun.file(join(archive, "database.dump"))] as const;
    const base = { version: 1, runId } as const;

    const offered = await dispatch(
      { ...base, action: "join-prepare", manifestBytes: files[0].size, archiveBytes: files[1].size },
      await Promise.all(files.map((f) => f.arrayBuffer())),
    );

    const { review } = Schema.decodeUnknownSync(Schema.Struct({ review: consolidationReviewSchema }))(offered);
    expect(review.counts.projects).toBe(1);
    expect(await dispatch({ ...base, action: "join-review", archiveSha256: manifest.archiveSha256 })).toMatchObject({
      phase: "reviewed",
      review,
    });

    const applied = await dispatch(
      {
        ...base,
        action: "join-import",
        archiveSha256: manifest.archiveSha256,
        approval: {
          reviewDigest: review.reviewDigest,
          approvedSecretIds: [],
          conflictChoices: Object.fromEntries(review.conflicts.map((c) => [c.id, "target" as const])),
        },
        secretBytes: 2,
      },
      ["[]"],
    );

    expect(applied).toMatchObject({
      phase: "applied",
      receipt: { operationId: runId, archiveSha256: manifest.archiveSha256 },
    });
    expect(await dispatch({ ...base, action: "join-status" })).toEqual(applied);
    expect(await Bun.file(marker).text()).toBe("started");
    using db = openRelocationDatabase(target.path);
    expect(db.query("SELECT name FROM projects").get()).toEqual({ name: "Target" });
    expect(db.query("SELECT state FROM gateway_relocation_fence").all()).toEqual([]);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}, 15000);

test("the online consolidation review stages rows against one snapshot while the target writer commits", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-join-review-"));

  try {
    const target = await gateway(directory, "Before");
    await Effect.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sqliteReviewSnapshot(
          sql,
          Effect.gen(function* () {
            yield* sql`CREATE TEMP TABLE cc_project AS SELECT id,name FROM projects`;
            using writer = openRelocationDatabase(target.path, 0);
            writer.query("UPDATE projects SET name='After' WHERE id=?").run(target.project);

            const [row] = yield* sql<{
              staged: string;
              current: string;
            }>`SELECT s.name AS staged,p.name AS current FROM cc_project s JOIN projects p USING(id)`;

            expect(row).toEqual({ staged: "Before", current: "Before" });
          }),
        ),
      ).pipe(Effect.provide(sqliteLayer(target.path, { existing: true }))),
    );
    using db = openRelocationDatabase(target.path);
    expect(db.query("SELECT name FROM projects").get()).toEqual({ name: "After" });
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("SQLite consolidation refuses an unclassified table sharing the room prefix", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-join-"));

  try {
    const source = await gateway(directory, "Source");
    using db = openRelocationDatabase(source.path);
    db.exec("CREATE TABLE bot_room_unclassified(id TEXT PRIMARY KEY NOT NULL) STRICT");
    await expect(
      Effect.runPromise(SqlClient.SqlClient.use(consolidationCatalog).pipe(Effect.provide(sqliteLayer(source.path)))),
    ).rejects.toThrow("without a consolidation policy");
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("staged nested credentials use only approved source identities and preserve adjacent 64-bit JSON numbers", async () => {
  const path = join(tempDir("canopy-join-secrets-"), "gateway.sqlite");

  const owner = crypto.randomUUID(),
    source = crypto.randomUUID(),
    target = crypto.randomUUID(),
    unrelated = crypto.randomUUID();

  {
    using db = new Database(path, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
    // A real destination secret with the same UUID as a dangling source ref must remain inaccessible.
    db.query(
      "INSERT INTO secrets(id,owner_user_id,created_by,name,key_id,ciphertext) VALUES(?,?,?,'unrelated','env-v1',x'')",
    ).run(unrelated, owner, owner);
  }

  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      for (const table of [
        "provider_instances",
        "provider_instance_workers",
        "worker_configs",
        "worker_config_history",
        "connector_accounts",
        "bot_mcp_servers",
        "secrets",
        "schedules",
        "project_workspaces",
        "worktree_settings",
        "projects",
        "workers",
        "bots",
      ]) {
        yield* sql.unsafe(
          `CREATE TEMP TABLE cc_${table} AS SELECT *,NULL AS __source_key FROM main.${table} WHERE false`,
        );
      }

      yield* sql`CREATE TEMP TABLE cc_merge(table_name TEXT,source_id TEXT,target_id TEXT)`;
      yield* sql`INSERT INTO cc_merge VALUES('secrets',${source},${target})`;
      const config = (ref: string) => `{"version":9007199254740993,"auth":[{"secretRef":"${ref}"}]}`;
      yield* sql`INSERT INTO cc_worker_configs(__source_key,config) VALUES('mapped',${config(source)}),('missing',${config(unrelated)})`;
      expect(yield* checkReferences(sql)).toEqual([
        { table: "worker_configs", key: "missing", reason: "unmapped_secret_reference" },
      ]);

      const rows = yield* sql<{ ref: string; version: string }>`SELECT config->>'$.auth[0].secretRef' AS ref,
      config->'$.version' AS version FROM cc_worker_configs ORDER BY __source_key`;

      expect(rows).toEqual([
        { ref: target, version: "9007199254740993" },
        { ref: unrelated, version: "9007199254740993" },
      ]);
    }).pipe(Effect.provide(sqliteLayer(path))),
  );
});
