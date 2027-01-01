import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { router, useGlobalSearchParams } from "expo-router";
import { useOverview } from "../../state/overview";
import { useOverviewEvents } from "../../state/overview-bus";
import { useOverviewThreads } from "../../state/overview-threads";
import { useDevicePreferences } from "../settings/device-preferences";
import {
  notificationEvent,
  newInteractionNotice,
  researchNotifications,
  threadNotificationTitle,
} from "@canopy/domain/thread-notification";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
import { useAppearance } from "../../state/appearance";
import { useSession } from "../../state/session";
import { InAppAlertBanner } from "./InAppAlertBanner";
import { useBotAlerts, type InAppAlert } from "./useBotAlerts";

type NoticeBaseline = { thread: ui.Thread; snoozed: boolean };

function threadSnoozed(threads: ReadonlyMap<string, ui.Thread>, id: string) {
  const thread = threads.get(id);

  return !!thread && isThreadSnoozed(thread, (parentId) => threads.get(parentId));
}

/** Alert only for live changes after the initial snapshot, never replay historical results. */
export function InAppAlerts() {
  const threads = useOverviewThreads();
  const { loaded } = useOverview();
  const { active } = useSession();
  const { threadsEnabled, botsEnabled } = useAppearance();
  const { values, loaded: preferencesReady } = useDevicePreferences();
  const { id, run } = useGlobalSearchParams<{ id?: string; run?: string }>();
  const [finished] = useState(researchNotifications);
  const previous = useRef<Map<string, NoticeBaseline> | null>(null);
  const byId = useMemo(() => new Map(threads.map((thread) => [thread.id, thread])), [threads]);
  const sequence = useRef(0);
  const [alert, setAlert] = useState<(InAppAlert & { sequence: number }) | undefined>();

  const showAlert = useCallback((notice: InAppAlert) => {
    setAlert({ ...notice, sequence: ++sequence.current });
  }, []);

  useBotAlerts(id, (threadId) => threadSnoozed(byId, threadId), showAlert);

  useOverviewEvents(({ change }) => {
    if (
      change.case !== "autoresearchFinished" ||
      !active ||
      !threadsEnabled ||
      !preferencesReady ||
      values.inAppNotifications !== "on"
    )
      return;
    const notice = finished(change.value);

    if (notice && run !== change.value.runId)
      showAlert({ id: change.value.runId, kind: "autoresearch", title: notice.title, status: notice.body });
  });

  useEffect(() => {
    if (!loaded || !active || !threadsEnabled) {
      previous.current = null;

      return;
    }

    const before = previous.current;
    previous.current = new Map(
      threads.map((thread) => [thread.id, { thread, snoozed: threadSnoozed(byId, thread.id) }]),
    );

    if (!before || values.inAppNotifications !== "on") return;

    for (const thread of threads) {
      // A subagent's human-routed question appears on its parent.
      const target = thread.spawnedByAgent ? byId.get(thread.parentThreadId) : thread;

      if (!target || target.spawnedByAgent || target.id === id || target.deletedAt || target.status === "archived")
        continue;
      const prior = before.get(target.id);

      if (!prior || prior.snoozed || previous.current.get(target.id)?.snoozed) continue;

      const event = thread.spawnedByAgent
        ? !thread.deletedAt && newInteractionNotice(before.get(thread.id)?.thread, thread) && "answer"
        : notificationEvent(prior.thread, thread);

      if (!event) continue;

      showAlert({
        id: target.id,
        kind: "thread",
        title: threadNotificationTitle(target),
        status: event === "answer" || event === "approval" ? "Needs input" : thread.unseenResult,
      });
      break;
    }
  }, [threads, byId, loaded, id, active, values.inAppNotifications, threadsEnabled, showAlert]);
  useEffect(() => {
    if (!alert) return;
    const timer = setTimeout(() => setAlert((current) => (current === alert ? undefined : current)), 6000);

    return () => clearTimeout(timer);
  }, [alert]);

  const alertedThreadId = alert?.kind === "thread" ? alert.id : alert?.threadId;
  const muted = alertedThreadId && threadSnoozed(byId, alertedThreadId);

  if (alert && (!active || muted || !(alert.kind === "bot" ? botsEnabled : threadsEnabled))) {
    setAlert(undefined);

    return null;
  }

  if (!alert || values.inAppNotifications !== "on") return null;

  function dismiss() {
    setAlert((current) => (current === alert ? undefined : current));
  }

  return (
    <InAppAlertBanner
      key={alert.sequence}
      alert={alert}
      onDismiss={dismiss}
      onOpen={() => {
        if (alert.kind === "autoresearch") router.push({ pathname: "/autoresearch", params: { run: alert.id } });
        else router.push({ pathname: alert.kind === "bot" ? "/bot/[id]" : "/thread/[id]", params: { id: alert.id } });
        dismiss();
      }}
    />
  );
}
