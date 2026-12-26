import { create } from "@bufbuild/protobuf";
import { splitId } from "@canopy/domain/computers";
import { ui } from "@canopy/contracts";
import { newThreadSeed } from "#lib/features/threads/new-thread-seed.ts";
import { issueSources } from "./issue-feed.svelte.ts";
import { issueStatus } from "./issue-look.ts";
import type { IssueRow } from "./issues-api.ts";

/** A workspace an issue can start a thread in, and why it matched. */
export interface IssuePlace {
  projectId: string;
  workspaceId: string;
  /** The account that matched the workspace: a mention of the issue goes through it. */
  sourceId: string;
  title: string;
  description: string;
  /** Why a thread can't start there now; undefined when it can. */
  blocked?: string | undefined;
}

/** What the places need: the workspace's project and its worker, and whether the list read the matching account. */
export interface PlaceLookup {
  threadsOn: boolean;
  /** Why an account's matches come from an earlier read only (`issueUnverified`). */
  unverified: (sourceId: string) => string | undefined;
  hasProject: (id: string) => boolean;
  worker: (id: string) => { name: string; online: boolean; nodeId: string } | undefined;
  machine: (nodeId: string) => string | undefined;
}

type Worker = ReturnType<PlaceLookup["worker"]>;

const reasons = new Map([
  ["repository", "Uses this repository"],
  ["linear_project", "Uses this Linear project"],
  ["project_grant", "Can use this account"],
]);

function blocked(match: { sourceId: string; projectId: string }, worker: Worker, lookup: PlaceLookup) {
  const { sourceId, projectId } = match;

  if (!lookup.threadsOn) return "Turn on Threads to start a thread.";
  const unverified = lookup.unverified(sourceId);

  if (unverified) return unverified;

  if (!lookup.hasProject(projectId)) return "This project isn't available. Refresh the list to update it.";

  if (!worker) return "This worker is unavailable. Choose another workspace.";

  return worker.online
    ? undefined
    : `${worker.name ? `“${worker.name}”` : "This worker"} is offline. Start it or choose another workspace.`;
}

/** The workspaces of an issue, once each, by project then workspace name. */
export function issuePlaces(item: IssueRow, lookup: PlaceLookup): IssuePlace[] {
  const places = new Map<string, IssuePlace & { reasons: Set<string>; computer: string; workspace: string }>();

  for (const match of item.workspaces) {
    const workspace = match.workspace;

    if (!workspace?.projectId || !workspace.workspaceId) continue;
    const known = places.get(workspace.workspaceId);
    const reason = reasons.get(match.reason) ?? "Matches this issue";

    if (known) {
      known.reasons.add(reason);
      continue;
    }

    const worker = lookup.worker(workspace.workerId);
    const machine = worker?.nodeId ? lookup.machine(worker.nodeId) : undefined;

    places.set(workspace.workspaceId, {
      projectId: workspace.projectId,
      workspaceId: workspace.workspaceId,
      sourceId: match.sourceId,
      title: workspace.projectLabel || "Project",
      description: "",
      blocked: blocked({ sourceId: match.sourceId, projectId: workspace.projectId }, worker, lookup),
      reasons: new Set([reason]),
      computer: [worker?.name, machine].filter(Boolean).join(" on "),
      workspace: workspace.workspaceLabel,
    });
  }

  return [...places.values()]
    .map(({ reasons: why, computer, workspace, ...place }) => ({
      ...place,
      description: [workspace, computer, ...why].filter(Boolean).join(" · "),
    }))
    .toSorted((a, b) => a.title.localeCompare(b.title) || a.description.localeCompare(b.description));
}

/**
 * The account and workspace must route to the issue's home. Shared project IDs can be local on both computers.
 */
function mention(item: IssueRow, place: IssuePlace | undefined): ui.IssueSearchMatch | undefined {
  const source = place && issueSources(item).find((candidate) => candidate.sourceId === place.sourceId);

  if (!place || !source?.accountId) return undefined;
  const home = splitId(item.homeId).node;

  if (splitId(source.accountId).node !== home || splitId(place.workspaceId).node !== home) return undefined;

  return create(ui.IssueSearchMatchSchema, {
    accountId: source.accountId,
    provider: source.provider,
    key: item.key,
    title: item.title,
    url: item.url,
    status: issueStatus(item),
    accountLabel: source.label,
    description: "",
    pullRequest: false,
  });
}

/**
 * Opens a new thread of the gateway `scope` that starts with `Work on` and the issue: its mention, or editable text
 * with its key, title and address where no mention can carry it. Without a place the owner chooses the project on the
 * new-thread page.
 */
export function startIssueThread(item: IssueRow, scope: string, place?: IssuePlace): void {
  if (place?.blocked) return;
  const issue = mention(item, place);
  const text = `${item.key}: ${item.title}${item.url ? ` (${item.url})` : ""}`;
  const at = place && { projectId: place.projectId, workspaceId: place.workspaceId };

  void newThreadSeed.open({ lead: "Work on ", ...(issue ? { issue } : { text }) }, scope, at);
}
