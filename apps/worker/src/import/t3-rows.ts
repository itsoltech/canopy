import type { T3Database } from "./t3-database.ts";

export interface T3Row {
  id: string;
  sourceThreadId: string;
  runId: string | null;
  type: string;
  messageId: string | null;
  text: string | null;
  attachmentsJson: string | null;
  body: string | null;
  created: string;
  updated: string;
  status: string | null;
  parent: string | null;
  providerTurn: string | null;
  runStatus: string | null;
  runStarted: string | null;
  runEnded: string | null;
  model: string | null;
}

export const MAX_ROWS = 100_000;

export function columns({ db }: T3Database, table: string) {
  return new Set(
    db
      .query<{ name: string }, []>(`PRAGMA main.table_info(${table})`)
      .all()
      .map((row) => row.name),
  );
}

/** Source SQL expressions and table names come only from the importer. Bound bytes before returning a row to JS. */
export function bounded(column: string) {
  return `CASE WHEN length(CAST(${column} AS BLOB)) <= 16777216 THEN ${column} END`;
}

export function startsTurn(row: T3Row, previous?: T3Row) {
  if (!previous || row.sourceThreadId !== previous.sourceThreadId) return true;

  if (row.runId && previous.runId) return row.runId !== previous.runId;

  return row.type === "user_message" || (!!row.runId && !previous.runId);
}

export function rowBytes(row: T3Row) {
  if (row.body === null || row.text === null) throw new Error("a T3 timeline entry exceeds the import limit");

  if (
    [row.id, row.runId, row.messageId, row.parent, row.providerTurn, row.model, row.type].some(
      (value) => value && value.length > 4096,
    )
  )
    throw new Error("a T3 timeline identifier exceeds the import limit");

  return Buffer.byteLength(row.text) + Buffer.byteLength(row.body) + Buffer.byteLength(row.attachmentsJson ?? "");
}
