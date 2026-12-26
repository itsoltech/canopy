import { create } from "@bufbuild/protobuf";
import { EmptySchema } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import { listAutomationSamples, listAutomationScenarios, saveAutomationScenarios } from "../core/automation-testing.ts";
import type { GatewayCore } from "../core/core.ts";
import { autoresearch } from "../core/autoresearch.ts";
import { deleteAutomation, listAutomations, runAutomation, saveAutomation } from "../core/core-automations.ts";
import { ownerActor } from "./actor.ts";
import type { automationPolicies } from "./gateway-rpc-policy-values.ts";
import { toConnectError, unwrap } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

export function automationHandlers(core: GatewayCore): Pick<UiHandlers, keyof typeof automationPolicies> {
  async function owner<T>(context: HandlerContext, run: () => Promise<T>) {
    if (!ownerActor(core, context))
      throw new ConnectError("Canopy could not verify the owner. Reconnect and try again.", Code.PermissionDenied);

    try {
      return await run();
    } catch (cause) {
      if (cause instanceof ConnectError) throw cause;
      const error = unwrap(cause);

      if (error) throw toConnectError(error);

      // Unexpected database failures can contain the graph and its prompts.
      throw new ConnectError(
        "Canopy could not access automations. Refresh the list before trying again.",
        Code.Internal,
      );
    }
  }

  return {
    autoresearch: (request, context) => owner(context, () => autoresearch(core, request)),
    listAutomations: (request, context) => owner(context, () => listAutomations(core, request)),
    saveAutomation: (request, context) => owner(context, () => saveAutomation(core, request)),
    deleteAutomation: (request, context) =>
      owner(context, async () => {
        await deleteAutomation(core, request);

        return create(EmptySchema);
      }),
    runAutomation: (request, context) => owner(context, () => runAutomation(core, request)),
    listAutomationScenarios: (request, context) => owner(context, () => listAutomationScenarios(core, request)),
    saveAutomationScenarios: (request, context) => owner(context, () => saveAutomationScenarios(core, request)),
    listAutomationSamples: (request, context) =>
      owner(context, () => listAutomationSamples(core, request, context.signal)),
  };
}
