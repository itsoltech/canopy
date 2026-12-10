import type { HandlerContext } from "@connectrpc/connect";
import type { ComputerStore } from "../computers/store.ts";
import { changedModuleList } from "./snapshot.ts";

/** Linked calls bind snapshots to the admitted peer and its current link and configuration grants. */
export async function moduleListAudience(store: Pick<ComputerStore, "computer"> | undefined, context: HandlerContext) {
  const peerId = context.protocolName === "canopy.link" ? context.requestHeader.get("canopy-linked-peer") : null;

  if (!peerId) return "";
  const peer = await store?.computer(peerId);

  if (!peer || peer.relay_role === "home") throw changedModuleList();

  return JSON.stringify([
    peerId,
    Number(new Date(peer.linked_at)),
    peer.via_node_id,
    peer.relay_role,
    peer.share_config_revision,
    peer.peer_share_config_revision,
  ]);
}
