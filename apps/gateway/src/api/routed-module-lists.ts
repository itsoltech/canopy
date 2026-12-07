import { isMessage, type Message } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { MODULE_LIST_HOME, isEntityId, qualifyId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { changedModuleList } from "../module-lists/snapshot.ts";
import type { ConfigIds } from "./routed-config.ts";

export function requireModuleListHome(request: Message, routed: boolean) {
  if (
    !isMessage(request, github.ListProjectPullRequestsRequestSchema) &&
    !isMessage(request, github.ResolveProjectPullRequestRequestSchema)
  )
    return;

  if (
    isMessage(request, github.ListProjectPullRequestsRequestSchema) &&
    request.projectId &&
    !isEntityId(request.projectId)
  )
    throw new ConnectError("Choose a project for this module list.", Code.InvalidArgument);
  const home = splitId(request.homeId);

  if (request.homeId && (home.id !== MODULE_LIST_HOME || Boolean(home.node) !== routed))
    throw new ConnectError("Choose a home for this module list.", Code.InvalidArgument);
}

/** The link only accepts unqualified values. Distinguish an explicit home ID from a shared alias. */
const localProjectPrefix = "local:";

export function markModuleListFilter(request: Message, outbound: Message) {
  if (
    isMessage(request, github.ListProjectPullRequestsRequestSchema) &&
    isMessage(outbound, github.ListProjectPullRequestsRequestSchema) &&
    splitId(request.projectId).node
  ) {
    outbound.projectId = localProjectPrefix + outbound.projectId;

    return true;
  }

  return false;
}

export async function receiveModuleListFilter(request: Message, ids: ConfigIds) {
  if (!isMessage(request, github.ListProjectPullRequestsRequestSchema)) return false;
  const id = request.projectId;

  if (!id) return true;

  const explicitHome = id.startsWith(localProjectPrefix);
  const reference = explicitHome ? id.slice(localProjectPrefix.length) : id;

  if (!isEntityId(reference) || splitId(reference).node)
    throw new ConnectError("Choose a project for this module list.", Code.InvalidArgument);
  const projects = await ids.projects();
  const local = projects.toLocal(reference);

  if (projects.known.has(reference) && projects.local.has(local)) request.projectId = local;
  else if (explicitHome) request.projectId = reference;
  else throw request.cursor ? changedModuleList() : new ConnectError("Project not found.", Code.NotFound);

  return true;
}

export async function publishModuleListProjects(response: Message, ids: ConfigIds, node: string) {
  if (!isMessage(response, github.ListProjectPullRequestsResponseSchema)) return false;
  const projects = await ids.projects();

  for (const row of response.items)
    for (const workspace of row.workspaces)
      workspace.projectId = projects.local.has(workspace.projectId)
        ? projects.toGlobal(workspace.projectId)
        : qualifyId(workspace.projectId, node);

  return true;
}

export async function projectModuleListProjects(response: Message, ids: ConfigIds, node: string) {
  if (!isMessage(response, github.ListProjectPullRequestsResponseSchema)) return new Set<string>();
  const projects = await ids.projects();
  const shared = new Set<string>();

  for (const row of response.items)
    for (const workspace of row.workspaces) {
      const remote = workspace.projectId;
      const local = projects.toLocal(remote);
      const projected = !splitId(remote).node && projects.local.has(local);

      workspace.projectId = projected ? local : qualifyId(remote, node);

      if (projected) shared.add(local);
    }

  return shared;
}
