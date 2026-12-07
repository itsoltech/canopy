import { isMessage, type Message } from "@bufbuild/protobuf";
import { connectors, github, type moduleLists } from "@canopy/contracts";
import { MODULE_LIST_HOME, isEntityId, qualifyId, splitId } from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { changedModuleList } from "../module-lists/snapshot.ts";
import type { ConfigIds } from "./routed-config.ts";

const chooseProject = () => new ConnectError("Choose a project for this module list.", Code.InvalidArgument);
const chooseHome = () => new ConnectError("Choose a home for this module list.", Code.InvalidArgument);
const chooseSource = () => new ConnectError("Choose a source on the same computer.", Code.InvalidArgument);

function isModuleList(request: Message) {
  return (
    isMessage(request, github.ListProjectPullRequestsRequestSchema) ||
    isMessage(request, connectors.ListIssuesRequestSchema)
  );
}

export function requireModuleListHome(request: Message, routed: boolean) {
  if (!isModuleList(request) && !isMessage(request, github.ResolveProjectPullRequestRequestSchema)) return;

  if (isModuleList(request) && request.projectId && !isEntityId(request.projectId)) throw chooseProject();

  const home = splitId(request.homeId);

  if (request.homeId && (!isEntityId(request.homeId) || home.id !== MODULE_LIST_HOME || Boolean(home.node) !== routed))
    throw chooseHome();

  if (isMessage(request, connectors.ListIssuesRequestSchema) && request.homeId && !home.node) throw chooseHome();

  if (isMessage(request, connectors.ListIssuesRequestSchema) && request.sourceId) {
    if (
      !isEntityId(request.sourceId) ||
      Boolean(splitId(request.sourceId).node) !== routed ||
      (!routed && request.sourceId.includes("~"))
    )
      throw chooseSource();
  }
}

/** An unqualified project can reach a remote home only as an admitted shared project. */
export function requireSharedIssueProject(request: Message, known: ReadonlySet<string>) {
  if (
    isMessage(request, connectors.ListIssuesRequestSchema) &&
    request.projectId &&
    !splitId(request.projectId).node &&
    !known.has(request.projectId)
  )
    throw request.cursor ? changedModuleList() : new ConnectError("Project not found.", Code.NotFound);
}

/** The link only accepts unqualified values. Distinguish an explicit home ID from a shared alias. */
const localProjectPrefix = "local:";

export function markModuleListFilter(request: Message, outbound: Message) {
  if (isModuleList(request) && isModuleList(outbound) && splitId(request.projectId).node) {
    outbound.projectId = localProjectPrefix + outbound.projectId;

    return true;
  }

  return false;
}

export async function receiveModuleListFilter(request: Message, ids: ConfigIds) {
  if (!isModuleList(request)) return false;
  const id = request.projectId;

  if (isMessage(request, connectors.ListIssuesRequestSchema)) {
    if (request.homeId && request.homeId !== MODULE_LIST_HOME) throw chooseHome();

    if (request.sourceId && (!isEntityId(request.sourceId) || splitId(request.sourceId).node)) throw chooseSource();
  }

  if (!id) return true;

  const explicitHome = id.startsWith(localProjectPrefix);
  const reference = explicitHome ? id.slice(localProjectPrefix.length) : id;

  if (!isEntityId(reference) || splitId(reference).node) throw chooseProject();

  const projects = await ids.projects();
  const local = projects.toLocal(reference);

  if (projects.known.has(reference) && projects.local.has(local)) request.projectId = local;
  else if (explicitHome) request.projectId = reference;
  else throw request.cursor ? changedModuleList() : new ConnectError("Project not found.", Code.NotFound);

  return true;
}

export function isModuleListResponse(response: Message) {
  return (
    isMessage(response, github.ListProjectPullRequestsResponseSchema) ||
    isMessage(response, connectors.ListIssuesResponseSchema)
  );
}

function moduleListWorkspaces(response: Message): moduleLists.ModuleWorkspace[] {
  if (isMessage(response, github.ListProjectPullRequestsResponseSchema))
    return response.items.flatMap((row) => row.workspaces);

  if (isMessage(response, connectors.ListIssuesResponseSchema))
    return response.items.flatMap((row) => row.workspaces.flatMap((match) => match.workspace ?? []));

  return [];
}

export async function publishModuleListProjects(response: Message, ids: ConfigIds, node: string) {
  if (!isModuleListResponse(response)) return false;
  const projects = await ids.projects();

  for (const workspace of moduleListWorkspaces(response))
    workspace.projectId = projects.local.has(workspace.projectId)
      ? projects.toGlobal(workspace.projectId)
      : qualifyId(workspace.projectId, node);

  return true;
}

export async function projectModuleListProjects(response: Message, ids: ConfigIds, node: string) {
  const shared = new Set<string>();

  if (!isModuleListResponse(response)) return shared;
  const projects = await ids.projects();

  for (const workspace of moduleListWorkspaces(response)) {
    const remote = workspace.projectId;
    const local = projects.toLocal(remote);
    const projected = !splitId(remote).node && projects.local.has(local);

    workspace.projectId = projected ? local : qualifyId(remote, node);

    if (projected) shared.add(local);
  }

  return shared;
}
