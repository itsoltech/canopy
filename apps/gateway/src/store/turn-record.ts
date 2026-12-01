import { Effect, Predicate } from "effect";
import type { SqlClient, SqlError, Statement } from "effect/sql";
import type { TurnRow } from "./rows.ts";
import { isSqlite } from "./storage-sql.ts";

type Encoded<T> = T | string;

type TurnRecord = Omit<
  TurnRow,
  | "input"
  | "usage"
  | "provider_switch"
  | "background_item_ids"
  | "queued_at"
  | "started_at"
  | "completed_at"
  | "dispatched"
> & {
  input: Encoded<TurnRow["input"]>;
  usage?: TurnRow["usage"];
  provider_switch?: Encoded<NonNullable<TurnRow["provider_switch"]>> | null;
  background_item_ids?: string | string[] | null;
  queued_at: Date | string;
  started_at?: Date | string | null;
  completed_at?: Date | string | null;
  dispatched?: boolean | number;
};

function decodeTurnRecord(row: TurnRecord): TurnRow {
  const {
    input,
    usage,
    provider_switch,
    background_item_ids,
    queued_at,
    started_at,
    completed_at,
    dispatched,
    ...rest
  } = row;

  return {
    ...rest,
    input: Predicate.isString(input) ? JSON.parse(input) : input,
    queued_at: new Date(queued_at),
    ...(usage !== undefined && { usage: Predicate.isString(usage) ? JSON.parse(usage) : usage }),
    ...(provider_switch !== undefined && {
      provider_switch: Predicate.isString(provider_switch) ? JSON.parse(provider_switch) : provider_switch,
    }),
    ...(background_item_ids !== undefined && {
      background_item_ids: Predicate.isString(background_item_ids)
        ? JSON.parse(background_item_ids)
        : background_item_ids,
    }),
    ...(started_at !== undefined && { started_at: (started_at && new Date(started_at)) || null }),
    ...(completed_at !== undefined && { completed_at: (completed_at && new Date(completed_at)) || null }),
    ...(dispatched !== undefined && { dispatched: Boolean(dispatched) }),
  };
}

/** A turn's SQLite JSON and UTC columns are text at the SQL boundary. */
export function turnRows(sql: SqlClient.SqlClient) {
  return <T extends TurnRow>(effect: Effect.Effect<readonly T[], SqlError.SqlError>) =>
    isSqlite(sql)
      ? effect.pipe(Effect.map((rows) => rows.map((row) => ({ ...row, ...decodeTurnRecord(row) }))))
      : effect;
}

/** A single-turn INSERT may be deduplicated. SQLite stamps its executor in an AFTER trigger. */
export function insertTurn(
  sql: SqlClient.SqlClient,
  insert: Statement.Fragment,
): Effect.Effect<readonly TurnRow[], SqlError.SqlError> {
  if (!isSqlite(sql)) return sql<TurnRow>`${insert} RETURNING *`;

  return sql.withTransaction(
    Effect.gen(function* () {
      const [saved] = yield* sql<{ id: string }>`${insert} RETURNING id`;

      return saved ? yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${saved.id}`.pipe(turnRows(sql)) : [];
    }),
  );
}
