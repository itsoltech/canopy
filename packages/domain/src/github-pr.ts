import type { github } from "@canopy/contracts";
import type { IconName } from "./design/icon-names.ts";

export const offlinePullRequestDetail = "This computer is offline. The last verified page is shown.";

export type PullRequestTone = "success" | "danger" | "warning" | "merged" | "muted";

export interface PullRequestLook {
  label: string;
  icon: IconName;
  tone: PullRequestTone;
  rank: number;
  spinning?: boolean;
}

const look = (label: string, icon: IconName, tone: PullRequestTone, rank = 4, spinning = false): PullRequestLook => ({
  label,
  icon,
  tone,
  rank,
  spinning,
});

export function checkLook(state: string): PullRequestLook {
  switch (state.toLowerCase()) {
    case "success":
      return look("Passed", "check-circle", "success", 3);
    case "failure":
    case "error":
      return look("Failed", "x-circle", "danger", 0);
    case "timed_out":
      return look("Timed out", "hourglass", "danger", 0);
    case "action_required":
      return look("Action required", "exclamation-circle", "warning", 0);
    case "in_progress":
    case "pending":
      return look("Running", "arrow-path", "warning", 1, true);
    case "queued":
    case "waiting":
    case "requested":
      return look("Queued", "clock", "warning", 2);
    case "cancelled":
      return look("Cancelled", "no-symbol", "muted");
    case "skipped":
      return look("Skipped", "arrow-turn-up-right", "muted");
    case "neutral":
      return look("Neutral", "minus", "muted");
    default:
      return look("Checks unavailable", "exclamation-circle", "muted");
  }
}

export function pullRequestLook(state: string): PullRequestLook {
  switch (state) {
    case "open":
      return look("Open", "git-pull-request", "success");
    case "merged":
      return look("Merged", "git-merge", "merged");
    case "closed":
      return look("Closed", "git-pull-request-closed", "danger");
    case "draft":
      return look("Draft", "git-pull-request-draft", "muted");
    default:
      return look("Unavailable", "question-mark-circle", "muted");
  }
}

export interface ThreadPullRequestBadge {
  look: PullRequestLook;
  /** The newest linked pull request's number; zero while its details are unknown. */
  number: number;
  /** Linked pull requests besides the newest one; all of them while `number` is zero. */
  more: number;
  /** The whole badge in words: the row's tooltip and accessible name. */
  label: string;
}

/**
 * The sidebar row's pull request mark (docs/threads.md, "Wiersz wątku"): the newest linked pull request's state and
 * number, and `+N` for the others. Without known details (no GitHub account yet) it shows only how many are linked.
 */
export function threadPullRequestBadge(thread: {
  newestPullRequest?: github.PullRequestSummary | undefined;
  pullRequestCount: number;
}): ThreadPullRequestBadge | undefined {
  const count = thread.pullRequestCount;
  const pr = thread.newestPullRequest;
  const number = pr?.ref?.number ?? 0;

  if (count === 0 && !number) return undefined;

  const total = Math.max(count, 1);

  if (!pr || !number) {
    return {
      look: look("Linked", "git-pull-request", "muted"),
      number: 0,
      more: total,
      label: total === 1 ? "1 linked pull request" : `${total} linked pull requests`,
    };
  }

  const state = pullRequestLook(pr.state);
  const more = total - 1;

  return {
    look: state,
    number,
    more,
    label: `${state.label} pull request #${number}${more ? `, ${more} more linked` : ""}`,
  };
}

/** A linked pull request without known details: still loading, or the last refresh failed with a reason. */
export function unknownPullRequestLook(detail: string): PullRequestLook {
  return detail
    ? look("Pull request unavailable", "exclamation-triangle", "warning")
    : look("Loading pull request…", "arrow-path", "muted", 4, true);
}

/** A background refresh is pending: a link shows its last known summary and has no failure reason yet. */
export function pullRequestsRefreshing(response: github.ThreadPullRequestsResponse | undefined) {
  return !!response?.links.some(
    (link) => link.stale && !link.detail && !["closed", "merged"].includes(link.summary?.state ?? ""),
  );
}

export function reviewerLook(state: string): PullRequestLook {
  switch (state) {
    case "approved":
      return look("Approved", "check-circle", "success");
    case "changes_requested":
      return look("Changes requested", "exclamation-circle", "danger");
    case "requested":
      return look("Requested", "clock", "muted");
    case "commented":
      return look("Commented", "chat-bubble-left", "muted");
    default:
      return look("Dismissed", "minus", "muted");
  }
}

export function timelineLook(kind: string, state: string, category = ""): PullRequestLook {
  if (category === "review") return reviewerLook(state);

  if (kind.includes("Check") || kind.includes("Status")) return checkLook(state);
  const icon = category === "commit" ? "git-fork" : "document-text";

  switch (kind) {
    case "MergedEvent":
      return pullRequestLook("merged");
    case "ClosedEvent":
      return pullRequestLook("closed");
    case "ReopenedEvent":
      return look("Reopened", "git-fork", "success");
    case "ConvertToDraftEvent":
      return pullRequestLook("draft");
    case "ReviewRequestedEvent":
      return look("Requested a review", "clock", "muted");
    case "ReviewRequestRemovedEvent":
      return look("Removed a review request", "minus", "muted");
    case "ReadyForReviewEvent":
      return look("Marked as ready for review", "check-circle", "muted");
    case "LabeledEvent":
      return look("Added a label", "document-text", "muted");
    case "UnlabeledEvent":
      return look("Removed a label", "document-text", "muted");
    case "HeadRefForcePushedEvent":
      return look("Force-pushed the head branch", "git-fork", "muted");
    case "BaseRefChangedEvent":
      return look("Changed the base branch", "git-fork", "muted");
    case "HeadRefDeletedEvent":
      return look("Deleted the head branch", "git-fork", "muted");
    case "RenamedTitleEvent":
      return look("Changed the title", "pencil-square", "muted");
    case "AssignedEvent":
      return look("Added an assignee", "user", "muted");
    case "UnassignedEvent":
      return look("Removed an assignee", "user", "muted");
    default:
      return look(
        kind.replace(/Event$/, "").replace(/([a-z])([A-Z])/g, "$1 $2"),
        category === "comment" ? "chat-bubble-left" : icon,
        "muted",
      );
  }
}

export const sortedChecks = (checks: readonly github.PullRequestCheck[]) =>
  [...checks].sort((a, b) => checkLook(a.state).rank - checkLook(b.state).rank);

const terminalCheckStates = new Set([
  "success",
  "failure",
  "error",
  "timed_out",
  "action_required",
  "cancelled",
  "skipped",
  "neutral",
  "completed",
]);

export interface PullRequestProgress {
  done: number;
  total: number;
}

export const checkComplete = (state: string) => terminalCheckStates.has(state.toLowerCase());

export function checksProgress(checks: readonly github.PullRequestCheck[], total = checks.length) {
  if (total === 0) return undefined;

  return {
    done: Math.min(total, checks.filter((check) => checkComplete(check.state)).length),
    total,
  } satisfies PullRequestProgress;
}

export function jobStepsProgress(jobs: readonly github.PullRequestJob[]) {
  const steps = jobs.flatMap((job) => job.steps);

  if (steps.length === 0) return undefined;

  return {
    done: steps.filter((step) => checkComplete(step.state)).length,
    total: steps.length,
  } satisfies PullRequestProgress;
}

export function checksSummary(snapshot: github.PullRequestSnapshot) {
  const states = snapshot.checks.map((c) => checkLook(c.state));
  const failing = states.filter((s) => s.rank === 0).length;
  const running = states.filter((s) => s.rank === 1 || s.rank === 2).length;

  if (failing || running)
    return [failing && `${failing} failing`, running && `${running} running`].filter(Boolean).join(" · ");

  if (!states.length) return "No checks available";

  if (snapshot.completeness !== "complete" || states.length < (snapshot.summary?.checksCount ?? 0))
    return "Some checks unavailable";

  if (states.every((s) => s.label === "Passed")) return "All checks passed";

  return `${states.filter((s) => s.label === "Passed").length} passed · ${states.filter((s) => s.label !== "Passed").length} other`;
}

/** The original label colour is bounded hex; choose WCAG's higher-contrast foreground in either theme. */
export function labelColors(value: string) {
  const color = /^[0-9a-f]{6}$/i.test(value) ? value : "d4d4d8";

  const linear = [0, 2, 4]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

  const luminance = linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;

  return { background: `#${color}`, foreground: luminance > 0.179 ? "#000000" : "#ffffff" };
}
