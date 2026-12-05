import { timestampDate } from "@bufbuild/protobuf/wkt";
import { harnessOf } from "@canopy/domain/harnesses";
import { eventUsage } from "../store/ingest-outcomes.ts";
import { recordUsage } from "../usage/accounting.ts";
import { TurnOutcome, type Provider, type ThreadEvent } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { completedHarnessReply, updateHarnessItems } from "../bots/harness-items.ts";
import { enqueueFinishCheck } from "../finish-check/admission.ts";
import { settleRoomJob } from "./execution.ts";
import { isDenied, roomJobAuthority } from "./access.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";
import { settleRoomAction } from "./activity.ts";

const itemsFromJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);

/** Only a completed top-level answer may be published. Private worker notices and tool results stay off the room timeline. */
function finishRoomRun(sql: SqlClient.SqlClient, owner: string, id: string, outcome: TurnOutcome, text: string) {
  return Effect.gen(function* () {
    const authority = yield* roomJobAuthority(sql, owner, id).pipe(
      Effect.catchIf(isDenied, () => Effect.succeed(undefined)),
    );

    if (!authority) return yield* settleRoomJob(owner, id, { status: "cancelled", text: "Room access changed." });

    if (
      outcome !== TurnOutcome.COMPLETED ||
      !text.trim() ||
      text.length > 100_000 ||
      !(yield* roomMaterialReadsCurrent(sql, owner, id))
    ) {
      yield* settleRoomJob(owner, id, {
        status: outcome === TurnOutcome.INTERRUPTED ? "cancelled" : "failed",
        text: "The room assignment ended without an available report.",
      });

      return;
    }

    const { j, r } = authority;

    const consults =
      j.role === "lead" &&
      (yield* sql`SELECT 1 FROM bot_room_jobs WHERE discussion_id=${j.discussion_id} AND role='consult' LIMIT 1`)
        .length > 0;

    const hold =
      !consults &&
      j.role !== "consult" &&
      (yield* enqueueFinishCheck(sql, {
        kind: "room",
        owner,
        sourceId: id,
        scopeId: r.id,
        projectId: r.project_id,
        actorId: j.bot_id,
      }));

    yield* settleRoomJob(owner, id, { status: "completed", text, hold });
  });
}

export function recordRoomEvent(owner: string, worker: string, journal: string, event: ThreadEvent) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{
          items: string;
          outcome: number | null;
          journal_id: string;
          last_seq: string;
          status: string;
          enabled: number;
          provider: Provider;
          model: string;
          worker_name: string;
        }>`
      SELECT h.items,h.outcome,h.provider,h.model,w.name AS worker_name,h.journal_id,CAST(h.last_seq AS TEXT) AS last_seq,j.status,
      (w.revoked_at IS NULL AND w.archived_at IS NULL) AS enabled
      FROM bot_room_harness_runs h JOIN bot_room_jobs j ON j.id=h.job_id JOIN bot_rooms r ON r.id=j.room_id JOIN workers w ON w.id=h.worker_id
      WHERE h.job_id=${event.turnId} AND h.worker_id=${worker} AND j.bot_id=${event.threadId} AND r.owner_user_id=${owner}`;

        if (!row) return false;
        const usage = eventUsage(event);
        const provider = harnessOf(row.provider);

        if (usage && provider && row.enabled)
          yield* recordUsage(
            sql,
            {
              owner,
              subject: "room-assignment:" + event.turnId,
              counter: event.turnId,
              provider,
              model: row.model,
              activity: { key: "bot:" + event.threadId.toLowerCase() },
              worker: { id: worker, name: row.worker_name },
            },
            usage,
            event.occurredAt ? timestampDate(event.occurredAt) : new Date(),
          );
        yield* sql`INSERT INTO bot_harness_cursors(worker_id,journal_id,bot_id,last_seq) VALUES(${worker},${journal},${event.threadId},${event.journalSeq})
      ON CONFLICT(worker_id,journal_id,bot_id) DO UPDATE SET last_seq=excluded.last_seq WHERE bot_harness_cursors.last_seq<excluded.last_seq`;

        if (row.outcome !== null || (row.journal_id === journal && BigInt(row.last_seq) >= event.journalSeq))
          return true;
        const items = itemsFromJson(row.items);

        if (row.journal_id && row.journal_id !== journal) {
          yield* finishRoomRun(sql, owner, event.turnId, TurnOutcome.FAILED, "");
          yield* sql`UPDATE bot_room_harness_runs SET outcome=${TurnOutcome.FAILED},items='{}' WHERE job_id=${event.turnId}`;

          return true;
        }

        if (row.enabled && row.status === "running" && event.body.case !== "notice") {
          updateHarnessItems(items, event);
          settleRoomAction(items);
        }

        const outcome = event.body.case === "turnFinished" ? event.body.value.outcome : null;

        if (outcome !== null && row.status === "running") {
          yield* finishRoomRun(sql, owner, event.turnId, outcome, row.enabled ? completedHarnessReply(items) : "");
        }

        yield* sql`UPDATE bot_room_harness_runs SET last_seq=${event.journalSeq},journal_id=${journal},items=${outcome === null ? JSON.stringify(items) : "{}"},outcome=${outcome}
      WHERE job_id=${event.turnId}`;

        return true;
      }),
    ),
  );
}
