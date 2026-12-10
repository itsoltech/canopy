import type { SqlClient } from "effect/sql";
import { Effect } from "effect";
import { turnReport } from "../store/turn-report.ts";
import type { EventProjection } from "./trigger-matcher.ts";
import { localProjectVisible } from "./trigger-scopes.ts";
import {
  ownerThreadReportInputs,
  privateThreadInputs,
  reportWithOwnerInput,
  turnAgentText,
} from "./private-thread-report.ts";

/** Load the subscribed turns at dispatch, after the current project and thread audience checks. */
export function subscriptionReports(
  sql: SqlClient.SqlClient,
  owner: string,
  bot: string,
  thread: string,
  scope: readonly string[] | undefined,
  events: readonly EventProjection[],
) {
  return Effect.gen(function* () {
    const reports = new Map<EventProjection, string>();
    const limit = Math.min(24_000, Math.floor(72_000 / events.length));

    for (const event of events) {
      const turn = event.context["turn_id"];

      if (event.event !== "thread.turn_finished" || event.context["thread_id"] !== thread || !turn) continue;

      const [row] = yield* sql<{ status: string; error: string | null; text: string }>`SELECT u.status, u.error,
          ${turnAgentText(sql, sql`th.id`, sql`u.id`)} AS text
        FROM threads th JOIN turns u ON u.thread_id=th.id AND u.id=${turn}
        WHERE th.id=${thread} AND th.owner_user_id=${owner} AND th.memory_audience=''
          AND th.archived_at IS NULL AND th.deleted_at IS NULL AND th.moved_to IS NULL AND u.rewind_id IS NULL
          AND ${localProjectVisible(sql, scope, sql`th.project_id`)}
          AND u.status IN ('completed','failed','interrupted') AND ${privateThreadInputs(sql, sql`th.id`, sql`u.id`, sql`${bot}`)}`;

      if (!row) continue;

      const ownerInput = (yield* ownerThreadReportInputs(sql, owner, thread, turn))
        .slice(0, Math.floor(limit / 3))
        .toWellFormed();

      const { message } = turnReport(row.status, row.error, row.text, limit - ownerInput.length);
      reports.set(event, `Turn ${turn}\n${reportWithOwnerInput(ownerInput, message)}`);
    }

    return reports;
  });
}
