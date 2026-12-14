import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import type { GatewayCore } from "../core/core.ts";
import { InvalidError, UnavailableError } from "../errors.ts";
import { previewPoolWorkspace } from "../workspace-copy/pool.ts";
import { projectGit } from "../worker-pools/project-git.ts";
import { ownerActor } from "./actor.ts";
import { unwrap } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

export function poolHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  | "poolGit"
  | "getPoolConfiguration"
  | "savePoolTailscale"
  | "savePoolConfiguration"
  | "deletePoolConfiguration"
  | "checkPoolConfiguration"
  | "testPoolWorker"
  | "listWorkerPools"
  | "saveWorkerPoolPolicy"
  | "requestPoolWorker"
  | "previewPoolWorkspace"
  | "managePoolWorker"
> {
  async function owner<T>(context: HandlerContext, run: () => Promise<T>) {
    if (!ownerActor(core, context))
      throw new ConnectError("Only the gateway owner can use worker pools.", Code.PermissionDenied);

    try {
      return await run();
    } catch (cause) {
      const error = unwrap(cause);

      if (error instanceof InvalidError) throw new ConnectError(error.message, Code.FailedPrecondition);

      if (error instanceof UnavailableError) throw new ConnectError(error.message, Code.Unavailable);
      throw new ConnectError(
        "Couldn’t update the worker pool. Check the gateway configuration and try again.",
        Code.Internal,
      );
    }
  }

  return {
    poolGit: (request, context) => owner(context, () => projectGit(core.workerPools.store, request, context.signal)),
    getPoolConfiguration: (request, context) => owner(context, () => core.workerPools.catalog.get(request)),
    savePoolTailscale: (request, context) =>
      owner(context, () => core.workerPools.saveTailscale(request, context.signal)),
    savePoolConfiguration: (request, context) => owner(context, () => core.workerPools.configure(request)),
    checkPoolConfiguration: (request, context) => owner(context, () => core.workerPools.check(request)),
    deletePoolConfiguration: (request, context) => owner(context, () => core.workerPools.remove(request)),
    testPoolWorker: (request, context) => owner(context, () => core.workerPools.test(request)),
    listWorkerPools: (_, context) => owner(context, () => core.workerPools.list()),
    saveWorkerPoolPolicy: (request, context) => owner(context, () => core.workerPools.save(request)),
    requestPoolWorker: (request, context) => owner(context, () => core.workerPools.request(request)),
    previewPoolWorkspace: (request, context) =>
      owner(context, async () =>
        create(
          ui.PoolWorkspacePreviewSchema,
          await previewPoolWorkspace(core, request.sourceWorkspaceId, request.includeChanges),
        ),
      ),
    managePoolWorker: (request, context) =>
      owner(context, () => core.workerPools.manage(request.id, request.action, context.signal)),
  };
}
