import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { connectorRead, connectorReadScope } from "./connector-continuation.ts";
import { vaultDecision, vaultDecisionTool } from "./vault-continuation.ts";
import type { BotTurn, ToolSpec } from "./types.ts";

// Keep the provider bound to its current catalog while exposing only the
// operations available for this particular system input.
function restrict(tools: ToolSpec[], allowed: (tool: ToolSpec) => boolean) {
  return {
    tools: tools.flatMap((tool) => (allowed(tool) ? [{ ...tool, ownerAccessRequired: true }] : [])),
    withheldTools: tools.filter((tool) => !allowed(tool)),
  };
}

export function continuationCatalog(owner: string, turn: BotTurn, tools: ToolSpec[], privateVault: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const vault = yield* vaultDecision(sql, owner, turn);

    if (vault !== undefined) {
      const scoped = restrict(tools, (tool) => privateVault && !!vault && vaultDecisionTool(vault, tool));
      const login = vault?.operation === "login" && vault.worker && scoped.tools.some((t) => t.name === "start_thread");

      return login ? { ...scoped, loginGrantId: vault.id } : scoped;
    }

    const account = yield* connectorReadScope(sql, turn, owner);

    return account === undefined ? undefined : restrict(tools, (tool) => connectorRead(tool, account));
  });
}
