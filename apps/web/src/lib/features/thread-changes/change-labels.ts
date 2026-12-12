import type { ui } from "@canopy/contracts";

const outcomes = new Map([
  ["completed", "Completed"],
  ["failed", "Failed"],
  ["interrupted", "Stopped"],
  ["resumed", "Resumed"],
  ["failed_resumed", "Resumed after an error"],
  ["failed_recovered", "Completed after an error"],
]);

const goals = new Map([
  ["active", "Goal active"],
  ["paused", "Goal paused"],
  ["blocked", "Goal blocked"],
  ["usage_limited", "Goal at usage limit"],
  ["budget_limited", "Goal at budget limit"],
  ["achieved", "Goal achieved"],
  ["cancelled", "Goal cancelled"],
]);

const decisions = new Map([
  ["allowed", "Approved"],
  ["declined", "Declined"],
  ["answered", "Answered"],
  ["expired", "Request expired"],
  ["cancelled", "Request cancelled"],
]);

export function changeLabel({ kind, status, goalError }: ui.ThreadChange) {
  if (kind === "goal") return goalError ? "Goal update failed" : (goals.get(status) ?? "Goal updated");

  if (kind === "thread") return "Thread failed to start";

  if (kind === "turn") return outcomes.get(status) ?? "Turn updated";

  if (status === "pending") return kind === "permission" ? "Needs approval" : "Needs an answer";

  return decisions.get(status) ?? "Request updated";
}

export function changeTone({ status, goalError }: ui.ThreadChange) {
  if (status === "pending" || status === "blocked" || status.endsWith("_limited"))
    return "text-amber-800 dark:text-amber-300";

  if (status === "failed" || goalError) return "text-rose-700 dark:text-rose-400";

  if (status === "resumed" || status === "failed_resumed") return "text-sky-700 dark:text-sky-400";

  return "text-muted";
}

/** The gateway returns newest first. Keep each project's newest change as its sort key. */
export function projectGroups(changes: readonly ui.ThreadChange[]) {
  const groups = new Map<string, { id: string; name: string; entries: ui.ThreadChange[] }>();

  for (const change of changes) {
    const { projectId: id, projectName: name } = change;
    const group = groups.get(id);

    if (group) group.entries.push(change);
    else groups.set(id, { id, name, entries: [change] });
  }

  return [...groups.values()];
}
