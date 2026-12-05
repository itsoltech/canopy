import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { operationRows } from "../bots/store-operations.ts";
import { resetPrivateMessageFloor } from "../bots/reset-conversation-scope.ts";
import { ownerBotInput } from "../messengers/owner-turn.ts";
import { ownerModule } from "../store/module-access.ts";
import type { FinishRow, FinishSource } from "./types.ts";

interface BotSourceRow {
  provider: string;
  provider_instance: string;
  model: string;
  worker_id: string;
  payload: Uint8Array;
  request: string;
  answer: string;
  history_generation: string;
  waiting: number;
  needs_user: number;
  finished_at: string;
  total_calls: number;
  has_shared_material: number;
}

export function botFinishSource(
  sql: SqlClient.SqlClient,
  job: Pick<FinishRow, "source_id" | "actor_id" | "owner_user_id">,
  historical = false,
) {
  return Effect.gen(function* () {
    const [row] =
      yield* sql<BotSourceRow>`SELECT h.worker_id,c.payload,b.provider,b.provider_instance,b.configuration->>'model' AS model,m.text AS request,a.text AS answer,
      b.history_generation,t.finished_at,(SELECT count(*) FROM bot_tool_calls k WHERE k.turn_id=t.id) AS total_calls,
      (json_array_length(m.attachments)>0 OR json_array_length(m.quotes)>0) AS has_shared_material,
      EXISTS(SELECT 1 FROM bot_approvals q WHERE q.bot_id=b.id AND q.turn_id=t.id AND q.status='pending') AS needs_user,
      EXISTS(SELECT 1 FROM bot_thread_watches w JOIN bot_tool_calls k ON k.id=w.call_id
        WHERE k.turn_id=t.id AND w.bot_id=b.id AND NOT w.delivered) AS waiting
      FROM bot_turns t JOIN bots b ON b.id=t.bot_id JOIN bot_messages m ON m.turn_id=t.id
      JOIN bot_messages a ON a.turn_id=t.id AND a.bot_id=b.id AND a.message_key='answer' AND a.recipient_id='user'
      JOIN bot_harness_turns h ON h.turn_id=t.id AND h.bot_id=b.id
      JOIN worker_commands c ON c.id=h.command_id AND c.worker_id=h.worker_id AND c.payload_pruned_at IS NULL
      JOIN workers worker ON worker.id=h.worker_id AND worker.archived_at IS NULL AND worker.revoked_at IS NULL
        AND (worker.owner_user_id IS NULL OR worker.owner_user_id=b.owner_user_id)
      WHERE t.id=${job.source_id} AND b.id=${job.actor_id} AND t.status='completed' AND b.owner_user_id=${job.owner_user_id}
        AND (nullif(b.configuration->>'workerId','') IS NULL OR b.configuration->>'workerId'=h.worker_id)
        AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL AND ${ownerModule(sql, job.owner_user_id, "bots")}
        AND ${ownerBotInput(sql)} AND ${resetPrivateMessageFloor(sql, job.actor_id)}
        AND (${historical} OR NOT EXISTS(SELECT 1 FROM bot_messages newer JOIN bot_turns t2 ON t2.id=newer.turn_id
          WHERE newer.bot_id=b.id AND newer.seq>m.seq AND newer.sender_id='user' AND t2.conversation_id IS NULL
          AND newer.turn_id<>t.id AND newer.kind='message'))`;

    if (!row) return;

    const run = yield* Effect.try(() => fromBinary(CommandSchema, row.payload).kind).pipe(
      Effect.orElseSucceed(() => undefined),
    );

    if (
      run?.case !== "runBotTurn" ||
      run.value.botId !== job.actor_id ||
      run.value.turnId !== job.source_id ||
      providerOf(row.provider) !== run.value.provider ||
      row.provider_instance !== run.value.profileId ||
      row.model !== run.value.model ||
      run.value.room
    )
      return;
    const turn = { id: job.source_id, bot_id: job.actor_id };
    const receipts = yield* operationRows(sql, job.owner_user_id, turn, { turnId: job.source_id, limit: 16 });

    const steers = yield* sql<{ text: string }>`SELECT text FROM bot_messages WHERE turn_id=${job.source_id}
      AND bot_id=${job.actor_id} AND sender_id='user' AND message_key LIKE 'steer:%' ORDER BY seq`;

    const evidence = receipts.slice(0, 16).map((receipt) => ({
      id: receipt.operation_id,
      text: `${receipt.tool}: ${receipt.outcome}`,
      verify: true,
      ...(receipt.outcome === "unknown" && { uncertain: true }),
    }));

    const unknownWrite = receipts.some((receipt) => receipt.outcome === "unknown");

    return {
      workerId: row.worker_id,
      provider: run.value.provider,
      profileId: run.value.profileId,
      model: run.value.model,
      request: [row.request, ...steers.map((s) => s.text)].join("\n"),
      answer: row.answer,
      revision: JSON.stringify([row.finished_at, row.history_generation]),
      evidence,
      partial: Boolean(row.has_shared_material) || receipts.length > 16 || receipts.length < row.total_calls,
      ...(row.needs_user
        ? { blocked: "needs_user" }
        : row.waiting
          ? { blocked: "waiting" }
          : unknownWrite
            ? { blocked: "unknown" }
            : {}),
    } satisfies FinishSource;
  });
}

/** The correction is a new visible message attached to the original turn. It has no outbound/agent trigger. */
export function publishBotFinish(sql: SqlClient.SqlClient, job: FinishRow, text: string) {
  return Effect.gen(function* () {
    yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,kind,text)
      VALUES(${Bun.randomUUIDv7()},${job.actor_id},${job.source_id},'finish-correction',${job.actor_id},'user','message',${text})
      ON CONFLICT(turn_id,message_key) DO NOTHING`;
    yield* sql`UPDATE bots SET revision=revision+1 WHERE id=${job.actor_id} AND owner_user_id=${job.owner_user_id}`;
  });
}
