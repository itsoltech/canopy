import type { ConnectRouter } from "@connectrpc/connect";
import { MAX_ATTACHMENT_RPC_BYTES } from "@canopy/domain";
import type { GatewayCore } from "../core/core.ts";
import { workerRoutes } from "../worker-link/routes.ts";
import { ownerUserId } from "./actor.ts";
import { serviceTokenAuth } from "./auth.ts";
import { uiRoutes } from "./ui-service.ts";

/**
 * Largest message the process listener reads, checked before authentication. A local worker's agent environment
 * report is the largest legal message: the gateway accepts it up to 128 MiB (docs/agent-environment.md).
 * GatewayService keeps the attachment bound of Network access.
 */
export const PROCESS_READ_MAX_BYTES = 128 * 1024 ** 2;

/** The process listener serves the private BFF. Device bearer tokens are scoped to Network access. */
export function gatewayProcessApi(core: GatewayCore, token: string, web?: (version: string) => void) {
  return {
    routes: (router: ConnectRouter) => {
      workerRoutes(core, router);
      uiRoutes(core, { readMaxBytes: MAX_ATTACHMENT_RPC_BYTES })(router);
    },
    auth: serviceTokenAuth(token, ownerUserId(core), web),
    readMaxBytes: PROCESS_READ_MAX_BYTES,
  };
}
