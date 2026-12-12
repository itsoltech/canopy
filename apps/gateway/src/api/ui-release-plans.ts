import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { coreState } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { changeReleasePlan, releasePlans, ReleaseConflict } from "../release-plans/plans.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { ownerActor } from "./actor.ts";
import { unwrap } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-services.ts";

export function releasePlanHandlers(core: GatewayCore): Pick<UiHandlers, "getReleasePlans" | "changeReleasePlan"> {
  const { actions } = core[coreState];

  async function run<T>(context: HandlerContext, task: (owner: string) => Promise<T>) {
    const actor = ownerActor(core, context);

    if (!actor) throw new ConnectError("Access denied. Ask the owner to manage releases.", Code.PermissionDenied);

    try {
      return await actions.transaction(() => task(actor.userId));
    } catch (cause) {
      const error = unwrap(cause);

      if (error instanceof ReleaseConflict) throw new ConnectError(error.message, Code.FailedPrecondition);

      if (error instanceof Invalid) throw new ConnectError(error.message, Code.InvalidArgument);

      if (error instanceof NotFound) throw new ConnectError(error.message, Code.NotFound);

      // Do not log bound parameters or a transcript excerpt.
      throw new ConnectError("Could not access releases. Refresh and try again.", Code.Internal);
    }
  }

  return {
    getReleasePlans: (request, context) =>
      run(context, (owner) => actions.run(releasePlans(owner, request.releaseId), { signal: context.signal })),
    changeReleasePlan: (request, context) =>
      run(context, (owner) => actions.run(changeReleasePlan(owner, request), { signal: context.signal })),
  };
}
