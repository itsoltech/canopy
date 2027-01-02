import { coreState } from "../core/core-context.ts";
import { guardServerSqliteMigration } from "./server-sqlite-migration.ts";
import { guardModuleWork } from "./module-work.ts";
import { usageHandlers } from "./ui-usage.ts";
import { createThreadProgress } from "../core/thread-progress.ts";
import { ui } from "@canopy/contracts";
import { type ConnectRouter } from "@connectrpc/connect";
import { type GatewayCore } from "../core/core.ts";
import { gatewayRpcMethods } from "./gateway-rpc-policy.ts";
import { routed } from "./routed.ts";
import { attachmentsHandlers } from "./ui-attachments.ts";
import { automationHandlers } from "./ui-automations.ts";
import { botRoomHandlers } from "./ui-bot-rooms.ts";
import { botChannelHandlers } from "./ui-bot-channels.ts";
import { botsHandlers, botTriggerHandlers } from "./ui-bots.ts";
import { computersHandlers } from "./ui-computers.ts";
import { connectorsHandlers } from "./ui-connectors.ts";
import { mobileHandlers } from "./ui-mobile.ts";
import { networkHandlers } from "./ui-network.ts";
import { externalMcpHandlers } from "./ui-external-mcp.ts";
import { projectsHandlers } from "./ui-projects.ts";
import { providersHandlers } from "./ui-providers.ts";
import { queueHandlers } from "./ui-queue.ts";
import { settingsHandlers } from "./ui-settings.ts";
import { threadsHandlers } from "./ui-threads.ts";
import { workersHandlers } from "./ui-workers.ts";
import { poolHandlers } from "./ui-worker-pools.ts";
import { agentEnvironmentHandlers } from "./ui-agent-environment.ts";
import { worktreesHandlers } from "./ui-worktrees.ts";
import { importsHandlers } from "./ui-imports.ts";
import { workspaceCopyHandlers } from "./ui-workspace-copy.ts";
import { threadTransferHandlers } from "./ui-thread-transfers.ts";
import { githubHandlers } from "./ui-github.ts";
import { pullRequestHandlers } from "./ui-pull-requests.ts";
import { githubReadHandlers } from "./ui-github-read.ts";
import { githubMutationHandlers } from "./ui-github-mutations.ts";
import { threadPanelHandlers } from "./ui-thread-panel.ts";
import { diagnosticsHandlers } from "./ui-diagnostics.ts";
import { diagnosticsLogHandlers } from "./ui-diagnostics-logs.ts";
import { composerDraftHandlers } from "./ui-composer-drafts.ts";
import { agentToolsHandlers } from "./ui-agent-tools.ts";
import { acpRegistryHandlers } from "./ui-acp-registry.ts";
import { withDraftDelivery } from "../drafts/delivery.ts";
import { threadPermissionHandlers } from "./ui-thread-permissions.ts";
import { memoryHandlers } from "../memory/ui.ts";
import { reflectionHandlers } from "../memory/reflection-ui.ts";
import { projectAgentRolesHandlers } from "./ui-project-agent-roles.ts";
import { pluginActivityHandlers } from "./ui-plugin-activity.ts";
import { withLocalServicePolicy } from "./actor-policy.ts";
import { domainUiRoutes, type UiHandlers } from "./ui-services.ts";

export { toConnectError } from "./ui-errors.ts";

export type { UiHandlers } from "./ui-services.ts";

/**
 * GatewayService for the UI (docs/ui-api.md), with threads of linked computers routed to their home (routed.ts).
 * The domain services (ui-services.ts) serve the same wrapped handlers with the same options.
 */
export function uiRoutes(
  core: GatewayCore,
  { externalMcp = false, ...options }: { readMaxBytes?: number; externalMcp?: boolean } = {},
): (router: ConnectRouter) => void {
  return (router) => {
    const guarded = guardServerSqliteMigration(
      core[coreState].options.serverSqliteMigration,
      guardModuleWork(core, withDraftDelivery(core, routed(core, uiHandlers(core)))),
    );

    // Stamp the listener before routing. Linked homes receive this value over the authenticated link.
    const handlers: UiHandlers = {
      ...guarded,
      createThread: (request, context) => guarded.createThread({ ...request, viaMcp: externalMcp }, context),
      createThreadWithProgress: (request, context) =>
        guarded.createThreadWithProgress({ ...request, viaMcp: false }, context),
      sendMessage: (request, context) => guarded.sendMessage({ ...request, viaMcp: externalMcp }, context),
    };

    router.service(ui.GatewayService, handlers, options);

    for (const route of domainUiRoutes(handlers)) route(router, options);
  };
}

/** Nudges the owner feed after successful writes, so other clients see them within ~100 ms, not 2 s. */
function withFeedNudges(core: GatewayCore, handlers: UiHandlers): UiHandlers {
  // SAFETY: Entries are replaced by wrappers that call the same handler with the same arguments.
  const own = handlers as Record<string, (...args: never[]) => object>;

  for (const [method, policy] of gatewayRpcMethods) {
    if (method.methodKind !== "unary" || policy.feedNudge === "none") continue;
    const handler = own[method.localName];

    if (!handler) continue;

    own[method.localName] = async (...args: never[]) => {
      const result = await handler(...args);
      core.feeds.nudge(policy.feedNudge === "full");

      return result;
    };
  }

  return handlers;
}

/**
 * This computer's own GatewayService. Validation and state live in the core and the store.
 * The process and Network access listeners provide an ActorContext for authenticated UI clients.
 */
export function uiHandlers(core: GatewayCore): UiHandlers {
  return withFeedNudges(
    core,
    withLocalServicePolicy({
      ...automationHandlers(core),
      ...memoryHandlers(core),
      ...reflectionHandlers(core),
      ...usageHandlers(core),
      ...composerDraftHandlers(core),
      ...agentToolsHandlers(core),
      ...acpRegistryHandlers(core),
      ...diagnosticsHandlers(core),
      ...diagnosticsLogHandlers(core),
      ...agentEnvironmentHandlers(core),
      ...computersHandlers(core),
      ...workersHandlers(core),
      ...poolHandlers(core),
      ...threadsHandlers(core),
      createThreadWithProgress: (request, context) => createThreadProgress(core, request, context.signal),
      ...threadPermissionHandlers(core),
      ...mobileHandlers(core),
      ...networkHandlers(core),
      ...externalMcpHandlers(core),
      ...connectorsHandlers(core),
      ...threadPanelHandlers(core),
      ...pluginActivityHandlers(core),
      ...botsHandlers(core),
      ...botTriggerHandlers(core),
      ...botChannelHandlers(core),
      ...botRoomHandlers(core),
      ...projectsHandlers(core),
      ...projectAgentRolesHandlers(core),
      ...settingsHandlers(core),
      ...providersHandlers(core),
      ...attachmentsHandlers(core),
      ...queueHandlers(core),
      ...worktreesHandlers(core),
      ...importsHandlers(core),
      ...workspaceCopyHandlers(core),
      ...threadTransferHandlers(core),
      ...githubHandlers(core),
      ...pullRequestHandlers(core),
      ...githubReadHandlers(core),
      ...githubMutationHandlers(core),
    }),
  );
}
