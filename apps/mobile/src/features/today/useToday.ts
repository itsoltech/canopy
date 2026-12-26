import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { draftTimes } from "@canopy/client-state/discovery/today";
import type { DailyPlan } from "@canopy/client-state/today-plan";
import { settingsSectionMethods } from "@canopy/ui/settings";
import { useAppearance } from "../../state/appearance";
import { useBotList } from "../../state/bot-list";
import { useOverview } from "../../state/overview";
import { useVisibleOverviewThreads } from "../../state/overview-threads";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { useTimeLabel } from "../../ui/time";
import { useVisibility } from "../../ui/viewport";
import { useResumeDraft } from "../new-thread/useResumeDraft";
import { activityClock, comingUp, todayActivity, todayHomes } from "./activity";

const idle = () => () => {};
const zero = () => 0;

function useTodayDrafts(visible: boolean, hasDraft: boolean) {
  const local = useSession().drafts?.local;
  const version = useSyncExternalStore(visible && local ? local.subscribe : idle, local?.snapshot ?? zero);

  // The local store publishes membership changes. Re-read timestamps after editing a draft elsewhere.
  return useMemo(() => {
    const times = draftTimes(local && (!visible || local.version === version) ? local.list() : []);

    if (!hasDraft) times.delete("");

    return times;
  }, [local, version, visible, hasDraft]);
}

function useTodayQueries(watch: boolean, connected: string) {
  const { client, queries } = useSession();
  const { botsEnabled } = useAppearance();

  const caps = useSharedQuery(
    "GetClientCapabilities",
    (signal) => (client ? client.api.getClientCapabilities({}, { signal }) : Promise.reject(new Error("Not paired"))),
    watch,
    30_000,
  );

  const methods = !caps.error && !caps.stale ? caps.data?.methods : undefined;
  const supports = (name: string) => !!methods?.includes(name);
  const bots = useBotList();
  const showBots = botsEnabled && supports("ListBots");
  const list = showBots && !bots.error && !bots.stale ? bots.data : undefined;

  const schedules = settingsSectionMethods["/settings/schedules"].every(supports);

  const tasks = useSharedQuery(
    "ListSchedules",
    (signal) => (client ? client.api.listSchedules({}, { signal }) : Promise.reject(new Error("Not paired"))),
    watch && schedules,
    30_000,
  );

  const previous = useRef(connected);
  useEffect(() => {
    // Overview events invalidate schedules. A linked computer coming back online also changes the list.
    if (previous.current !== connected) queries.invalidate("ListSchedules");
    previous.current = connected;
  }, [queries, connected]);

  return {
    list,
    showBots,
    loading: (!methods && !caps.error) || (showBots && !list && !bots.error),
    failure: caps.error
      ? "Couldn’t check which features are available."
      : showBots && bots.error
        ? "Couldn’t load bots."
        : "",
    retry: () => void (caps.error ? caps : bots).reload().catch(() => {}),
    retrying: caps.error ? caps.loading : bots.loading,
    schedules,
    tasks: schedules && !tasks.error && !tasks.stale ? tasks.data?.schedules : undefined,
    scheduleError: !!tasks.error,
    retryTasks: () => void tasks.reload().catch(() => {}),
    refreshing: tasks.loading,
    canEdit: supports("UpdateSchedule") && supports("PreviewSchedule"),
    canCreate: supports("CreateSchedule") && supports("PreviewSchedule"),
  };
}

export function useToday(plan: DailyPlan, day: string) {
  const { client, active, online } = useSession();
  const { modulesReady, threadsEnabled } = useAppearance();
  const { computers, projects, loaded, stream } = useOverview();
  const visible = useVisibility();
  const threads = useVisibleOverviewThreads();
  const { hasDraft, resume } = useResumeDraft();
  const drafts = useTodayDrafts(visible, hasDraft);

  const live = !!client && online && loaded && stream.connection === "live" && modulesReady && threadsEnabled;
  const watch = visible && active && live;
  const homes = useMemo(() => todayHomes(computers), [computers]);
  const byProject = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const byId = useMemo(() => new Map(threads.map((t) => [t.id, t])), [threads]);
  const places = useMemo(() => ({ homes: homes.homes, projects: byProject, threads: byId }), [homes, byProject, byId]);
  const connected = useMemo(() => [...homes.available].sort().join(","), [homes]);
  const query = useTodayQueries(watch, connected);
  const clock = useMemo(() => activityClock(day, query.list, query.tasks), [day, query.list, query.tasks]);
  const now = Number(useTimeLabel(clock, watch));

  const activity = useMemo(
    () => (live ? todayActivity(places, now, plan, drafts, query.list) : undefined),
    [live, places, now, plan, drafts, query.list],
  );

  const upcoming = useMemo(
    () => (live && query.tasks ? comingUp(query.tasks, places, now) : []),
    [live, query.tasks, places, now],
  );

  return {
    ...query,
    activity,
    upcoming,
    hasDraft,
    resume,
    places,
    partial: homes.partial || activity?.partial,
    disconnected: !online || (!live && !["connecting", "syncing", "live"].includes(stream.connection)),
    reconnect: stream.retry,
  };
}

export type Today = ReturnType<typeof useToday>;
