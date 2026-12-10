import { runDatabase } from "../database-runner.ts";
import { SqlClient } from "effect/sql";
import { Effect, Schema } from "effect";
import type { ComputerStore } from "./store.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

const threads = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.NullOr(Schema.String))));

/** Count every revision, including controls that carry no thread metadata. */
export async function mirrorJournal(store: ComputerStore, from: string, to: string) {
  return runDatabase(
    store.runtime,
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const range = sql`FROM computer_thread_changes WHERE owner_user_id=${store.owner} AND revision>${from} AND revision<=${to}`;

        if (isSqlite(sql)) {
          const [row] = yield* sql<{ count: string; threads: string }>`SELECT CAST(count(*) AS TEXT) AS count,
        json_group_array(DISTINCT thread_id) FILTER (WHERE entity_kind IS DISTINCT FROM 'thread_controls') AS threads ${range}`;

          return { count: row!.count, threads: threads(row!.threads) };
        }

        return (yield* sql<{ count: string; threads: (string | null)[] }>`SELECT CAST(count(*) AS TEXT) AS count,
      coalesce(array_agg(DISTINCT thread_id) FILTER (WHERE entity_kind IS DISTINCT FROM 'thread_controls'),'{}'::uuid[]) AS threads ${range}`)[0]!;
      }),
    ).pipe(queryFamily("mirrors.read"), queryRpc),
  );
}
