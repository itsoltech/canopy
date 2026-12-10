import { databaseNow, isSqlite } from "./storage-sql.ts";
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ShellResultSchema, type ShellInputPrepared } from "@canopy/contracts";
import { shellInputText } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";

export const storedShellResult = (value: JsonValue | undefined) =>
  value ? fromJson(ShellResultSchema, value) : undefined;

/** Also updates fallback turns: the original running turn may have ended while its steer's shell ran. */
export const applyShellInput = (sql: SqlClient.SqlClient, threadId: string, prepared: ShellInputPrepared) =>
  Effect.gen(function* () {
    if (!prepared.result || !prepared.inputId) return;
    const result = prepared.result;
    const text = result.status === "completed" ? shellInputText(result) : "";
    const shell = JSON.stringify(toJson(ShellResultSchema, result));

    const withResult = (message: Statement.Fragment) =>
      isSqlite(sql)
        ? sql`json_set(input, '$.shellResult', json(${shell}), '$.text', ${message})`
        : sql`input || jsonb_build_object('shellResult', ${shell}::jsonb, 'text', ${message})`;

    const message = sql`CASE WHEN ${result.status}='completed' AND coalesce(input->>'note','')<>''
      THEN (input->>'note') || ${"\n\n"} || ${text} ELSE ${text} END`;

    const turns = yield* sql<{ branch_note: string | null }>`
      UPDATE turns SET input=${withResult(message)}
      WHERE thread_id=${threadId} AND input->>'shellInputId'=${prepared.inputId}
        AND (input->'shellResult'->>'status' IS NULL OR input->'shellResult'->>'status'='running')
      RETURNING input->>'branchNote' AS branch_note`;

    const note = turns[0]?.branch_note;

    if (note && (result.status === "failed" || result.status === "interrupted")) {
      yield* isSqlite(sql)
        ? sql`UPDATE threads SET settings=json_insert(settings, '$.branchNote', ${note}) WHERE id=${threadId} AND json_type(settings,'$.branchNote') IS NULL`
        : sql`UPDATE threads SET settings=jsonb_set(settings, '{branchNote}', ${JSON.stringify(note)}::jsonb)
            WHERE id=${threadId} AND NOT settings ? 'branchNote'`;
    }

    yield* sql`UPDATE turn_steers SET input=${withResult(sql`CAST(${text} AS TEXT)`)}, updated_at = ${databaseNow(sql)},
    status = CASE WHEN ${result.status} IN ('failed', 'interrupted') THEN 'failed' ELSE status END,
    reason = CASE WHEN ${result.status} IN ('failed', 'interrupted') THEN ${result.reason} ELSE reason END
    WHERE thread_id = ${threadId} AND input->>'shellInputId' = ${prepared.inputId}
      AND (input->'shellResult'->>'status' IS NULL OR input->'shellResult'->>'status' = 'running')`;
  });
