import { remoteServe, sharedHost, uiHandlers } from "../api/index.ts";
import { LinkedComputers, type ComputerStore, type LinkedComputersOptions } from "../computers/index.ts";
import type { NetworkAccess } from "../network/network.ts";
import { serveComputerUpdates } from "../updates/linked.ts";
import type { GatewayCore } from "./core.ts";

/** Only local-mode desktop gateways construct link services or open discovery sockets. */
export async function startComputerLinks(
  core: GatewayCore,
  store: ComputerStore,
  network: NetworkAccess,
  discovery: LinkedComputersOptions["discovery"],
) {
  if (core.role !== "desktop") {
    await store.deactivatePeers();

    return;
  }

  const own = uiHandlers(core);
  core.computers = new LinkedComputers({
    store,
    network,
    serve: remoteServe(own, core),
    shared: sharedHost(core, own),
    gateway: core.computersHost,
    updates: (nodeId, method, request) => serveComputerUpdates(core, nodeId, method, request),
    zone: async () => (await core.settings()).user?.timezone,
    ...(discovery && { discovery }),
  });
  await core.computers.start();
}
