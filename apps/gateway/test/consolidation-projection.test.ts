import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dockerAvailable, startPostgres } from "@canopy/db/testing";
import { migrations } from "@canopy/db";
import { PgClient } from "@effect/sql-pg";
import { Effect, ManagedRuntime } from "effect";
import { Migrator, SqlClient } from "effect/sql";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { databaseUrl } from "@canopy/db/database-credentials";
import { consolidationCatalog, databaseLayer } from "@canopy/consolidation/catalog";
import {
  exportConsolidationProjection,
  loadApprovedConsolidationSecrets,
  verifyConsolidationProjection,
} from "@canopy/consolidation/projection";
import { materializeConsolidationProjection } from "../src/migration/consolidation-projection-materialize.ts";
import { consolidationSecretId } from "@canopy/consolidation/types";
import { withTrialDatabase } from "../src/migration/postgres.ts";
import { encryptSecret } from "@canopy/db/secrets";

const operationId = randomUUID();
const owner = randomUUID();
const other = randomUUID();
const project = randomUUID();
const worker = randomUUID();
const ownBlob = Buffer.concat([Buffer.from("owner-home file fixture"), Buffer.alloc(320 * 1024, 95)]);
const foreignBlob = Buffer.from("other-owner file fixture");
const ownSecret = randomUUID();
const unapprovedSecret = randomUUID();
const otherSecret = randomUUID();
const secretKey = randomBytes(32);
const ownCiphertext = encryptSecret(secretKey, "approved fixture");
const unapprovedCiphertext = encryptSecret(secretKey, "unapproved fixture");
const foreignCiphertext = encryptSecret(secretKey, "foreign fixture");

function seedTelegramHistory(sql: SqlClient.SqlClient, botId: string) {
  const account = randomUUID();
  const route = randomUUID();

  return Effect.gen(function* () {
    yield* sql`INSERT INTO public.messenger_accounts(id,owner_user_id,provider,name,external_id,credentials)
      VALUES(${account}::uuid,${owner}::uuid,'telegram','News','telegram:777',${ownCiphertext})`;
    yield* sql`INSERT INTO public.bot_channel_routes(id,owner_user_id,bot_id,account_id,channel_ids,user_ids)
      VALUES(${route}::uuid,${owner}::uuid,${botId}::uuid,${account}::uuid,'{-100123}','{42}')`;
    yield* sql`INSERT INTO public.telegram_channel_history(route_id,channel_id,message_id,author_id,text,provider_timestamp)
      VALUES(${route}::uuid,'-100123',1,'42','Allowed Telegram report','100'),
            (${route}::uuid,'-100123',2,'43','Out-of-scope Telegram author','101'),
            (${route}::uuid,'-100999',3,'42','Out-of-scope Telegram channel','102')`;
  });
}

function seed(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const identity = yield* Effect.promise(generateIdentity);
    const privateEnvelope = encryptSecret(secretKey, identity.privateKey);
    const peer = "b".repeat(64);
    const relay = "c".repeat(64);
    const movedBot = randomUUID();
    const localBot = randomUUID();
    const foreignWorker = randomUUID();
    const workspace = randomUUID();
    const ownHash = Bun.SHA256.hash(ownBlob, "hex");
    const otherHash = Bun.SHA256.hash(foreignBlob, "hex");

    yield* sql`INSERT INTO public.users (id,email,display_name,role) VALUES
      (${owner}::uuid,'dev@localhost','Owner','admin'),(${other}::uuid,'foreign@example.test','Foreign owner fixture','user')`;
    yield* sql`INSERT INTO public.computer_identity (node_id,name,certificate,private_key,owner_user_id) VALUES
      (${identity.nodeId},'Source',${identity.certificate},${privateEnvelope},${owner}::uuid)`;
    yield* sql`INSERT INTO public.projects (id,owner_user_id,name,slug) VALUES
      (${project}::uuid,${owner}::uuid,'Home project fixture','home'),
      (gen_random_uuid(),${other}::uuid,'Foreign project fixture','foreign')`;
    yield* sql`INSERT INTO public.agent_memory_scopes(owner_user_id,project_id)
      VALUES (${owner}::uuid,${project}::uuid)`;
    const habitNote = randomUUID();

    yield* sql`INSERT INTO public.agent_memory_notes(id,owner_user_id,scope_key,title,body)
      SELECT ${habitNote}::uuid,owner_user_id,scope_key,'Review the UI','Show one screenshot after UI changes.'
      FROM public.agent_memory_scopes WHERE owner_user_id=${owner}::uuid AND project_id=${project}::uuid`;
    yield* sql`INSERT INTO public.memory_reflection_settings(owner_user_id,enabled,project_ids)
      VALUES (${owner}::uuid,true,ARRAY[${project}::uuid])`;
    yield* sql`INSERT INTO public.memory_habits(id,owner_user_id,project_id,habit_key,rule,state,note_id)
      VALUES (gen_random_uuid(),${owner}::uuid,${project}::uuid,'ui_changes:show_screenshot',
        'Show one screenshot after UI changes.','approved',${habitNote}::uuid)`;
    yield* sql`INSERT INTO public.config_items(owner_user_id,kind,global_id,local_id,home_node_id,fields,revision) VALUES
      (${owner}::uuid,'project',${project},${project},'','{"fixture":"discard unused config fields"}',1),
      (${owner}::uuid,'worker','peer-worker','',${peer},'{"fixture":"peer-only worker metadata"}',2)`;
    yield* sql`INSERT INTO public.workers(id,owner_user_id,name,credential_hash) VALUES
      (${worker}::uuid,${owner}::uuid,'Home worker fixture','worker-hash'),
      (${foreignWorker}::uuid,${other}::uuid,'Foreign worker fixture','other-worker-hash')`;
    yield* sql`INSERT INTO public.project_workspaces(id,project_id,worker_id,root_path) VALUES
      (${workspace}::uuid,${project}::uuid,${worker}::uuid,'/home-workspace-fixture'),
      (gen_random_uuid(),${project}::uuid,${foreignWorker}::uuid,'/other-workspace-fixture')`;
    yield* sql`INSERT INTO public.checkout_heads(workspace_id,branch) VALUES
      (${workspace}::uuid,'derived-checkout-head')`;
    yield* sql`INSERT INTO public.worker_model_catalogs(worker_id,profiles) VALUES
      (${worker}::uuid,'[{"fixture":"derived model cache"}]')`;
    yield* sql`INSERT INTO public.worker_environments(worker_id,manual_tags,report) VALUES
      (${worker}::uuid,ARRAY['keep-tag'],'{"fixture":"derived worker report"}')`;
    yield* sql`INSERT INTO public.bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance,moved_to) VALUES
      (${movedBot}::uuid,${owner}::uuid,'moved bot fixture','{}','codex','native',${peer}),
      (${localBot}::uuid,${owner}::uuid,'home bot fixture','{}','codex','native',NULL)`;
    yield* seedTelegramHistory(sql, localBot);
    yield* sql`INSERT INTO public.computer_redirects(owner_user_id,kind,item_id,from_node_id,home_node_id,basis,home_name,moved_at) VALUES
      (${owner}::uuid,'bot',${movedBot}::uuid,${identity.nodeId},${peer},'local_move','Preserve departure route',now()),
      (${owner}::uuid,'bot',gen_random_uuid(),${peer},${relay},'former_home','Ignore relayed route',now())`;
    yield* sql`INSERT INTO public.computer_peers(owner_user_id,node_id,name,certificate,fingerprint)
      VALUES (${owner}::uuid,${peer},'Peer','peer cert fixture','peer fingerprint fixture')`;
    yield* sql`INSERT INTO public.computer_mirror_state(owner_user_id,origin_node_id) VALUES (${owner}::uuid,${peer})`;
    yield* sql`INSERT INTO public.computer_mirror_threads(owner_user_id,origin_node_id,generation,thread_id,snapshot,thread_metadata)
      SELECT owner_user_id,origin_node_id,generation,gen_random_uuid(),convert_to('mirror document fixture','UTF8'),''
      FROM public.computer_mirror_state`;
    yield* sql`INSERT INTO public.blobs(sha256,size_bytes,data) VALUES
      (${ownHash},${ownBlob.length},${ownBlob}),(${otherHash},${foreignBlob.length},${foreignBlob})`;
    yield* sql`INSERT INTO public.attachments(id,owner_user_id,sha256,name,mime_type,kind,size_bytes) VALUES
      (gen_random_uuid(),${owner}::uuid,${ownHash},'home.txt','text/plain','file',${ownBlob.length}),
      (gen_random_uuid(),${other}::uuid,${otherHash},'foreign.txt','text/plain','file',${foreignBlob.length})`;
    yield* sql`INSERT INTO public.secrets(id,owner_user_id,name,ciphertext,key_id,created_by) VALUES
      (${ownSecret}::uuid,${owner}::uuid,'approved',${ownCiphertext},'env-v1',${owner}::uuid),
      (${unapprovedSecret}::uuid,${owner}::uuid,'unapproved',${unapprovedCiphertext},'env-v1',${owner}::uuid),
      (${otherSecret}::uuid,${other}::uuid,'foreign',${foreignCiphertext},'env-v1',${other}::uuid)`;
    yield* sql`INSERT INTO public.gateway_relocation_fence (operation_id,state) VALUES (${operationId}::uuid,'drained')`;

    return { identity, privateEnvelope, ownHash };
  });
}

function sqlAt<A, E>(env: NodeJS.ProcessEnv, use: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>) {
  return Effect.runPromise(
    SqlClient.SqlClient.use(use).pipe(Effect.provide(databaseLayer(databaseUrl(env), "canopy-projection-fixture"))),
  );
}

test.skipIf(!dockerAvailable || !Bun.which("psql"))(
  "join projection scopes records, redacts envelopes and restricts secret reads to approval",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "canopy-projection-test-"));
    const source = await startPostgres({ migrated: true });
    const runtime = ManagedRuntime.make(source.layer);

    try {
      const runtimeConfig = await runtime.runPromise(PgClient.PgClient.use((client) => Effect.succeed(client.config)));

      const sourceEnv = {
        CANOPY_DATABASE_URL: `postgres://postgres:test@${runtimeConfig.host}:${runtimeConfig.port}/${runtimeConfig.database}`,
        CANOPY_SECRETS_KEY: secretKey.toString("base64"),
      };

      const fixture = await runtime.runPromise(SqlClient.SqlClient.use(seed));
      await runtime.dispose();

      const trialBundle = join(directory, "trial");
      const trial = await exportConsolidationProjection(sourceEnv, trialBundle, { operationId, offline: false });
      const bundle = join(directory, "final");
      const manifest = await exportConsolidationProjection(sourceEnv, bundle, { operationId, offline: true });

      expect(trial.fence).toBeNull();
      expect(manifest.archiveSha256).not.toBe(trial.archiveSha256);
      expect(manifest.source).toMatchObject({ nodeId: fixture.identity.nodeId, ownerUserId: owner });
      expect(await verifyConsolidationProjection(bundle)).toEqual(manifest);

      const archivePath = join(bundle, "database.dump");

      const [archive, manifestFile] = await Promise.all([
        readFile(archivePath, "utf8"),
        readFile(join(bundle, "manifest.json"), "utf8"),
      ]);

      const artifact = archive + manifestFile;
      expect(archive).toContain("Home project fixture");
      expect(archive).toContain("Allowed Telegram report");
      expect(archive).not.toContain("Out-of-scope Telegram author");
      expect(archive).not.toContain("Out-of-scope Telegram channel");
      expect(archive).toContain("Preserve departure route");
      expect(archive).toContain("/home-workspace-fixture");
      expect(archive).toContain("Show one screenshot after UI changes.");

      for (const secret of [
        secretKey,
        ownCiphertext,
        unapprovedCiphertext,
        foreignCiphertext,
        fixture.privateEnvelope,
        foreignBlob,
      ])
        expect(artifact).not.toContain(secret.toString("hex"));

      expect(artifact).not.toContain(secretKey.toString("base64"));

      for (const omitted of [
        other,
        "moved bot fixture",
        "Ignore relayed route",
        "peer-only worker metadata",
        "mirror document fixture",
        "derived model cache",
        "derived-checkout-head",
        "/other-workspace-fixture",
        "derived worker report",
        "discard unused config fields",
        "memory_reflection_settings",
        "memory_habits",
      ])
        expect(archive).not.toContain(omitted);

      await withTrialDatabase(sourceEnv, operationId, async (stagingEnv) => {
        expect(
          await materializeConsolidationProjection(stagingEnv, bundle, {
            operationId,
            targetDatabaseUrl: databaseUrl(sourceEnv),
          }),
        ).toEqual(manifest);
        await sqlAt(stagingEnv, (sql) =>
          Effect.gen(function* () {
            const secrets = yield* sql<{
              id: string;
              ciphertext: string | null;
            }>`SELECT id,ciphertext FROM public.secrets ORDER BY name`;

            expect(secrets).toEqual([
              { id: ownSecret, ciphertext: null },
              { id: unapprovedSecret, ciphertext: null },
            ]);
            expect(yield* sql`SELECT sha256,octet_length(data) AS bytes FROM public.blobs`).toEqual([
              { sha256: fixture.ownHash, bytes: ownBlob.length },
            ]);
            expect(yield* sql`SELECT manual_tags,report FROM public.worker_environments`).toEqual([
              { manual_tags: ["keep-tag"], report: {} },
            ]);
            expect(yield* sql`SELECT id,email FROM public.users`).toEqual([{ id: owner, email: "dev@localhost" }]);
            expect(yield* sql`SELECT operation_id,state FROM public.gateway_relocation_fence`).toEqual([
              { operation_id: operationId, state: "drained" },
            ]);
            expect(
              yield* sql`SELECT attname FROM pg_attribute WHERE attrelid='public.computer_identity'::regclass AND attname='private_key'`,
            ).toHaveLength(0);
          }),
        );
      });

      const approved = consolidationSecretId("secrets", JSON.stringify([ownSecret]), "ciphertext");
      const foreign = consolidationSecretId("secrets", JSON.stringify([otherSecret]), "ciphertext");
      const approval = { operationId, archiveSha256: manifest.archiveSha256, approvedSecretIds: [approved] };

      await sqlAt(sourceEnv, (sql) => sql`UPDATE public.gateway_relocation_fence SET state='committed'`);
      expect(await loadApprovedConsolidationSecrets(sourceEnv, bundle, approval)).toEqual([
        { id: approved, value: Buffer.from("approved fixture").toString("base64") },
      ]);
      await expect(
        loadApprovedConsolidationSecrets(sourceEnv, bundle, { ...approval, approvedSecretIds: [foreign] }),
      ).rejects.toThrow("missing from the final projection");

      await sqlAt(
        sourceEnv,
        (sql) =>
          sql`UPDATE public.secrets SET ciphertext=${encryptSecret(secretKey, "changed fixture")} WHERE id=${ownSecret}::uuid`,
      );
      await expect(loadApprovedConsolidationSecrets(sourceEnv, bundle, approval)).rejects.toThrow(
        "has changed since review",
      );

      await writeFile(archivePath, archive.replace("Home project fixture", "Fake project fixture"));
      await expect(verifyConsolidationProjection(bundle)).rejects.toThrow("checksum");
      await withTrialDatabase(sourceEnv, operationId, async (stagingEnv) => {
        await expect(
          materializeConsolidationProjection(stagingEnv, bundle, {
            operationId,
            targetDatabaseUrl: databaseUrl(sourceEnv),
          }),
        ).rejects.toThrow("checksum");
        const empty = await sqlAt(stagingEnv, (sql) => sql`SELECT to_regclass('public.users') AS users`);

        expect(empty).toEqual([{ users: null }]);
      });
    } finally {
      await runtime.dispose();
      await source.stop();
      await rm(directory, { force: true, recursive: true });
    }
  },
  60_000,
);

test.skipIf(!dockerAvailable)(
  "PostgreSQL consolidation recognizes each historical messenger schema and rejects a newer ledger",
  async () => {
    const pg = await startPostgres();
    const runtime = ManagedRuntime.make(pg.layer);

    try {
      const catalog = SqlClient.SqlClient.use(consolidationCatalog);

      for (const version of [243, 244, 245, 246]) {
        await runtime.runPromise(
          Migrator.make({})({
            loader: migrations.pipe(Effect.map((list) => list.filter(([id]) => id <= version))),
            table: "schema_migrations",
          }),
        );
        const { selected } = await runtime.runPromise(catalog);
        const routes = selected.findIndex((t) => t.name === "bot_channel_routes");
        const history = selected.findIndex((t) => t.name === "telegram_channel_history");
        expect(routes).toBeGreaterThanOrEqual(0);

        if (version < 245) expect(history).toBe(-1);
        else expect(history).toBeGreaterThan(routes);
        expect(selected.find((t) => t.name === "bot_messages")?.columns.includes("messenger_body")).toBe(
          version >= 246,
        );
      }

      await runtime.runPromise(
        SqlClient.SqlClient.use((sql) => sql`INSERT INTO schema_migrations(migration_id,name) VALUES(247,'future')`),
      );
      await expect(runtime.runPromise(catalog)).rejects.toThrow("newer migration than this release");
    } finally {
      await runtime.dispose();
      await pg.stop();
    }
  },
  30_000,
);
