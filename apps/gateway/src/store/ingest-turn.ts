import { finishProjectSwitch } from "./finish-project-switch.ts";
import { isSqlite } from "./storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ThreadEventSchema, TurnOrigin, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { ensureTurn } from "./ingest-events.ts";
import { ingestEventFence } from "./module-ingest.ts";

function agentWork(body: ThreadEvent["body"]) {
  if (body.case !== "itemStarted" && body.case !== "itemCompleted") return false;
  const item = body.value.item;

  if (!item?.itemId) return false;

  switch (item.content.case) {
    case "agentMessage":
      return item.content.value.phase !== "harness_error";
    case "reasoning":
    case "commandExecution":
    case "fileChange":
    case "toolCall":
    case "webSearch":
    case "agentBusCall":
    case "subagent":
      return true;
    default:
      return false;
  }
}

/** Called under the ingest lock for a queued turn. A command receipt or input echo alone is not a start. */
function recoverTurnStart(sql: SqlClient.SqlClient, owner: string, workerId: string, event: ThreadEvent) {
  return Effect.gen(function* () {
    if (!agentWork(event.body)) return;
    const { threadId, turnId } = event;

    // Never supersede another turn on the strength of an item, or admit a waiting prompt.
    const [command] = yield* sql`SELECT 1 FROM worker_commands c
      WHERE c.worker_id=${workerId} AND c.thread_id=${threadId} AND c.turn_id=${turnId}
        AND c.kind='startTurn' AND c.status IN ('delivered','completed')
        AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=${threadId} AND u.status='running')`;

    if (!command) return;

    const start = create(ThreadEventSchema, {
      threadId,
      turnId,
      eventId: Bun.randomUUIDv7(),
      occurredAt: event.occurredAt ?? timestampNow(),
      rawJson: JSON.stringify({ recovered_from: event.eventId }),
      body: { case: "turnStarted", value: { origin: TurnOrigin.COMMAND } },
    });

    // A transcript item can be retained even when execution events from this binding are fenced.
    const fence = yield* ingestEventFence(sql, owner, threadId, [start]);

    return fence.suppressed(start) ? undefined : start;
  });
}

/**
 * Turns the provider started itself (e.g. goal continuation) exist from their turn_started on.
 * Any other event naming a turn this thread does not have keeps no turn link: e.g. Codex reports the
 * token usage of the source's last turn right after a fork. Creating a turn from it would leave a
 * turn "running" forever and block the thread's queue.
 */
export function resolveTurn(
  sql: SqlClient.SqlClient,
  threadId: string,
  event: ThreadEvent,
  admit: boolean,
  recovery?: { owner: string; workerId: string },
): Effect.Effect<{ event: ThreadEvent; start: ThreadEvent | undefined; projectTurnId?: string }, SqlError.SqlError> {
  return Effect.gen(function* () {
    const { turnId } = event;

    if (!turnId) return { event, start: undefined };

    if (admit && event.body.case === "turnStarted") {
      yield* ensureTurn(sql, threadId, turnId, "provider");

      return { event, start: undefined };
    }

    const [turn] = yield* sql<{ status: string }>`SELECT status FROM turns
      WHERE id = ${turnId} AND thread_id = ${threadId}`;

    if (!turn) return { event: create(ThreadEventSchema, { ...event, turnId: "" }), start: undefined };

    if (admit && recovery && turn.status === "running" && event.body.case === "turnFinished" && isSqlite(sql))
      return { ...(yield* finishProjectSwitch(sql, event, recovery)), start: undefined };

    const start =
      admit && recovery && turn.status === "queued" && event.threadId === threadId
        ? yield* recoverTurnStart(sql, recovery.owner, recovery.workerId, event)
        : undefined;

    return { event, start };
  });
}
