import { textSet } from "./storage-sql.ts";
import type { ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerModule } from "./module-access.ts";
import { THREADS_DISABLED_REASON } from "./module-worker-commands.ts";

const changesExecution = (event: ThreadEvent) =>
  event.body.case === "turnStarted" ||
  event.body.case === "turnFinished" ||
  event.body.case === "activity" ||
  event.body.case === "goalState";

/** Read after acquiring the lifecycle lock. Reuse the rewind lookup for both fences on execution events. */
export function ingestEventFence(
  sql: SqlClient.SqlClient,
  owner: string,
  threadId: string,
  events: readonly ThreadEvent[],
) {
  const lifecycle = events.filter(changesExecution);
  const enabled = lifecycle.length ? ownerModule(sql, owner, "threads") : sql`TRUE`;

  const closing = lifecycle.length
    ? sql`EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id = ${threadId}
        AND c.kind = 'unloadThread' AND c.status IN ('pending','delivered'))`
    : sql`FALSE`;

  const ids = events.flatMap((e) =>
    (changesExecution(e) || e.body.case === "usageUpdated" || e.body.case === "threadReady") && e.turnId
      ? [e.turnId]
      : [],
  );

  const turnIds = textSet(sql, ids);

  const historical = ids.length
    ? sql`EXISTS (
    SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=u.thread_id AND s.state='completed'
      AND (u.first_seq<=s.through_seq OR (u.first_seq IS NULL AND EXISTS (SELECT 1 FROM worker_commands c
        WHERE c.turn_id=u.id AND c.kind='startTurn' AND c.created_at<s.created_at))))`
    : sql`FALSE`;

  return sql<{
    enabled: boolean;
    closing: boolean;
    id: string | null;
    rewound: boolean;
    stopped: boolean;
    historical: boolean;
  }>`
    SELECT gate.enabled, gate.closing, u.id, u.rewind_id IS NOT NULL AS rewound,
      u.interrupt_reason=${THREADS_DISABLED_REASON} AS stopped, ${historical} AS historical
    FROM (SELECT ${enabled} AS enabled, ${closing} AS closing) gate
    LEFT JOIN turns u ON u.thread_id = ${threadId} AND (u.rewind_id IS NOT NULL OR CAST(u.id AS TEXT) IN (${turnIds}))`.pipe(
    Effect.map((rows) => {
      const superseded = new Set<string>();
      const interrupted = new Set<string>();
      const historicalTurns = new Set<string>();

      for (const row of rows) {
        if (!row.id) continue;

        if (row.rewound) superseded.add(row.id);

        if (row.stopped) interrupted.add(row.id);

        if (row.historical) historicalTurns.add(row.id);
      }

      const gate = rows[0]!;

      const historical = (event: ThreadEvent) =>
        historicalTurns.has(event.turnId) &&
        (event.body.case === "usageUpdated" ||
          event.body.case === "threadReady" ||
          (changesExecution(event) && event.body.case !== "goalState"));

      return {
        historical,
        suppressed: (event: ThreadEvent) =>
          superseded.has(event.turnId) ||
          historical(event) ||
          (changesExecution(event) &&
            (!gate.enabled || interrupted.has(event.turnId) || (gate.closing && event.body.case !== "turnFinished"))),
      };
    }),
  );
}
