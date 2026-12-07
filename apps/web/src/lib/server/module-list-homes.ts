import type { ui } from "@canopy/contracts";
import { CONFIG_SYNC, MODULE_LIST_HOME, nodeRef, qualifyId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";

export interface ModuleHome {
  homeId: string;
  key: string;
  viaNodeId?: string;
  label: string;
  state: "ready" | "offline" | "unsupported" | "unavailable";
  detail?: string;
  diagnostics?: ReturnType<typeof updateComputerDiagnostic>[];
}

export interface ModuleHomeReader {
  (signal: AbortSignal): Promise<ui.ComputersSnapshot>;
}

const PEER_LIMIT = 4;
const DESKTOP_ONLY = "Linked computers are available only in the Canopy desktop app";

const updateComputerDiagnostic = () => ({
  reason: "filter_unsupported",
  detail: "Update Canopy on this computer to use these list filters.",
  action: "update_computer",
  actionUrl: "",
  subject: "",
  unit: "",
});

export const unsupportedModuleList = () => new ConnectError(updateComputerDiagnostic().detail, Code.Unimplemented);

export function markModuleHomeUnsupported(home: ModuleHome) {
  const diagnostic = updateComputerDiagnostic();
  home.state = "unsupported";
  home.detail = diagnostic.detail;
  home.diagnostics = [diagnostic];
}

export function moduleHomeJson({ homeId, label, state, detail, diagnostics }: ModuleHome) {
  return { homeId, label, state, ...(detail && { detail }), ...(diagnostics && { diagnostics }) };
}

/**
 * The refresh a home is asked for. A selective retry names its sources and also sets `refresh` so an older home that
 * ignores `refreshSourceIds` still reads them; a current gateway gives the named sources precedence over `refresh`.
 */
export function moduleHomeRefresh(home: ModuleHome, cursor: string, refresh: boolean, ids: readonly string[]) {
  if (cursor) return { refresh: false, refreshSourceIds: [] };
  const node = splitId(home.homeId).node;
  const refreshSourceIds = ids.filter((id) => splitId(id).node === node);

  return { refresh: ids.length ? refreshSourceIds.length > 0 : refresh, refreshSourceIds };
}

interface ModuleHomeScope {
  capability: string;
  projectId: string;
  sourceId?: string;
  v2?: { capability: string; gatewayVersion: Promise<number> };
}

export async function moduleListHomes(
  read: ModuleHomeReader,
  { capability, projectId, sourceId = "", v2 }: ModuleHomeScope,
  signal: AbortSignal,
) {
  const inventory = read(signal).catch((cause) => {
    if (
      cause instanceof ConnectError &&
      (cause.code === Code.Unimplemented ||
        (cause.code === Code.FailedPrecondition && cause.rawMessage === DESKTOP_ONLY))
    )
      return undefined;
    throw cause;
  });

  const [snapshot, gatewayVersion] = await Promise.all([inventory, v2?.gatewayVersion ?? 1]);

  const selected = splitId(sourceId || projectId);
  const gatewayUnsupported = Boolean(v2 && !(gatewayVersion >= 2));

  if (gatewayUnsupported && selected.node) throw unsupportedModuleList();

  const local: ModuleHome = {
    homeId: "",
    key: "",
    label: snapshot?.self?.displayName || snapshot?.self?.name || "Current computer",
    state: "ready",
  };

  if (gatewayUnsupported) markModuleHomeUnsupported(local);

  const peers = (snapshot?.peers ?? [])
    .filter((peer) => {
      if (peer.relayOrigin) return false;

      if (selected.node) return nodeRef(peer.nodeId) === selected.node;

      if (sourceId) return false;

      return (
        !projectId ||
        (!peer.viaNodeId && peer.shareConfig && peer.peerShareConfig && peer.capabilities.includes(CONFIG_SYNC))
      );
    })
    .sort((a, b) => (a.nodeId < b.nodeId ? -1 : Number(a.nodeId > b.nodeId)));

  let active = 0;
  const homes = selected.node ? [] : [local];

  for (const peer of peers) {
    const home: ModuleHome = {
      homeId: qualifyId(MODULE_LIST_HOME, peer.nodeId),
      key: peer.nodeId,
      viaNodeId: peer.viaNodeId,
      label: peer.displayName || peer.name,
      state: "ready",
    };

    if (
      v2 &&
      (gatewayUnsupported ||
        peer.status === "needs_update" ||
        (peer.capabilities.length > 0 && !peer.capabilities.includes(v2.capability)) ||
        (peer.status === "connected" && !peer.capabilities.includes(capability)))
    )
      markModuleHomeUnsupported(home);
    else if (peer.status === "needs_update") home.state = "unsupported";
    else if (peer.status !== "connected") home.state = "offline";
    else if (!peer.capabilities.includes(capability)) home.state = "unsupported";
    else if (++active > PEER_LIMIT) {
      home.state = "unavailable";
      home.detail = "The linked computer limit was reached.";
    }

    homes.push(home);
  }

  return homes;
}
