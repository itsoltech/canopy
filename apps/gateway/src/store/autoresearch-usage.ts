import { fromJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

type UsageRow = {
  started_at: string | null;
  completed_at: string | null;
  main: number;
  totals: string | null;
};

export function researchTurnUsage(owner: string, threadId: string, requestId: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Advisor consultations have separate counter IDs, but share the turn. Keep the
    // timestamps even if the harness supplied no usage counters for this request.
    const rows = yield* sql<UsageRow>`
      SELECT u.started_at,u.completed_at,CASE WHEN u.id=c.counter_id THEN 1 ELSE 0 END AS main,c.totals
      FROM turns u JOIN threads t ON t.id=u.thread_id
      LEFT JOIN usage_counters c ON c.thread_turn_id=u.id AND c.thread_id=t.id AND c.owner_user_id=t.owner_user_id
      WHERE t.id=${threadId} AND t.owner_user_id=${owner} AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND u.client_request_id=${requestId} AND u.rewind_id IS NULL AND u.status='completed'`;

    const turn = rows[0];

    const durationMs =
      turn?.started_at && turn.completed_at
        ? Math.max(0, Date.parse(turn.completed_at) - Date.parse(turn.started_at))
        : 0;

    const counters = [];
    let mainReported = false;

    for (const row of rows) {
      if (row.totals === null) continue;
      const totals = fromJsonString(ui.UsageTotalsSchema, row.totals);

      if (row.main && totals.reports > 0n) mainReported = true;
      counters.push(totals);
    }

    return { durationMs, mainReported, counters };
  });
}
