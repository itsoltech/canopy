import { runDatabase } from "../database-runner.ts";
import { SqlClient } from "effect/sql";
import type { ComputerStore } from "./store.ts";
import { lastUsedAgentSelect } from "../store/composer-choice-select.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

/** Refresh the mirrored overview only when the small latest-user choice itself changes. */
export async function lastUsedAgentKey(store: Pick<ComputerStore, "owner" | "runtime">): Promise<string> {
  const [choice] = await runDatabase(
    store.runtime,
    SqlClient.SqlClient.use((sql) => sql`${lastUsedAgentSelect(sql, store.owner)}`).pipe(
      queryFamily("mirrors.read"),
      queryRpc,
    ),
  );

  return choice ? JSON.stringify(choice) : "";
}
