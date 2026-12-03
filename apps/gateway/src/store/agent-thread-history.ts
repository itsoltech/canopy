import type { AgentBusArgs } from "@canopy/domain";
import { SqlClient } from "effect/sql";
import { readProviderHistory } from "./provider-history.ts";

export function agentProviderHistory(owner: string, threadId: string, args: AgentBusArgs["read_provider_history"]) {
  return SqlClient.SqlClient.use((sql) => readProviderHistory(sql, owner, threadId, args));
}
