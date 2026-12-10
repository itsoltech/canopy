import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { coreState, InvalidError } from "../core/core-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { createThreadWithAgentTurn } from "../core/create-thread.ts";
import { attachWorkspaceTask, previousWorkspaceTask, roomWorkspaceTask } from "./thread-delegation-store.ts";

export async function delegateRoomThread(
  core: GatewayCore,
  jobId: string,
  _callId: string,
  args: JsonObject,
): Promise<JsonValue> {
  if (Object.keys(args).length) throw new InvalidError("Workspace and question are set by the group owner.");

  const {
    actions,
    options: { userId },
  } = core[coreState];

  const authority = () => actions.run(roomWorkspaceTask(userId, jobId, core.bots.now().getTime()));
  const grant = await authority();
  const config = grant.configuration;

  if (!supportsThreadPermission(config.provider, PermissionMode.READ_ONLY))
    throw new InvalidError("The bot's provider cannot run a read-only workspace thread.");

  const request = create(ui.CreateThreadRequestSchema, {
    title: "Group workspace request",
    projectId: grant.projectId,
    workspaceId: grant.workspaceId,
    provider: config.provider,
    providerProfileId: config.providerInstance || "native",
    model: config.model,
    effort: config.effort,
    permissionMode: PermissionMode.READ_ONLY,
    workspaceMode: ui.WorkspaceMode.CHECKOUT,
    clientRequestId: `room:${jobId}`,
  });

  const replay = () => actions.run(previousWorkspaceTask(grant.discussionId, jobId));

  return createThreadWithAgentTurn(core, request, {
    automated: { memoryAudience: grant.audience },
    authorizeAndReplay: async () => {
      const current = await authority();

      if (
        current.workspaceId !== grant.workspaceId ||
        current.projectId !== grant.projectId ||
        current.audience !== grant.audience ||
        current.configuration.provider !== config.provider ||
        current.configuration.providerInstance !== config.providerInstance ||
        current.configuration.model !== config.model
      )
        throw new InvalidError("The group assignment has changed.");

      return replay();
    },
    initialTurn: (row) =>
      actions.run(attachWorkspaceTask(userId, jobId, grant.discussionId, row.id, grant.botId, grant.question)),
    record: async () => {
      const recorded = await replay();

      if (!recorded) throw new InvalidError("The workspace thread did not record its first turn.");

      return recorded;
    },
  });
}
