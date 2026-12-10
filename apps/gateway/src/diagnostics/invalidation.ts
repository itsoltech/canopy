import type { computerLink as link } from "@canopy/contracts";
import type { LinkedComputers } from "../computers/runtime.ts";
import type { DiagnosticsService } from "./service.ts";

export function sendDiagnosticsInvalidation(
  host: LinkedComputers,
  destination: string,
  value: Pick<link.DiagnosticsInvalidated, "targetNodeId" | "homeNodeId"> &
    Partial<Pick<link.DiagnosticsInvalidated, "permission">>,
) {
  host.sendToPeer(destination, "diagnostics_v1", { body: { case: "diagnosticsInvalidated", value } });
}

/** Only an authenticated home or its known relay may invalidate that home's cache. */
export async function receiveDiagnosticsInvalidation(
  service: DiagnosticsService,
  host: LinkedComputers,
  sender: string,
  value: link.DiagnosticsInvalidated,
) {
  if (value.targetNodeId === host.hello().nodeId) {
    const home = host.relay.entries.get(value.homeNodeId);

    if (home?.via_node_id !== sender || !["home", "both"].includes(home.relay_role)) return;

    if (value.permission === "diagnostics_logs") await service.logs.revoke(value.homeNodeId);
    else if (!value.permission || value.permission === "diagnostics_read") await service.peers.revoke(value.homeNodeId);
  } else if (value.homeNodeId === sender && host.relay.allowed(value.targetNodeId, sender)) {
    sendDiagnosticsInvalidation(host, value.targetNodeId, value);
  }
}
