import type { ui } from "@canopy/contracts";
import { basename } from "./humanize.ts";
import { headLabel } from "./git-heads.ts";
import type { SidebarEntry } from "./sidebar-entries.ts";

export interface SidebarGrouping {
  groupByWorktree?: boolean;
  automaticSection?: boolean | "threads";
  automaticOpen?: boolean;
  botNames?: ReadonlyMap<string, string>;
}

function automaticHeading(
  { startedByThreadId, startedByBotId, scheduleId }: ui.Thread,
  byId: ReadonlyMap<string, ui.Thread>,
  grouping: SidebarGrouping,
): SidebarEntry {
  if (startedByThreadId) {
    // The source can be outside the selected projects or workers.
    const source = byId.get(startedByThreadId);
    const title = source && !source.deletedAt && source.title;
    const heading = title ? (grouping.automaticSection === "threads" ? title : `Thread · ${title}`) : "Unknown thread";

    return { key: `heading:thread:${startedByThreadId}`, groupKind: "thread", heading };
  }

  if (startedByBotId) {
    const name = grouping.botNames?.get(startedByBotId);

    return { key: `heading:bot:${startedByBotId}`, groupKind: "bot", heading: name ? `Bot · ${name}` : "Unknown bot" };
  }

  return scheduleId
    ? { key: "heading:scheduled", groupKind: "schedule", heading: "Scheduled threads" }
    : { key: "heading:other", groupKind: "other", heading: "Other automatic threads" };
}

/** Keep the selected order both within each group and by its first visible member. */
export function automaticSidebarEntries(
  threads: readonly ui.Thread[],
  byId: ReadonlyMap<string, ui.Thread>,
  grouping: SidebarGrouping,
): SidebarEntry[] {
  const groups = new Map<string, { heading: SidebarEntry; members: SidebarEntry[] }>();

  for (const thread of threads) {
    const heading = automaticHeading(thread, byId, grouping);
    const group = groups.get(heading.key) ?? { heading, members: [] };
    group.members.push({ key: thread.id, thread, depth: 1 });
    groups.set(heading.key, group);
  }

  return [...groups.values()].flatMap(({ heading, members }) => [{ ...heading, count: members.length }, ...members]);
}

/** Group identity follows the directory on its computer, never a mutable branch name. */
export function projectSidebarEntries(
  id: string,
  name: string,
  threads: readonly ui.Thread[],
  grouping: SidebarGrouping,
  workspaces: readonly ui.Workspace[] = [],
): SidebarEntry[] {
  const key = `heading:project:${id}`;

  const entries: SidebarEntry[] = [{ key, heading: name, groupKind: "project", projectId: id, count: threads.length }];

  if (!grouping.groupByWorktree) {
    return [
      ...entries,
      ...threads.map((thread) => ({ key: thread.id, thread, groupedProject: true, depth: 1 as const })),
    ];
  }

  const groups = new Map<string, { directory: string; threads: ui.Thread[] }>();

  for (const thread of threads) {
    const directory =
      thread.worktree?.path ||
      workspaces.find((workspace) => workspace.id === thread.workspaceId)?.rootPath ||
      thread.cwd;

    const identity = JSON.stringify([id, thread.nodeId, thread.workerId, directory]);
    const members = groups.get(identity);

    if (members) members.threads.push(thread);
    else groups.set(identity, { directory, threads: [thread] });
  }

  for (const [identity, { directory, threads: members }] of groups) {
    const first = members[0]!;
    const head = first.worktree ?? first.checkoutHead;
    const label = head && headLabel(head);

    const target = members.find(
      (thread) =>
        (!thread.worktree || (thread.worktree.id && !thread.worktree.removedAt)) &&
        workspaces.some((workspace) => workspace.id === thread.workspaceId),
    );

    entries.push({
      key: `heading:worktree:${identity}`,
      heading: label || basename(directory) || "Main checkout",
      groupKind: "worktree",
      depth: 1,
      groupTitle: directory,
      projectId: id,
      groupWorkspaceId: target?.workspaceId,
      groupWorktreeId: target?.worktree?.id,
      count: members.length,
    });

    for (const thread of members) entries.push({ key: thread.id, thread, groupedProject: true, depth: 2 });
  }

  return entries;
}

/** Search reveals matches without changing the saved disclosure state. */
export function visibleSidebarEntries(
  entries: readonly SidebarEntry[],
  collapsed: readonly string[],
  searching: boolean,
): readonly SidebarEntry[] {
  if (searching || !collapsed.length) return entries;
  const hidden = new Set(collapsed);
  let groupHidden = false;
  let worktreeHidden = false;

  return entries.filter((entry) => {
    if (entry.groupKind === "worktree") {
      worktreeHidden = hidden.has(entry.key);

      return !groupHidden;
    }

    if (entry.heading) {
      groupHidden = !!entry.groupKind && hidden.has(entry.key);
      worktreeHidden = false;

      return true;
    }

    return !groupHidden && !worktreeHidden;
  });
}
