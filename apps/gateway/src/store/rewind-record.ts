import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import type { JsonValue } from "@bufbuild/protobuf";
import { jsonRows } from "../sql-values.ts";
import type { RewindTarget } from "./rewind-target.ts";

export interface RewindRow {
  id: string;
  thread_id: string;
  turn_id: string;
  status: string;
  source_provider_thread_id: string;
  replacement_provider_thread_id: string | null;
  source_binding: RewindTarget["sourceBinding"] | null;
  replacement_binding: RewindTarget["replacementBinding"] | null;
  command_id: string;
  draft: JsonValue | null;
  error: string | null;
}

export const rewindRows =
  (sql: SqlClient.SqlClient) => (query: Effect.Effect<readonly RewindRow[], SqlError.SqlError>) =>
    query.pipe(Effect.map(jsonRows(sql, "source_binding", "replacement_binding", "draft")));
