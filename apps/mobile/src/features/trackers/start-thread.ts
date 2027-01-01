import { create } from "@bufbuild/protobuf";
import { ui, type connectors, type github, type moduleLists } from "@canopy/contracts";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { splitId } from "@canopy/domain/computers";
import { issueMention, parseIssueUrl, ISSUE_MENTION_LIMITS } from "@canopy/domain/mentions";
import { router } from "expo-router";
import type { MobileDrafts } from "../drafts/manager";
import { insertMention } from "../composer/message-value";

type Workspace = moduleLists.ModuleWorkspace;

export interface Place {
  workspace: Workspace;
  sourceId: string;
  reasons: string[];
}

const reasons = new Map([
  ["repository", "Uses this repository"],
  ["linear_project", "Uses this Linear project"],
  ["project_grant", "Can use this account"],
]);

export function places(issue: connectors.IssueListItem) {
  const found = new Map<string, Place>();

  for (const { workspace, sourceId, reason } of issue.workspaces) {
    if (!workspace?.workspaceId || !workspace.projectId) continue;
    const known: Place = found.get(workspace.workspaceId) ?? { workspace, sourceId, reasons: [] };
    const label = reasons.get(reason);

    if (label && !known.reasons.includes(label)) known.reasons.push(label);
    found.set(workspace.workspaceId, known);
  }

  return [...found.values()];
}

export interface Seed {
  lead: string;
  text: string;
  match?: ui.IssueSearchMatch | undefined;
  workspace?: Workspace | undefined;
  review?: { url: string; workspaces: string[] };
}

export function issueSeed(item: connectors.IssueListItem, homeId: string, place?: Place): Seed {
  const account = [item.source, ...item.otherSources].find((a) => a?.sourceId === place?.sourceId);
  const home = splitId(homeId).node;
  const workspace = place?.workspace;

  const match =
    workspace &&
    account?.accountId &&
    splitId(account.accountId).node === home &&
    splitId(workspace.workspaceId).node === home
      ? create(ui.IssueSearchMatchSchema, {
          accountId: account.accountId,
          provider: account.provider,
          key: item.key,
          title: item.title,
          url: item.url,
          status: item.status || item.state,
          accountLabel: account.label,
        })
      : undefined;

  return {
    lead: "Work on ",
    workspace,
    match,
    text: `${item.key}: ${item.title}${item.url ? " (" + item.url + ")" : ""}`,
  };
}

export function reviewSeed(
  snapshot: github.PullRequestSnapshot,
  ref: github.PullRequestRef,
  workspace: Workspace,
  workspaces: Workspace[],
): Seed {
  const url = `https://github.com/${ref.repositoryName}/pull/${ref.number}`;

  const match =
    !splitId(ref.id).node && snapshot.accountId
      ? create(ui.IssueSearchMatchSchema, {
          accountId: snapshot.accountId,
          provider: "github",
          key: `${ref.repositoryName}#${ref.number}`,
          url,
          title: snapshot.summary?.title ?? "",
          status: snapshot.summary?.state ?? "",
          pullRequest: true,
        })
      : undefined;

  return {
    lead: "Review ",
    workspace,
    match,
    text: url,
    review: { url, workspaces: workspaces.map((w) => w.workspaceId) },
  };
}

/** Add to the pairing's new-thread draft without passing text or account identifiers through the router. */
export function openDraft(drafts: MobileDrafts | null, seed: Seed, close: () => void) {
  if (!drafts || drafts.local.closed) return "The connection changed. Reopen this list.";
  const draft = drafts.get(newThreadDraftTarget);

  if (draft.locked || draft.reconciling)
    return "A thread is still starting. Check its progress before starting another.";
  const previous = draft.value.current;
  const text = previous.text.trim() ? previous.text + (/\s$/.test(previous.text) ? "" : " ") : seed.lead;
  const value = { ...previous, text };
  const match = seed.match;

  const valid =
    match &&
    parseIssueUrl(match.url) &&
    match.title.trim() &&
    match.title.length <= ISSUE_MENTION_LIMITS.title &&
    match.status.length <= ISSUE_MENTION_LIMITS.status &&
    !/[\p{Cc}\u2028\u2029]/u.test(match.title + match.status);

  draft.value.current =
    valid && match
      ? insertMention(value, { start: text.length, end: text.length }, issueMention(match)).value
      : { ...value, text: text + seed.text };
  draft.persist();

  if (seed.review) drafts.reviewLinks.keep(draft.requestId, draft.id, seed.review.url, seed.review.workspaces);
  const params = seed.workspace ? { project: seed.workspace.projectId, workspace: seed.workspace.workspaceId } : {};
  close();
  router.push({ pathname: "/new-thread", params });

  return "";
}
