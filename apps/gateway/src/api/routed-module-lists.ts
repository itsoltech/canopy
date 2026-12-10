import { isMessage, type Message } from "@bufbuild/protobuf";
import { connectors, github, type moduleLists } from "@canopy/contracts";
import {
  MODULE_LIST_HOME,
  OWNER_ISSUE_LIST_CAPABILITY,
  PROJECT_PR_LIST_CAPABILITY,
  isEntityId,
  qualifyId,
  splitId,
} from "@canopy/domain/computers";
import { Code, ConnectError } from "@connectrpc/connect";
import { moduleListV2Capability } from "../computers/capabilities.ts";
import { computersState } from "../computers/runtime-context.ts";
import { computersChannel, computersRelayChannel } from "../computers/runtime-remote.ts";
import type { LinkedComputers } from "../computers/runtime.ts";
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

const updateModuleList = () =>
  new ConnectError("Update Canopy on the linked computers to use these list filters.", Code.Unimplemented);

export function requireModuleListPeer(computers: LinkedComputers, nodeId: string, request: Message) {
  if (!isModuleList(request) && !isMessage(request, github.ResolveProjectPullRequestRequestSchema)) return false;
  const issues = isMessage(request, connectors.ListIssuesRequestSchema);
  const v1 = issues ? OWNER_ISSUE_LIST_CAPABILITY : PROJECT_PR_LIST_CAPABILITY;
  const capabilities = computers.capabilities(nodeId);

  if (!capabilities.includes(v1))
    throw new ConnectError(
      `Update Canopy on the linked computer to list ${issues ? "issues" : "project pull requests"}.`,
      Code.Unimplemented,
    );

  const v2 = moduleListV2Capability(request);

  if (!v2) return false;

  if (!capabilities.includes(v2) || !computers.hello().capabilities.includes(v2)) throw updateModuleList();
  const via = computers.relay.entries.get(nodeId)?.via_node_id;
  const hop = via ? computersRelayChannel(computers, via) : computersChannel(computers, nodeId);

  const connection =
    hop && [...(computers[computersState].active.get(via || nodeId) ?? [])].find((c) => c.remote === hop);

  if (connection && !connection.capabilities?.has(v2)) throw updateModuleList();

  return true;
}

export async function* verifyModuleListResponse(responses: AsyncIterable<Message>) {
  try {
    for await (const response of responses) {
      if (!isModuleListResponse(response) || !(response.listContractVersion >= 2)) throw updateModuleList();
      yield response;
    }
  } catch (cause) {
    if (
      cause instanceof ConnectError &&
      cause.code === Code.FailedPrecondition &&
      [
        "All computers need an update for this linked action",
        "The linked computer needs an update for this action",
      ].includes(cause.rawMessage)
    )
      throw updateModuleList();

    throw cause;
  }
}

function requireModuleListRefresh(request: Message, routed: boolean) {
  if (!isModuleList(request)) return;

  if (request.cursor && (request.refresh || request.refreshSourceIds.length))
    throw new ConnectError("Refresh must start a new list.", Code.InvalidArgument);

  if (request.refreshSourceIds.some((id) => !isEntityId(id) || Boolean(splitId(id).node) !== routed))
    throw chooseSource();
}

export function requireModuleListHome(request: Message, routed: boolean) {
  if (!isModuleList(request) && !isMessage(request, github.ResolveProjectPullRequestRequestSchema)) return;
  requireModuleListRefresh(request, routed);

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
  requireModuleListRefresh(request, false);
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
