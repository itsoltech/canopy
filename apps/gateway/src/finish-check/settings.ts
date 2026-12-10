import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { finishPacket } from "./assessment.ts";
import { finishPolicy } from "./policy.ts";
import { finishSource } from "./sources.ts";
import type { FinishScope, FinishRow } from "./types.ts";

export { finishPolicy, setFinishPolicy } from "./policy.ts";

interface FindingRow extends FinishRow {
  verdict: string;
  decision: string;
  requirement: string;
  gap: string;
}

/** Never expose shadow or stale evidence, including metadata about a revoked source. */
export function finishFindings(sql: SqlClient.SqlClient, owner: string, scope: FinishScope, id: string) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* finishPolicy(sql, owner, scope, id);
      const kind = scope === "project" ? "thread" : scope;

      const rows = yield* sql<FindingRow>`SELECT * FROM finish_checks WHERE owner_user_id=${owner} AND scope_id=${id}
      AND kind=${kind} AND state='finished' AND mode<>'shadow' AND verdict='continue' AND gap<>''
      ORDER BY created_ms DESC LIMIT 50`;

      const findings = [];

      for (const job of rows) {
        const source = yield* finishSource(sql, job, true);

        if (!source || finishPacket(source).digest !== job.digest) continue;
        let originalEntryId = "";
        let correctionEntryId = "";

        if (job.kind !== "thread") {
          const entries =
            job.kind === "room"
              ? yield* sql<{ id: string; original: number }>`SELECT id,kind='result' AS original
            FROM bot_room_entries WHERE work_id=${job.source_id} AND room_id=${id} AND author_bot_id=${job.actor_id}
              AND kind IN ('result','correction')`
              : yield* sql<{
                  id: string;
                  original: number;
                }>`SELECT id,message_key='answer' AS original FROM bot_messages
              WHERE turn_id=${job.source_id} AND bot_id=${job.actor_id} AND recipient_id='user'
                AND message_key IN ('answer','finish-correction')`;

          originalEntryId = entries.find((e) => e.original)?.id ?? "";
          correctionEntryId = entries.find((e) => !e.original)?.id ?? "";
        }

        findings.push({
          originalEntryId,
          correctionEntryId,
          id: job.id,
          sourceId: job.source_id,
          actorId: job.actor_id,
          createdAtMs: job.created_ms,
          verdict: job.verdict,
          decision: job.decision,
          requirement: job.requirement,
          gap: job.gap,
        });
      }

      return findings;
    }),
  );
}
