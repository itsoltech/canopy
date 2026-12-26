import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { bots, ui } from "@canopy/contracts";
import { summarizeToday, type TodayItem } from "@canopy/client-state/discovery/today";
import { scheduleHeading } from "@canopy/client-state/schedule-display";
import type { DailyPlan } from "@canopy/client-state/today-plan";
import { computerName, listsThreads, sharesThreads } from "@canopy/domain/computer-presence";
import { nodeRef, splitId } from "@canopy/domain/computers";
import { isSide } from "@canopy/domain/thread-tree";

/** The overview uses node IDs and linked lists may use their short routing references. */
export function todayHomes(computers: readonly ui.LinkedComputer[]) {
  const homes = new Map<string, ui.LinkedComputer>();
  const available = new Set<string>();
  let partial = false;

  for (const home of computers) {
    if (!listsThreads(home)) continue;

    if (!sharesThreads(home) || home.unavailableReason) {
      partial = true;
      continue;
    }

    homes.set(home.nodeId, home);
    homes.set(nodeRef(home.nodeId), home);
    available.add(nodeRef(home.nodeId));
  }

  return { homes, available, partial };
}

type Places = {
  homes: ReadonlyMap<string, ui.LinkedComputer>;
  projects: ReadonlyMap<string, ui.Project>;
  threads: ReadonlyMap<string, ui.Thread>;
};

/** Keep the same snapshot between membership changes on the shared foreground clock. */
export function activityClock(day: string, list?: bots.ListBotsResponse, tasks?: readonly ui.Schedule[]) {
  const tomorrow = new Date(`${day}T12:00:00`).setHours(24, 0, 0, 0);
  let asOf = 0;
  let deadline = 0;

  return (now: number) => {
    if (now >= asOf && now < deadline) return String(asOf);
    asOf = now;
    deadline = tomorrow > now ? tomorrow : Infinity;

    for (const bot of list?.bots ?? []) {
      const card = bot.pendingApproval;

      if (card?.status !== "pending" || !card.expiresAt || card.threadId) continue;
      const at = timestampMs(card.expiresAt);

      if (at > now) deadline = Math.min(deadline, at);
    }

    for (const task of tasks ?? []) {
      if (task.status !== "active" || !task.nextRunAt) continue;
      const at = timestampMs(task.nextRunAt);

      if (at >= now) deadline = Math.min(deadline, at + 1);
    }

    return String(asOf);
  };
}

function describeActivity(item: TodayItem, places: Places) {
  const { source, key, label, at, preview } = item;
  const thread = source?.kind === "thread" ? source.thread : undefined;
  const bot = source?.kind === "bot" ? source.bot : undefined;
  const node = thread?.nodeId || bot?.nodeId;
  const machine = node && places.homes.get(node);
  const title = bot ? bot.configuration?.name || "Bot" : thread?.title || "New thread";
  const project = thread && places.projects.get(thread.projectId);
  const location = thread ? project?.name || (isSide(thread) ? "Side thread" : "Thread") : bot && "Bot";
  const place = [location, machine && computerName(machine)].filter(Boolean).join(" · ");

  return {
    rowId: key,
    kind: source?.kind ?? "draft",
    id: thread?.id ?? bot?.id ?? "",
    title,
    place,
    project,
    label,
    at,
    preview,
  } as const;
}

export function todayActivity(
  places: Places,
  now: number,
  plan: DailyPlan,
  drafts: ReadonlyMap<string, number>,
  list?: bots.ListBotsResponse,
) {
  const staleBotHomes = new Set<string>();

  for (const home of [...(list?.unavailableComputers ?? []), ...(list?.refreshingComputers ?? [])]) {
    const ref = nodeRef(home.nodeId);
    staleBotHomes.add(ref);
    staleBotHomes.add(places.homes.get(ref)?.nodeId ?? home.nodeId);
  }

  const setAside = new Set(
    plan.entries.filter((entry) => entry.done || entry.day !== plan.date).map((entry) => entry.id),
  );

  const summary = summarizeToday(
    {
      threads: places.threads,
      computers: places.homes,
      bots: list?.bots ?? [],
      staleBotHomes,
      now,
    },
    drafts,
    setAside,
  );

  const describe = (item: TodayItem) => describeActivity(item, places);

  return {
    attention: summary.attention.map(describe),
    working: summary.working.map(describe),
    completed: summary.completed.map(describe),
    unfinished: summary.unfinished.map(describe),
    partial: !!staleBotHomes.size,
  };
}

export function comingUp(schedules: readonly ui.Schedule[], places: Places, now: number) {
  return schedules
    .flatMap((task) => {
      if (task.status !== "active" || !task.nextRunAt) return [];
      const at = timestampMs(task.nextRunAt);
      const home = splitId(task.id).node;

      if (at < now || (home && !places.homes.has(home))) return [];
      const threadId = task.target === "new_thread" ? "" : task.threadId;
      const thread = places.threads.get(threadId);
      const project = places.projects.get(task.projectId || task.newThread?.projectId || "")?.name;

      const destination = threadId ? thread?.title || "" : project ? `New thread in ${project}` : "New thread";

      return [
        {
          rowId: task.id,
          title: scheduleHeading(task),
          at,
          threadId,
          destination,
          removed: Boolean(thread?.worktree?.removedAt),
        },
      ];
    })
    .sort((a, b) => a.at - b.at);
}

export type Activity = ReturnType<typeof describeActivity>;

export type Upcoming = ReturnType<typeof comingUp>[number];
