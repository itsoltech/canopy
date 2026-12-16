import type { ConnectorTool } from "@canopy/contracts";

export const batchRemote = {
  preflight: "canopy_batch_preflight_v1",
  apply: "canopy_batch_apply_v1",
  status: "canopy_batch_status_v1",
} as const;

const reserved = new Set<string>(Object.values(batchRemote));

export function reservedRemote(name: string) {
  return reserved.has(name) || name === "canopy_read_receipt_v1";
}

export function guardsWrites(tools: readonly ConnectorTool[]) {
  return tools.some((tool) => reserved.has(tool.remoteName));
}

export function supportsBatch(tools: readonly ConnectorTool[]) {
  return Object.values(batchRemote).every((remote) => {
    const matches = tools.filter((tool) => tool.remoteName === remote);

    return matches.length === 1 && matches[0]?.readOnly === (remote !== batchRemote.apply);
  });
}

/** Preserve discovery for the adapters, but keep their authority out of raw bot and worker calls.
 * A partial or malformed batch contract still opts the account into guarded writes. */
export function ordinaryTools(tools: readonly ConnectorTool[]) {
  const guarded = guardsWrites(tools);

  return tools.filter((tool) => !reservedRemote(tool.remoteName) && (!guarded || tool.readOnly));
}
