import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";

export function mobileRoutesFromNetwork(status: ui.NetworkAccess): ui.MobileRoutes {
  const tailscale = status.tailscale?.state;

  const detectedTailscaleAddresses = status.addresses
    .filter((address) => address.kind === "tailscale")
    .map((a) => a.origin);

  // The interface can disappear before the gateway's next Tailscale status read.
  const unavailable =
    status.state === "on" &&
    status.allowedNetworks.includes("tailscale") &&
    (tailscale === "stopped" ||
      tailscale === "starting" ||
      tailscale === "not_running" ||
      (tailscale === "connected" && !detectedTailscaleAddresses.length));

  return create(ui.MobileRoutesSchema, {
    fingerprint: status.fingerprint,
    addresses: status.addresses.map((address) => address.origin),
    detectedTailscaleAddresses,
    disconnectedTailscalePort: unavailable ? status.port : 0,
  });
}
