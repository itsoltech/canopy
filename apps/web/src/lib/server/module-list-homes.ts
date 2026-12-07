import type { ui } from "@canopy/contracts";
import { CONFIG_SYNC, MODULE_LIST_HOME, nodeRef, qualifyId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";

export interface ModuleHome {
  homeId: string;
  key: string;
  label: string;
  state: "ready" | "offline" | "unsupported" | "unavailable";
  detail?: string;
}

export interface ModuleHomeReader {
  (signal: AbortSignal): Promise<ui.ComputersSnapshot>;
}

const PEER_LIMIT = 4;
const DESKTOP_ONLY = "Linked computers are available only in the Canopy desktop app";

export async function moduleListHomes(
  read: ModuleHomeReader,
  capability: string,
  projectId: string,
  signal: AbortSignal,
  sourceId = "",
) {
  const snapshot = await read(signal).catch((cause) => {
    if (
      cause instanceof ConnectError &&
      (cause.code === Code.Unimplemented ||
        (cause.code === Code.FailedPrecondition && cause.rawMessage === DESKTOP_ONLY))
    )
      return undefined;
    throw cause;
  });

  const selected = splitId(sourceId || projectId);

  const local: ModuleHome = {
    homeId: "",
    key: "",
    label: snapshot?.self?.displayName || snapshot?.self?.name || "Current computer",
    state: "ready",
  };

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
      label: peer.displayName || peer.name,
      state: "ready",
    };

    if (peer.status === "needs_update") home.state = "unsupported";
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
