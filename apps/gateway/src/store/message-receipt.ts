import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { NotFound } from "./errors.ts";
import { rowLock } from "./storage-sql.ts";
import { PENDING_PROVIDER_SWITCH } from "./turn-select.ts";

/** Everything a message's checks read that a writer changes under this thread's lock, read after the lock. */
export interface AdmissionState {
  pending_switch_id?: string | null;
  worker_id: string | null;
  cwd: string | null;
  provider: string;
  provider_profile_id: string | null;
  provider_binding_id: string | null;
  model: string;
  sandbox_digest: string;
  archived: boolean;
  deleted: boolean;
  rewind_pending_id: string | null;
  /** Bumped by every pull request link, unlink and account change: what citations are checked against. */
  pull_request_revision: string;
  import_mode: string | null;
  importing: boolean;
}

export function saveMessageReceipt(threadId: string, clientRequestId: string, response: Uint8Array) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO thread_message_receipts(thread_id,client_request_id,response)
            VALUES(${threadId.toLowerCase()},${clientRequestId},${response})`;
  });
}

export function readMessageReceipt(owner: string, threadId: string, clientRequestId: string, lock: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (lock) {
      const owned = yield* sql`SELECT id FROM threads WHERE id=${threadId}
          AND owner_user_id=${owner} AND purged_at IS NULL ${rowLock(sql)}`;

      if (!owned.length) return yield* Effect.fail(new NotFound("thread not found"));
    }

    // Separate from the lock: this snapshot follows it, so it sees what committed while the lock waited
    // (a receipt, an unlinked pull request, an import), not only the thread row itself.
    const rows = yield* sql<AdmissionState & { response: Uint8Array | null }>`SELECT r.response,t.worker_id,t.cwd,
        (SELECT u.id FROM turns u WHERE u.thread_id=t.id AND ${sql.literal(PENDING_PROVIDER_SWITCH)} ORDER BY u.ordinal DESC LIMIT 1) AS pending_switch_id,
        t.provider,t.provider_profile_id,t.provider_binding_id,coalesce(t.settings->>'model','') AS model,
        coalesce(t.settings->'sandboxProfile'->>'digest','') AS sandbox_digest,t.archived_at IS NOT NULL AS archived,
        t.deleted_at IS NOT NULL AS deleted,t.rewind_pending_id,CAST(t.pull_request_revision AS TEXT) AS pull_request_revision,
        (SELECT ti.mode FROM thread_imports ti WHERE ti.thread_id=t.id) AS import_mode,
        EXISTS(SELECT 1 FROM import_items i WHERE i.thread_id=t.id AND i.status IN ('pending','importing')) AS importing
        FROM threads t LEFT JOIN thread_message_receipts r ON r.thread_id=t.id AND r.client_request_id=${clientRequestId}
        WHERE t.id=${threadId} AND t.owner_user_id=${owner} AND t.purged_at IS NULL`;

    if (!rows.length) return yield* Effect.fail(new NotFound("thread not found"));
    const { response, ...state } = rows[0]!;

    return {
      state: {
        ...state,
        archived: Boolean(state.archived),
        deleted: Boolean(state.deleted),
        importing: Boolean(state.importing),
      },
      response: clientRequestId ? response : null,
    };
  });
}
