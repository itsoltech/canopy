import { rowLock } from "./storage-sql.ts";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { messageTimestamp, timestampParam } from "../sql-values.ts";
import { ui, type ThreadSecretDelivery, type ThreadSecretReceipt } from "@canopy/contracts";
import type { AgentBusArgs } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { CallSource } from "./agent-bus.ts";
import { Invalid, NotFound } from "./errors.ts";
import { encryptSecret, SECRETS_KEY_ID } from "@canopy/db/secrets";
import { manualSecretExpiry, secretMaintenance } from "./secret-maintenance.ts";
import { secretDeliveries } from "./secret-deliveries.ts";
import type { ProjectSecretLease } from "./project-lease-queries.ts";
import type { LoginDecision } from "./project-login-leases.ts";

type Fx<A> = Effect.Effect<A, SqlError.SqlError | Invalid | NotFound>;

export interface ThreadSecretRow {
  worker_cwd?: string;
  id: string;
  thread_id: string;
  turn_id: string;
  call_id: string;
  label: string;
  description: string;
  placeholder: string;
  name: string;
  status: string;
  ciphertext: Uint8Array | null;
  expires_at: Date | string | null;
  revision: number;
  applied_revision: number;
  file_path: string | null;
}

export interface ThreadSecretsStore {
  requestSecret(source: CallSource, args: AgentBusArgs["request_secret"]): Fx<ThreadSecretRow>;
  threadSecrets(ownerId: string, threadId: string): Fx<ui.ThreadSecret[]>;
  secretResult(threadId: string, requestId: string): Fx<JsonValue>;
  answerSecret(ownerId: string, requestId: string, value: string, decline: boolean, ttlMs: number): Fx<ThreadSecretRow>;
  revokeSecret(ownerId: string, requestId: string): Fx<ThreadSecretRow>;
  secretMaintenance(ownerId: string): ReturnType<typeof secretMaintenance>;
  expireSecrets(ownerId: string): Fx<readonly ThreadSecretRow[]>;
  secretDeliveries(workerId: string, reset?: boolean): Fx<ThreadSecretDelivery[]>;
  secretReceipt(workerId: string, receipt: ThreadSecretReceipt): Fx<void>;
}

const owned = (sql: SqlClient.SqlClient, ownerId: string, id: string) =>
  Effect.gen(function* () {
    const rows = yield* sql<ThreadSecretRow>`SELECT s.* FROM thread_secrets s JOIN threads t ON t.id = s.thread_id
    WHERE s.id = ${id} AND t.owner_user_id = ${ownerId} AND t.deleted_at IS NULL ${rowLock(sql, sql`FOR UPDATE OF s`)}`;

    if (!rows[0]) return yield* Effect.fail(new NotFound("secret request not found"));

    return rows[0];
  });

const requestSecret = (sql: SqlClient.SqlClient, source: CallSource, args: AgentBusArgs["request_secret"]) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const [thread] = yield* sql<{ id: string }>`SELECT id FROM threads WHERE id = ${source.threadId}
    AND worker_id IS NOT NULL AND provider <> 'acp' AND deleted_at IS NULL AND archived_at IS NULL ${rowLock(sql)}`;

      if (!thread) return yield* Effect.fail(new NotFound("active worker thread not found"));

      if (args.request_id) {
        const rows =
          yield* sql<ThreadSecretRow>`SELECT * FROM thread_secrets WHERE id = ${args.request_id} AND thread_id = ${source.threadId}`;

        if (!rows[0]) return yield* Effect.fail(new NotFound("secret request not found in this thread"));

        return rows[0];
      }

      const existing = yield* sql<ThreadSecretRow>`SELECT * FROM thread_secrets WHERE thread_id = ${source.threadId}
    AND (call_id = ${source.callId} OR (status = 'pending' AND label = ${args.label ?? null})) ORDER BY created_at LIMIT 1`;

      if (existing[0]) return existing[0];

      const [turn] = yield* sql<{
        id: string;
      }>`SELECT id FROM turns WHERE id = ${source.turnId || null} AND thread_id = ${source.threadId} AND status = 'running'`;

      if (!turn) return yield* Effect.fail(new Invalid("request_secret requires a running turn"));

      const callId = source.callId.toLowerCase();

      const rows =
        yield* sql<ThreadSecretRow>`INSERT INTO thread_secrets(id, thread_id, turn_id, call_id, label, description, placeholder, name)
    VALUES (${callId}, ${thread.id}, ${turn.id}, ${callId},
      ${args.label ?? ""}, ${args.description ?? ""}, ${args.placeholder ?? ""}, ${args.name ?? ""}) RETURNING *`;

      return rows[0]!;
    }),
  );

type SecretMetadata = Pick<
  ThreadSecretRow,
  "id" | "thread_id" | "label" | "description" | "placeholder" | "name" | "status" | "expires_at"
> & { project_secret?: string; kind?: string; origin?: string | null; access?: string };

export function toUiThreadSecret(row: SecretMetadata): ui.ThreadSecret {
  return create(ui.ThreadSecretSchema, {
    requestId: row.id,
    threadId: row.thread_id,
    label: row.label,
    description: row.description,
    placeholder: row.placeholder,
    name: row.name,
    projectSecret: row.project_secret ?? "",
    status: row.status,
    ...(row.kind && { kind: row.kind }),
    ...(row.origin && { origin: row.origin }),
    ...(row.access && { access: row.access }),
    ...(row.expires_at && { expiresAt: messageTimestamp(row.expires_at) }),
  });
}

export function toUiProjectSecretLease(row: ProjectSecretLease): ui.ThreadSecret {
  return toUiThreadSecret({
    ...row,
    label: row.name,
    description: "",
    placeholder: "",
    project_secret: row.name,
    kind: row.login ? "login" : "value",
  });
}

/** A login's answer for the turn; `allowed` shows as `saved`, like a granted secret. */
export function toUiLoginDecision(row: LoginDecision): ui.ThreadSecret {
  return toUiThreadSecret({
    ...row,
    status: row.status === "allowed" ? "saved" : row.status,
    label: row.name,
    description: "",
    placeholder: "",
    project_secret: row.name,
    kind: "login",
    expires_at: null,
  });
}

/** Values never enter normal interactions, agent-bus arguments/results or worker_commands. */
export function threadSecretsStore(sql: SqlClient.SqlClient, key: Buffer): ThreadSecretsStore {
  return {
    requestSecret: (source, args) => requestSecret(sql, source, args),
    threadSecrets: (ownerId, threadId) =>
      Effect.gen(function* () {
        const rows = yield* sql<SecretMetadata>`WITH owned AS (
          SELECT id FROM threads WHERE id=${threadId} AND owner_user_id=${ownerId} AND deleted_at IS NULL
        )
        SELECT s.id AS id,s.thread_id,s.label,s.description,s.placeholder,s.name,s.status,s.expires_at,
          '' AS project_secret,'' AS kind,CAST(NULL AS TEXT) AS origin,'' AS access,s.created_at AS created_at
          FROM thread_secrets s JOIN owned t ON t.id=s.thread_id
        UNION ALL
        SELECT l.id,l.thread_id,l.name,'','',l.name,l.status,l.expires_at,l.name,'value',NULL,'',l.created_at
          FROM project_secret_leases l JOIN owned t ON t.id=l.thread_id
          WHERE l.owner_user_id=${ownerId} AND NOT l.login
        UNION ALL
        SELECT d.id,d.thread_id,d.name,'','',d.name,CASE WHEN d.status='allowed' THEN 'saved' ELSE d.status END,
          NULL,d.name,'login',d.origin,d.access,d.created_at
          FROM project_login_decisions d JOIN owned t ON t.id=d.thread_id WHERE d.owner_user_id=${ownerId}
        ORDER BY created_at,id`;

        return rows.map(toUiThreadSecret);
      }),
    secretResult: (threadId, id) =>
      Effect.gen(function* () {
        const rows = yield* sql<
          Pick<
            ThreadSecretRow,
            "id" | "status" | "name" | "expires_at" | "revision" | "applied_revision" | "file_path"
          > & { replay_pending: boolean }
        >`SELECT id,status,name,expires_at,revision,applied_revision,file_path,
          EXISTS(SELECT 1 FROM threads t JOIN worker_secret_replays r ON r.worker_id=t.worker_id
            WHERE t.id=s.thread_id AND (r.last_id IS NULL OR s.id>r.last_id)) AS replay_pending
          FROM thread_secrets s WHERE id = ${id} AND thread_id = ${threadId}`;

        const row = rows[0];

        if (!row) return yield* Effect.fail(new NotFound("secret request not found in this thread"));
        const base = { request_id: row.id, status: row.status };

        if (row.status !== "saved") return base;

        if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) return { ...base, status: "expired" };

        if (row.replay_pending || row.applied_revision !== row.revision || !row.file_path)
          return { ...base, status: "pending", delivery: "waiting_for_worker" };

        return {
          ...base,
          file: row.file_path,
          expires_at: new Date(row.expires_at).toISOString(),
          ...(row.name && { name: row.name }),
          instructions:
            "Read this file only inside commands, e.g. TOKEN=\"$(cat '<file>')\" program. Never print, echo, log or read the value into model context. Do not share it with other threads.",
        };
      }),
    answerSecret: (ownerId, id, value, decline, ttlMs) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // Validate without including the supplied data in errors (including Effect/SQL errors).
          if (
            (!decline && (!value.length || Buffer.byteLength(value, "utf8") > 32768 || value.includes("\0"))) ||
            (decline && value.length > 0)
          ) {
            return yield* Effect.fail(
              new Invalid("provide a secret of 1–32768 bytes without NUL, or decline without a value"),
            );
          }

          const row = yield* owned(sql, ownerId, id);

          // Transport retries are safe; a second answer cannot overwrite an accepted secret.
          if (row.status !== "pending") return row;

          const live =
            yield* sql`SELECT id FROM threads WHERE id = ${row.thread_id} AND provider <> 'acp' AND archived_at IS NULL AND deleted_at IS NULL`;

          if (!live[0]) return yield* Effect.fail(new Invalid("this thread is no longer active"));
          const ciphertext = decline ? null : encryptSecret(key, value);

          const rows = yield* sql<ThreadSecretRow>`UPDATE thread_secrets SET status = ${decline ? "declined" : "saved"},
        ciphertext = ${ciphertext}, key_id = ${decline ? null : SECRETS_KEY_ID},
        expires_at = ${timestampParam(sql, decline ? null : new Date(Date.now() + ttlMs))}, revision = ${decline ? 0 : 1}
        WHERE id = ${id} RETURNING *`;

          return rows[0]!;
        }),
      ),
    revokeSecret: (ownerId, id) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const row = yield* owned(sql, ownerId, id);

          if (row.status !== "saved" && row.status !== "pending") return row;

          const rows = yield* sql<ThreadSecretRow>`UPDATE thread_secrets SET status = 'revoked', ciphertext = NULL,
        key_id = NULL, file_path = NULL, revision = revision + 1 WHERE id = ${id} RETURNING *`;

          return rows[0]!;
        }),
      ),
    secretMaintenance: (ownerId) => secretMaintenance(sql, ownerId),
    expireSecrets: (ownerId) => sql<ThreadSecretRow>`UPDATE thread_secrets SET status = 'expired', ciphertext = NULL,
      key_id = NULL, file_path = NULL, revision = revision + 1 WHERE id IN (
        SELECT s.id FROM thread_secrets s JOIN threads t ON t.id=s.thread_id
        WHERE t.owner_user_id=${ownerId} AND ${manualSecretExpiry(sql)}
        ORDER BY s.id LIMIT 256 ${rowLock(sql, sql`FOR UPDATE OF s SKIP LOCKED`)}) RETURNING *`,
    secretDeliveries: (workerId, reset = false) => secretDeliveries(sql, key, workerId.toLowerCase(), reset),
    secretReceipt: (workerId, receipt) =>
      Effect.gen(function* () {
        if (!receipt.applied || receipt.file.length > 4096) return;
        yield* sql`UPDATE thread_secrets AS s SET applied_revision = ${receipt.revision}, file_path = ${receipt.file || null}
        FROM threads t WHERE t.id = s.thread_id AND t.worker_id = ${workerId}
          AND s.thread_id = ${receipt.threadId} AND s.id = ${receipt.requestId} AND s.revision = ${receipt.revision}`;
      }),
  };
}
