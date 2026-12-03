import { create } from "@bufbuild/protobuf";
import { createContextValues, type Interceptor } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { MAX_ATTACHMENT_RPC_BYTES } from "@canopy/domain";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { DEFAULT_READ_MAX_BYTES } from "@canopy/transport";
import { deviceTokenAuth, uiRoutes } from "../api/index.ts";
import type { GatewayCore } from "../core/core.ts";
import type { Handler } from "./listener.ts";
import type { NetworkAccess } from "./network.ts";
import { offerWorkerRoutes } from "./workers.ts";
import { pairingPeer } from "../core/pairing-attempts.ts";
import { workerRoutes } from "../worker-link/routes.ts";

/** Native RPCs only: reject browser origins and authenticate every service at its boundary. The BFF service token is never valid here. */
export function mountMobileNetwork(core: GatewayCore, network: NetworkAccess, maintenance?: Interceptor) {
  const interceptors = [...(maintenance ? [maintenance] : []), core.diagnostics.interceptor];

  const adapter = connectNodeAdapter({
    routes: (router) => {
      core.mobile.routes(router);
      core.desktopControl.routes(router);
      uiRoutes(core, { readMaxBytes: MAX_ATTACHMENT_RPC_BYTES })(router);
    },
    interceptors: [...interceptors, deviceTokenAuth(core.mobile)],
    readMaxBytes: DEFAULT_READ_MAX_BYTES,
    // The pairing budget keys on the TCP peer; forwarded headers are caller-controlled.
    contextValues: (request) => createContextValues().set(pairingPeer, request.socket.remoteAddress),
  });

  const workers = connectNodeAdapter({
    interceptors,
    routes: (router) => workerRoutes(core, router, true),
    readMaxBytes: DEFAULT_READ_MAX_BYTES,
  });

  const handler: Handler = (request, response) => {
    response.setHeader("cache-control", "no-store");

    if (request.headers.origin) {
      response.writeHead(403);
      response.end();

      return;
    }

    const path = request.url?.split("?")[0] ?? "";

    if (
      path.startsWith("/canopy.worker.v1.") ||
      path.startsWith("/canopy.update.v1.") ||
      path.startsWith("/canopy.ui.v1.DesktopMigrationService/")
    )
      return workers(request, response);

    return adapter(request, response);
  };

  network.mount("device", handler);

  return network.onChange(() => {
    for (const connection of core.link.connections.values()) offerWorkerRoutes(core, connection);
    core.hub.publishOverview(
      create(ui.OverviewUpdateSchema, {
        change: { case: "mobileRoutes", value: core.mobile.networkRoutes() },
      }),
    );
  });
}
