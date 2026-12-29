import type { ConnectorTool } from "@canopy/contracts";

export const MAX_SCOPED_CONNECTOR_TOOLS = 1024;
export const MAX_SCOPED_CONNECTOR_BYTES = 8 * 1024 * 1024;

export function connectorToolBytes(
  tool: Pick<ConnectorTool, "name" | "remoteName" | "description" | "inputSchemaJson">,
): number {
  return (
    Buffer.byteLength(tool.name) +
    Buffer.byteLength(tool.remoteName) +
    Buffer.byteLength(tool.description) +
    Buffer.byteLength(tool.inputSchemaJson) +
    128
  );
}

/**
 * Bound one turn's aggregate connector catalog by both count and serialized size while preserving
 * representation across accounts instead of letting one large server starve later accounts.
 */
export function selectScopedConnectorTools(
  tools: readonly ConnectorTool[],
  maxTools = MAX_SCOPED_CONNECTOR_TOOLS,
  maxBytes = MAX_SCOPED_CONNECTOR_BYTES,
): ConnectorTool[] {
  const sized = tools.map((tool) => ({ tool, bytes: connectorToolBytes(tool) }));
  let totalBytes = 0;

  for (const entry of sized) totalBytes += entry.bytes;

  if (sized.length <= maxTools && totalBytes <= maxBytes) return [...tools];

  const groups: { entries: typeof sized; next: number; chosen: ConnectorTool[] }[] = [];
  const byAccount = new Map<string, (typeof groups)[number]>();

  for (const entry of sized) {
    let group = byAccount.get(entry.tool.accountId);

    if (!group) {
      group = { entries: [], next: 0, chosen: [] };
      byAccount.set(entry.tool.accountId, group);
      groups.push(group);
    }

    group.entries.push(entry);
  }

  let selectedCount = 0;
  let selectedBytes = 0;
  let progressed = true;

  while (progressed && selectedCount < maxTools) {
    progressed = false;

    for (const group of groups) {
      if (selectedCount >= maxTools) break;

      while (group.next < group.entries.length) {
        const entry = group.entries[group.next]!;
        group.next += 1;

        if (selectedBytes + entry.bytes > maxBytes) continue;

        group.chosen.push(entry.tool);
        selectedCount += 1;
        selectedBytes += entry.bytes;
        progressed = true;
        break;
      }
    }
  }

  return groups.flatMap((group) => group.chosen);
}
