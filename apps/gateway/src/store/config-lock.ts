import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { StoreHooks } from "./hooks.ts";

export function lockOwnerConfig(owner: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const hooks = yield* StoreHooks;

    return yield* hooks.config.lock(sql, owner);
  });
}
