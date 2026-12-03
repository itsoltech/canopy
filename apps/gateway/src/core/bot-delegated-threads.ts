import { runDatabase } from "../database-runner.ts";
import { delegatedThreadCountRows, type DelegatedThreadCounts } from "../bots/store-delegation.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

export type { DelegatedThreadCounts } from "../bots/store-delegation.ts";

/** One current state per retained thread, using the same start and blocking-input signals as the Threads list. */
export function delegatedThreadCounts(core: GatewayCore): Promise<ReadonlyMap<string, DelegatedThreadCounts>> {
  const { runtime, userId } = core[coreState].options;

  return runDatabase(runtime, delegatedThreadCountRows(userId));
}
