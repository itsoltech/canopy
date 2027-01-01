import type { ConnectorTool } from "@canopy/contracts";

/** Maximum aggregate UTF-8 bytes of connector tool metadata kept always-loaded in Claude prompts. */
export const CLAUDE_ALWAYS_LOAD_CONNECTOR_BYTES = 64 * 1024;

export interface ClaudeConnectorLoading {
  readonly eagerAccounts: ReadonlySet<string>;
  readonly hasDeferred: boolean;
}

/**
 * Keep small connector accounts eagerly loaded in Claude while letting large accounts defer behind
 * ToolSearch so multi-hundred-tool MCP catalogs do not exhaust the context window.
 */
export function claudeConnectorLoading(
  tools: readonly ConnectorTool[],
  budgetBytes = CLAUDE_ALWAYS_LOAD_CONNECTOR_BYTES,
): ClaudeConnectorLoading {
  const byAccount = new Map<string, number>();

  for (const tool of tools) {
    if (!tool.accountId) continue;

    const bytes =
      Buffer.byteLength(tool.name) + Buffer.byteLength(tool.description) + Buffer.byteLength(tool.inputSchemaJson);

    byAccount.set(tool.accountId, (byAccount.get(tool.accountId) ?? 0) + bytes);
  }

  const ordered = [...byAccount.entries()].sort(
    ([accountA, bytesA], [accountB, bytesB]) => bytesA - bytesB || accountA.localeCompare(accountB),
  );

  const eagerAccounts = new Set<string>();
  let usedBytes = 0;

  for (const [accountId, bytes] of ordered) {
    if (usedBytes + bytes > budgetBytes) continue;
    eagerAccounts.add(accountId);
    usedBytes += bytes;
  }

  return { eagerAccounts, hasDeferred: eagerAccounts.size < byAccount.size };
}
