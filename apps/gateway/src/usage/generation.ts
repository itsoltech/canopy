import { runDatabase } from "../database-runner.ts";
import { harnessOf } from "@canopy/domain/harnesses";
import type { Provider, CommandResult } from "@canopy/contracts";
import { Effect, type ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { recordUsage } from "./accounting.ts";
import type { UsageWorker } from "./storage.ts";

/** Command IDs deduplicate known GenerateText results; a lost ephemeral result cannot be recovered. */
export function accountGeneration(
  runtime: ManagedRuntime.ManagedRuntime<SqlClient.SqlClient, unknown>,
  owner: string,
  provider: Provider,
  model: string,
  result: CommandResult,
  worker: UsageWorker,
) {
  const usages = result.consumedUsages.length
    ? result.consumedUsages
    : result.consumedUsage
      ? [result.consumedUsage]
      : [];

  const harness = harnessOf(provider);

  if (!harness || !usages.length) return Promise.resolve();

  return runDatabase(
    runtime,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          for (const usage of usages)
            yield* recordUsage(
              sql,
              {
                owner,
                subject: `generation:${result.commandId}`,
                counter: result.commandId,
                provider: harness,
                model,
                activity: { key: "generation" },
                worker,
              },
              usage,
              new Date(),
            );
        }),
      );
    }),
  );
}
