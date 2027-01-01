import type { ui } from "@canopy/contracts";
import { needsYou, workingTreeCount } from "@canopy/domain/thread-activity";
import { compareThreadOrder, type ThreadSortMode } from "@canopy/domain/thread-order";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
import { groupSideThreads, isSide } from "@canopy/domain/thread-tree";

/** An absent flag means this thread or its gateway doesn't support detaching. */
export function threadGroupingAction(thread: ui.Thread, automaticSection: boolean) {
  if (thread.detachedFromSource === undefined || thread.deletedAt || thread.status === "archived") return;

  if (thread.startedByThreadId)
    return thread.detachedFromSource
      ? { label: "Reattach to thread", icon: "link" as const }
      : { label: "Detach from thread", icon: "arrow-turn-up-right" as const };

  if (!automaticSection) return;

  return thread.detachedFromSource
    ? { label: "Restore grouping", icon: "arrow-uturn-left" as const }
    : { label: "Move to Threads", icon: "chat-bubble-left" as const };
}

export function threadGroupingResult(thread: ui.Thread) {
  if (thread.startedByThreadId) return thread.detachedFromSource ? "Thread detached" : "Thread reattached";

  return thread.detachedFromSource ? "Moved to Threads" : "Grouping restored";
}

export const isArchivedSidebarThread = (thread: ui.Thread | undefined): thread is ui.Thread =>
  !!thread && !thread.spawnedByAgent && !thread.deletedAt && thread.status === "archived";

const ownerRequest = (thread: ui.Thread) =>
  !thread.deletedAt &&
  thread.status !== "archived" &&
  (needsYou(thread) || (!!thread.hasPendingRequests && thread.interactionRoute !== "parent"));

/** Keep the overview intact for direct links and decisions. Only requests routed to the user interrupt isolation. */
export const visibleInThreadList = (thread: ui.Thread, includeAutoresearch = false) =>
  includeAutoresearch || !thread.autoresearchRole || ownerRequest(thread);

export function sidebarWorkingCount(
  threads: readonly ui.Thread[],
  lookup: (id: string) => ui.Thread | undefined,
  includeAutoresearch: boolean,
) {
  return workingTreeCount(threads, lookup, (thread) => {
    const parent = thread.spawnedByAgent && lookup(thread.parentThreadId);

    return (
      !visibleInThreadList(thread, includeAutoresearch) ||
      (!!parent && !visibleInThreadList(parent, includeAutoresearch)) ||
      isThreadSnoozed(thread, lookup)
    );
  });
}

type ThreadIndex = readonly ui.Thread[] | ReadonlyMap<string, ui.Thread>;

function hasResearch(index: ThreadIndex) {
  for (const t of index.values()) if (t.autoresearchRole) return true;

  return false;
}

/** Reuse the overview's map unless isolation changes which parents can be looked up. */
function listedThreads(index: ThreadIndex, includeAutoresearch = false): ReadonlyMap<string, ui.Thread> {
  if (includeAutoresearch || !hasResearch(index)) return "get" in index ? index : new Map(index.map((t) => [t.id, t]));

  // Subagents have no row of their own. Keep the parent until the owner answers their request.
  const attention = new Set<string>();

  for (const t of index.values()) if (t.spawnedByAgent && ownerRequest(t)) attention.add(t.parentThreadId);

  const visible = new Map<string, ui.Thread>();

  for (const t of index.values()) if (visibleInThreadList(t) || attention.has(t.id)) visible.set(t.id, t);

  return visible;
}

/** Pinned side threads already have their own row. Subagents only surface as attention on their parent. */
export function sidebarChildren(children: readonly ui.Thread[], rootIds: ReadonlySet<string> = new Set()) {
  return {
    sides: groupSideThreads(children.filter((t) => !t.spawnedByAgent && !rootIds.has(t.id))),
    subagentsNeedingInput: children.filter((t) => !t.deletedAt && t.spawnedByAgent && needsYou(t)),
  };
}

/** Archived children remain discoverable in Previous agents. Active pins are flat roots;
 * snoozed trees have their own section, including any pinned sides. */
export function sidebarThreads(
  index: ThreadIndex,
  settings: Pick<ui.SidebarSettings, "projectIds" | "pinnedThreadIds"> & {
    workerIds?: readonly string[];
    includeAutoresearch?: boolean;
  },
  query: string,
  projectName: (id: string) => string,
  sortMode: ThreadSortMode = "activity",
) {
  const byId = listedThreads(index, settings.includeAutoresearch);
  const projects = new Set(settings.projectIds);
  const workers = new Set(settings.workerIds);

  const eligible = (t: ui.Thread | undefined) =>
    t && !t.deletedAt && (!projects.size || projects.has(t.projectId)) && (!workers.size || workers.has(t.workerId));

  // Archived agents remain searchable as children but never need their own row or snooze lookup.
  const active: ui.Thread[] = [];
  const lookup = (id: string) => byId.get(id);
  const snoozedIds = new Set<string>();

  for (const t of byId.values()) {
    if (t.status === "archived" || !eligible(t)) continue;
    active.push(t);

    if (isThreadSnoozed(t, lookup)) snoozedIds.add(t.id);
  }

  const pins = new Set(settings.pinnedThreadIds);
  const sides = new Map<string, ui.Thread[]>();
  const snoozedSides = new Map<string, ui.Thread[]>();

  // A visible parent's activity includes its subagents, even on a worker or project outside the filter.
  for (const t of byId.values()) {
    if (!eligible(byId.get(t.parentThreadId)) || t.deletedAt || (!t.spawnedByAgent && !eligible(t))) continue;

    const parentSnoozed = snoozedIds.has(t.parentThreadId);

    if (!parentSnoozed && snoozedIds.has(t.id)) continue;
    const children = parentSnoozed ? snoozedSides : sides;
    const siblings = children.get(t.parentThreadId);

    if (siblings) siblings.push(t);
    else children.set(t.parentThreadId, [t]);
  }

  const q = query.trim().toLowerCase();

  const matches = (t: ui.Thread) =>
    !q || t.title.toLowerCase().includes(q) || projectName(t.projectId).toLowerCase().includes(q);

  const roots = active.filter((t) => {
    if (t.spawnedByAgent) return false;

    if (snoozedIds.has(t.id)) return false;

    // Parent events arrive before their cascade children; never flash those children as active roots.
    const parent = byId.get(t.parentThreadId);

    if (isSide(t) && parent?.status === "archived") return false;

    if (isSide(t) && !pins.has(t.id) && eligible(parent)) return false;

    return matches(t) || (sides.get(t.id) ?? []).some(matches);
  });

  roots.sort((a, b) => {
    return Number(pins.has(b.id)) - Number(pins.has(a.id)) || compareThreadOrder(a, b, sortMode);
  });

  const snoozed = active.filter(
    (t) =>
      snoozedIds.has(t.id) &&
      !t.spawnedByAgent &&
      byId.get(t.parentThreadId)?.status !== "archived" &&
      !snoozedIds.has(t.parentThreadId) &&
      (matches(t) || (snoozedSides.get(t.id) ?? []).some(matches)),
  );

  snoozed.sort((a, b) => compareThreadOrder(a, b, sortMode));

  return { roots, sides, pins, snoozed, snoozedSides, byId };
}

/** An archived side under an active main belongs to Previous agents, including when it is current. */
export function collapsedArchivedThread(
  current: ui.Thread | undefined,
  expanded: boolean,
  threads: ReadonlyMap<string, ui.Thread>,
  projectIds: readonly string[],
  query: string,
  projectName: (id: string) => string,
  workerIds: readonly string[] = [],
  includeAutoresearch = false,
): ui.Thread | undefined {
  if (expanded || !isArchivedSidebarThread(current) || !visibleInThreadList(current, includeAutoresearch)) return;

  if (projectIds.length && !projectIds.includes(current.projectId)) return;

  if (workerIds.length && !workerIds.includes(current.workerId)) return;
  const q = query.trim().toLowerCase();

  if (q && !current.title.toLowerCase().includes(q) && !projectName(current.projectId).toLowerCase().includes(q))
    return;
  const parent = threads.get(current.parentThreadId);

  if (isSide(current) && parent && !parent.deletedAt && parent.status !== "archived") return;

  return current;
}
