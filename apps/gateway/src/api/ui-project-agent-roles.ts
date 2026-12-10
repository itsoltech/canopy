import { Code, ConnectError } from "@connectrpc/connect";
import type { GatewayCore } from "../core/core.ts";
import { InvalidError, UnavailableError } from "../core/core-context.ts";
import {
  deleteProjectAgentRole,
  importProjectAgentRole,
  saveProjectAgentRole,
} from "../project-agent-roles/catalog.ts";
import { Invalid, NotFound } from "../store/index.ts";
import { unwrap } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";

export function projectAgentRolesHandlers(
  core: GatewayCore,
): Pick<
  UiHandlers,
  "getProjectAgentRoles" | "saveProjectAgentRole" | "importProjectAgentRole" | "deleteProjectAgentRole"
> {
  return {
    deleteProjectAgentRole: (request) => roleGuard(() => deleteProjectAgentRole(core, request)),
    getProjectAgentRoles: (request, context) =>
      roleGuard(() =>
        core.getProjectAgentRoles(request, {
          signal: context.signal,
          metadataOnly: request.metadataOnly,
          slug: request.slug,
        }),
      ),
    saveProjectAgentRole: (request, context) => roleGuard(() => saveProjectAgentRole(core, request, context.signal)),
    importProjectAgentRole: (request, context) =>
      roleGuard(() => importProjectAgentRole(core, request, context.signal)),
  };
}

async function roleGuard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof ConnectError) throw cause;
    const error = unwrap(cause);

    if (error instanceof InvalidError || error instanceof Invalid)
      throw new ConnectError(error.message, Code.InvalidArgument);

    if (error instanceof NotFound) throw new ConnectError(error.message, Code.NotFound);

    if (error instanceof UnavailableError) throw new ConnectError(error.message, Code.Unavailable);

    // YAML and Markdown content can contain private project data.
    throw new ConnectError("Could not access project agent roles. Refresh and try again.", Code.Internal);
  }
}
