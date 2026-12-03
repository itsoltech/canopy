import type { bots, ui } from "@canopy/contracts";
import { harnessOf } from "@canopy/domain/harnesses";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { botHistoryResetStore } from "./store-history-reset.ts";

type HistoryResetStore = ReturnType<typeof botHistoryResetStore>;

/** Run one history reset step with the current database client. */
export const historyReset = <A, E, R>(use: (store: HistoryResetStore) => Effect.Effect<A, E, R>) =>
  SqlClient.SqlClient.use((sql) => use(botHistoryResetStore(sql)));

export interface SummaryPlacement {
  owner: string;
  botId: string;
  resetId: string;
  config: bots.BotConfiguration;
  worker: Pick<ui.Worker, "id" | "configVersion">;
}

/**
 * Renew the reset lease and check, in one transaction, that the bot still runs this model on this worker with its
 * applied configuration. `admit` runs inside the transaction with the result.
 */
export function admitSummaryPlacement<A>(placement: SummaryPlacement, admit: (placed: boolean) => A) {
  const { owner, botId, resetId, config, worker } = placement;

  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        yield* botHistoryResetStore(sql).renew(owner, resetId);

        const allowed = yield* sql`SELECT 1 FROM bots b JOIN workers w ON w.id=${worker.id}
            JOIN worker_configs c ON c.worker_id=w.id
            WHERE b.id=${botId} AND b.owner_user_id=${owner}
              AND b.provider=${harnessOf(config.provider)} AND b.provider_instance=${config.providerInstance}
              AND b.configuration->>'model'=${config.model}
              AND coalesce(b.configuration->>'workerId','')=${config.workerId}
              AND (w.owner_user_id=b.owner_user_id OR w.owner_user_id IS NULL)
              AND w.archived_at IS NULL AND w.revoked_at IS NULL
              AND c.version=${worker.configVersion} AND c.applied_version=c.version AND c.applied_ok`;

        return admit(allowed.length > 0);
      }),
    ),
  );
}
