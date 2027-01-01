import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import { Database } from "bun:sqlite";
import { Schema } from "effect";
import { sqliteArchiveVersion, publishSqliteRestore } from "@canopy/db/sqlite-bootstrap";
import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { decryptSecret, loadSecretsKey } from "@canopy/db/secrets";
import { openRelocationDatabase } from "./sqlite-relocation.ts";

export interface SqliteSnapshot {
  engine: "sqlite";
  sqliteSchemaVersion: number;
  schemaMigration: number;
  nodeId: string | null;
  certificateSha256: string | null;
  encryptedKeySha256: string | null;
}

export interface RestoreReceipt {
  runId: string;
  archiveSha256: string;
}

const ownerError = "CANOPY_DEV_USER_EMAIL must select the gateway's existing database owner.";

const decodeReceipt = Schema.decodeUnknownSync(
  Schema.Struct({
    runId: Schema.String.check(Schema.isUUID()),
    archiveSha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  }),
);

function validateReceipt(receipt: RestoreReceipt) {
  const result = decodeReceipt(receipt);

  return { ...result, runId: result.runId.toLowerCase() };
}

/** Signed manifests name the final PostgreSQL migration each SQLite schema was derived from. */
export function sqliteSchemaMigration(version: number) {
  return version === 1 ? 243 : 246;
}

function verifiedIdentity(
  identity: { nodeId: string; certificate: string; privateKey: string } | undefined,
  env: NodeJS.ProcessEnv,
) {
  if (!identity) return { nodeId: null, certificateSha256: null, encryptedKeySha256: null };

  try {
    const certificate = new X509Certificate(identity.certificate);
    const encrypted = Buffer.from(identity.privateKey, "hex");
    const privateKey = createPrivateKey(decryptSecret(loadSecretsKey(env), encrypted));

    const nodeId = createHash("sha256")
      .update(certificate.publicKey.export({ type: "spki", format: "der" }))
      .digest("hex");

    const now = Date.now();

    if (
      nodeId !== identity.nodeId ||
      !certificate.checkPrivateKey(privateKey) ||
      !certificate.verify(certificate.publicKey) ||
      now < Date.parse(certificate.validFrom) ||
      now >= Date.parse(certificate.validTo)
    )
      throw new Error();

    return {
      nodeId,
      certificateSha256: createHash("sha256").update(certificate.raw).digest("hex"),
      encryptedKeySha256: createHash("sha256").update(encrypted).digest("hex"),
    };
  } catch {
    throw new DatabaseMigrationError(
      "Check that CANOPY_SECRETS_KEY matches the database gateway identity and certificate.",
    );
  }
}

function snapshot(db: Database, env: NodeJS.ProcessEnv, version = sqliteArchiveVersion(db)): SqliteSnapshot {
  const owner = db
    .query<{ id: string }, [string]>("SELECT id FROM users WHERE email=?")
    .get(env["CANOPY_DEV_USER_EMAIL"] ?? "dev@localhost");

  if (!owner) throw new DatabaseMigrationError(ownerError);

  const rows = db
    .query<{ owner: string; nodeId: string; certificate: string; privateKey: string }, []>(
      "SELECT owner_user_id AS owner,node_id AS nodeId,certificate,hex(private_key) AS privateKey FROM computer_identity",
    )
    .all();

  const identity = rows[0];

  if (rows.length > 1 || (identity && identity.owner !== owner.id)) throw new DatabaseMigrationError(ownerError);

  return {
    engine: "sqlite",
    sqliteSchemaVersion: version,
    schemaMigration: sqliteSchemaMigration(version),
    ...verifiedIdentity(identity, env),
  };
}

export function sqliteMetadata(path: string, env: NodeJS.ProcessEnv) {
  using db = openRelocationDatabase(path, 5000, true);

  return db.transaction(() => snapshot(db, env)).deferred();
}

export function dumpSqlite(path: string, archive: string) {
  using db = openRelocationDatabase(path, 5000, true);
  db.query("VACUUM INTO ?").run(archive);
}

export function inspectSqliteArchive(archive: string, env: NodeJS.ProcessEnv) {
  using db = new Database(archive, { readonly: true });
  const version = sqliteArchiveVersion(db);

  if (
    db.query<{ integrity_check: string }, []>("PRAGMA integrity_check(1)").get()?.integrity_check !== "ok" ||
    db.query("PRAGMA foreign_key_check").get() ||
    !db.query("SELECT 1 FROM canopy_database_identity WHERE singleton=1").get()
  )
    throw new DatabaseMigrationError("The SQLite archive failed database integrity verification.");

  return snapshot(db, env, version);
}

export async function restoreSqliteArchive(path: string, image: string, digest: string, receipt?: RestoreReceipt) {
  if (receipt) {
    const expected = validateReceipt(receipt);
    using db = new Database(image, { readwrite: true });
    sqliteArchiveVersion(db);
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
    db.transaction(() => {
      if (
        !db.query("SELECT 1 FROM gateway_relocation_fence WHERE operation_id=? AND state='drained'").get(expected.runId)
      )
        throw new DatabaseMigrationError("The final archive must contain the matching drained gateway fence.");
      db.query("INSERT INTO gateway_relocation_receipts(run_id,archive_sha256) VALUES(?,?)").run(
        expected.runId,
        expected.archiveSha256,
      );
    }).immediate();
  }

  await publishSqliteRestore(path, image, { archiveSha256: digest, ...(receipt && { runId: receipt.runId }) });
}
