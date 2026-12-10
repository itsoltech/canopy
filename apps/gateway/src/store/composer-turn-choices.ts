import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { composerChoiceColumns, composerChoiceFrom, type ComposerChoiceColumns } from "./composer-choice-select.ts";
import { toUiComposerChoices } from "./ui-mappers.ts";

/** Uses the same small projection as thread metadata, independently of the history window. */
export function composerTurnChoices(sql: SqlClient.SqlClient, threadId: string, ownerUserId: string) {
  return sql<ComposerChoiceColumns>`
    SELECT ${composerChoiceColumns(sql)} ${composerChoiceFrom(sql)}
    WHERE t.id=${threadId} AND t.owner_user_id=${ownerUserId}`.pipe(
    Effect.map((rows) => (rows[0] ? toUiComposerChoices(rows[0]) : undefined)),
  );
}
