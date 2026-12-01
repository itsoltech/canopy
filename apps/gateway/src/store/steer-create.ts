import { bindTurnAttachments } from "./attachments.ts";
import { rowLock } from "./storage-sql.ts";
import { TRANSFER_BUSY } from "./errors.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound } from "./errors.ts";
import type { SteerStore } from "./steers.ts";

/** Claim each file with the message, atomically; the containing turn scopes worker blob access. */
export function createSteer(sql: SqlClient.SqlClient, request: Parameters<SteerStore["Service"]["create"]>[0]) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const {
        threadId,
        turnId,
        text,
        userId,
        clientRequestId,
        model,
        effort,
        serviceTier = "",
        permissionMode,
        input,
        linked,
      } = request;

      const admission = yield* sql<{
        rewind_pending_id: string | null;
        transfer_pending_id: string | null;
        last_seq: string;
      }>`SELECT rewind_pending_id,transfer_pending_id,CAST(last_seq AS TEXT) AS last_seq FROM threads
        WHERE id = ${threadId} AND owner_user_id=${userId} ${rowLock(sql)}`;

      const thread = admission[0];

      if (!thread) return yield* Effect.fail(new NotFound("thread not found"));

      if (thread.rewind_pending_id)
        return yield* Effect.fail(new Invalid("This thread is rewinding. Wait for it to finish."));

      if (thread.transfer_pending_id) return yield* Effect.fail(new Invalid(TRANSFER_BUSY));
      const id = Bun.randomUUIDv7();
      // Admission order survives even a failed steer with no user_message or fallback turn.
      const stored = { ...(input ?? { text }), admittedAfterSeq: String(thread.last_seq) };

      const rows = yield* sql<{ id: string }>`
        INSERT INTO turn_steers (id, thread_id, turn_id, input, author_user_id, client_request_id, model, effort, service_tier, permission_mode, linked_call_id, hops)
        VALUES (${id}, ${threadId}, ${turnId}, ${JSON.stringify(stored)}, ${linked ? null : userId},
                ${clientRequestId || null}, ${model}, ${effort}, ${serviceTier}, ${permissionMode}, ${linked?.callId ?? null}, ${linked?.hops ?? 0})
        ON CONFLICT (thread_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING RETURNING id`;

      if (!rows[0]) {
        const existing = yield* sql<{ id: string }>`SELECT id FROM turn_steers
          WHERE thread_id = ${threadId} AND client_request_id = ${clientRequestId}`;

        return existing[0]?.id ?? (yield* Effect.fail(new NotFound("steer not found")));
      }

      yield* bindTurnAttachments(sql, userId, threadId, turnId, input?.attachments ?? []);

      return rows[0].id;
    }),
  );
}
