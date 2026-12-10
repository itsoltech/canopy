import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isEntityId, splitId } from "@canopy/domain/computers";
import { Predicate } from "effect";
import { Invalid } from "../store/errors.ts";
import { BOT_PROJECT_UNAVAILABLE, projectInBotScope } from "./project-scope.ts";
import type { BotPlatformHost } from "./ports.ts";
import type { BotTurn, StoredCall } from "./types.ts";

/** A workspace ID binds the request to its project and worker across approval and execution. */
export async function resolveBotThreadPlacement(
  host: BotPlatformHost,
  turn: BotTurn,
  call: StoredCall,
  scope: readonly string[] | undefined,
) {
  if (call.tool.name !== "start_thread") return call;
  const projectId = call.arguments["project_id"];
  const workspaceId = call.arguments["workspace_id"];

  if (!Predicate.isString(workspaceId) || !isEntityId(workspaceId))
    throw new Invalid("Use a workspace ID from list_projects for the intended project and worker.");

  if (projectId !== "scratch") {
    if (!Predicate.isString(projectId) || !isEntityId(projectId))
      throw new Invalid("Use the project ID from list_projects, or use scratch with a No project workspace.");

    return call;
  }

  const workspaceKey = workspaceId.toLowerCase();

  const overview = splitId(workspaceKey).node
    ? await linkedOverview(host, turn, call, workspaceKey)
    : await host.overview();

  const project = overview.projects.find(
    (entry) => entry.kind === "scratch" && entry.workspaces.some((workspace) => workspace.id === workspaceKey),
  );

  if (scope && (!project || !projectInBotScope(scope, project.id))) throw new Invalid(BOT_PROJECT_UNAVAILABLE);

  if (!project) throw new Invalid("For scratch, choose a workspace under No project from list_projects.");

  return { ...call, arguments: { ...call.arguments, project_id: project.id, workspace_id: workspaceKey } };
}

async function linkedOverview(host: BotPlatformHost, turn: BotTurn, call: StoredCall, workspaceId: string) {
  await host.authorizeThreadCall(turn, call);

  return host.linkedAgents.ui(
    "GetOverview",
    create(ui.GetOverviewRequestSchema, { botThreadAccess: true }),
    ui.GetOverviewResponseSchema,
    await host.linkedAgents.peer(workspaceId),
  );
}
