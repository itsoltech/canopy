import { databaseNow, isSqlite, rowLock } from "./storage-sql.ts";
import { withSqliteContext } from "@canopy/db/sqlite-client";
import { rewindRows, type RewindRow } from "./rewind-record.ts";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { CommandResultSchema, NoticeLevel, ThreadEventSchema, type CommandResult } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { insertEvent } from "./ingest-events.ts";

/** Never ACK the outbox separately: a crash must replay the worker's remembered result. */
export const completeRewind = (sql: SqlClient.SqlClient, commandId: string, result: CommandResult) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const found = (yield* sql<RewindRow>`SELECT * FROM thread_rewinds WHERE command_id=${commandId}`.pipe(
        rewindRows(sql),
      ))[0];

      if (!found) return undefined;

      const thread = (yield* sql<{
        last_seq: string;
        provider_binding_id: string | null;
      }>`SELECT CAST(last_seq AS TEXT) AS last_seq,provider_binding_id FROM threads WHERE id=${found.thread_id} ${rowLock(sql, sql`FOR UPDATE`)}`)[0];

      const row =
        (yield* sql<RewindRow>`SELECT * FROM thread_rewinds WHERE id=${found.id} ${rowLock(sql, sql`FOR UPDATE`)}`.pipe(
          rewindRows(sql),
        ))[0];

      if (!thread || !row || !["pending", "restoring"].includes(row.status)) return undefined;
      const restore = row.status === "restoring";
      const native = result.rewind?.providerThreadId;
      const proof = result.rewind?.providerBindingId ?? "";

      const changedProfile =
        row.source_binding?.provider !== row.replacement_binding?.provider ||
        row.source_binding?.profileId !== row.replacement_binding?.profileId;

      const generation = proof === commandId ? proof : null;
      // A downlevel worker can rewind its initial session. Only a journaled binding receipt advances
      // the generation, including when an ACK is replayed by a different worker version.
      const confirmed = generation !== null || (!proof && !thread.provider_binding_id && !changedProfile);
      const ok = result.ok && Boolean(native) && confirmed && (!restore || native === row.source_provider_thread_id);
      const error = ok ? "" : result.errorMessage || "The agent could not rewind this thread. Try again.";
      const seq = BigInt(thread.last_seq) + 1n;

      const turns = ok
        ? yield* sql<{ id: string }>`UPDATE turns SET
      rewind_id=${restore ? null : row.id},
      status=CASE WHEN status='running' THEN 'interrupted' ELSE status END,
      interrupt_source=CASE WHEN status='running' THEN 'system' ELSE interrupt_source END,
      interrupt_reason=CASE WHEN status='running' THEN 'Message rewound' ELSE interrupt_reason END,
      completed_at=CASE WHEN status='running' THEN ${databaseNow(sql)} ELSE completed_at END
      WHERE thread_id=${row.thread_id} AND
        (CASE WHEN ${restore} THEN rewind_id=${row.id}
          ELSE rewind_id IS NULL AND ordinal>=(SELECT ordinal FROM turns WHERE id=${row.turn_id}) END)
      RETURNING id`
        : [];

      const status = ok ? (restore ? "restored" : "completed") : restore ? "completed" : "failed";
      yield* sql`UPDATE thread_rewinds SET status=${status},error=${error || null},completed_at=${databaseNow(sql)},
      replacement_binding=CASE WHEN ${ok && !restore && !generation} THEN ${isSqlite(sql) ? sql`json_set(replacement_binding,'$.generation','')` : sql`jsonb_set(replacement_binding,'{generation}','""')`} ELSE replacement_binding END,
      completed_seq=CASE WHEN ${ok && !restore} THEN ${seq} ELSE completed_seq END,
      restored_seq=CASE WHEN ${ok && restore} THEN ${seq} ELSE restored_seq END,
      replacement_provider_thread_id=CASE WHEN ${ok && !restore} THEN ${native ?? null} ELSE replacement_provider_thread_id END
      WHERE id=${row.id}`;

      const event = create(ThreadEventSchema, {
        eventId: Bun.randomUUIDv7(),
        threadId: row.thread_id,
        occurredAt: timestampNow(),
        body: {
          case: "notice",
          value: {
            level: ok ? NoticeLevel.INFO : NoticeLevel.WARNING,
            code: ok ? (restore ? "thread_rewind_restored" : "thread_rewound") : "thread_rewind_failed",
            message: ok
              ? restore
                ? "Rewound messages restored. Files stay as they are."
                : "Messages rewound."
              : error,
            dataJson: JSON.stringify({ rewind_id: row.id, turn_ids: turns.map((turn) => turn.id) }),
          },
        },
      });

      yield* insertEvent(sql, row.thread_id, seq, event, "gateway");
      yield* sql`UPDATE worker_commands SET status=${ok ? "completed" : "failed"},
      result=${JSON.stringify(toJson(CommandResultSchema, result))},completed_at=${databaseNow(sql)} WHERE id=${commandId}`;
      const binding = restore ? row.source_binding : row.replacement_binding;

      const update = sql`UPDATE threads SET context_usage=CASE WHEN ${ok} THEN NULL ELSE context_usage END,
        ${ok && binding && generation ? sql`provider_binding_id=${generation},` : sql``}
        ${
          ok && changedProfile && binding
            ? sql`provider=${binding.provider},provider_profile_id=nullif(${binding.profileId},'native'),
          settings=${
            isSqlite(sql)
              ? sql`json_set(settings,'$.model',${binding.model},'$.effort',${binding.effort},'$.serviceTier',${binding.serviceTier})`
              : sql`settings || ${JSON.stringify({ model: binding.model, effort: binding.effort, serviceTier: binding.serviceTier })}::jsonb`
          },`
            : sql``
        }
        provider_thread_id=CASE WHEN ${ok} THEN ${native ?? null} ELSE provider_thread_id END,
      title_context=CASE WHEN ${ok && !restore} THEN '' ELSE title_context END,
      title_revision=title_revision+CASE WHEN ${ok && !restore} THEN 1 ELSE 0 END,
      ${
        isSqlite(sql)
          ? sql`policy_paused_turn_id=CASE WHEN EXISTS (SELECT 1 FROM turns u WHERE u.id=threads.policy_paused_turn_id
        AND u.rewind_id IS NOT NULL) THEN NULL ELSE policy_paused_turn_id END,`
          : sql``
      }
      rewind_pending_id=NULL,last_seq=${seq},status=CASE WHEN ${ok} THEN 'idle' ELSE status END
      WHERE id=${row.thread_id}`;

      if (ok && binding && generation && isSqlite(sql)) {
        yield* withSqliteContext(sql, "canopy.thread_rewind_binding", row.id, update);
      } else {
        if (ok && binding && generation) yield* sql`SELECT set_config('canopy.thread_rewind_binding',${row.id},true)`;
        yield* update;
      }

      return { threadId: row.thread_id, turns: turns.map((turn) => turn.id), event, seq };
    }),
  );
