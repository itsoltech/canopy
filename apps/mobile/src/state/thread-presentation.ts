import { useEffect, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { threadSyncStatus } from "@canopy/domain/thread-watch-recovery";
import { sameListRow } from "./overview-thread-store";
import type { useThreadPersistence } from "./thread-persistence";

const refreshMs = 100;

/** Never postpone controls, removals, requests or a change to the actions available in the composer. */
function streaming(update: ui.ThreadUpdate, before: ui.ThreadSnapshot | undefined, after: ui.ThreadSnapshot) {
  const { change } = update;

  if (!before || update.syncStatus?.reason) return false;

  if (change.case === "event") return change.value.event?.body.case === "itemDelta";

  if (change.case !== "batch") return false;

  if (before.thread !== after.thread && !(before.thread && after.thread && sameListRow(before.thread, after.thread)))
    return false;

  return change.value.records.every(
    ({ value, removed }) => !removed && (value.case === "item" || value.case === "thread"),
  );
}

/** Only React publication is grouped. Reads, writes and retries always see the fully applied checkpoint. */
export function useThreadPresentation({ current, setSnapshot }: ReturnType<typeof useThreadPersistence>) {
  const [syncStatus, setSyncStatus] = useState<ui.ThreadSyncStatus>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ready = useRef(false);
  const pending = useRef<ui.ThreadSyncStatus | undefined>(undefined);

  useEffect(() => {
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      pending.current = undefined;
      ready.current = false;
    };
  }, [current]);

  function flush() {
    clearTimeout(timer.current);
    timer.current = undefined;
    // Paging or a local action may already have published a newer version.
    setSnapshot(current.current);
    setSyncStatus(pending.current);
  }

  function receive(update: ui.ThreadUpdate, previous: ui.ThreadSnapshot | undefined, caughtUp: boolean | null) {
    const { change } = update;
    const becameReady = caughtUp && !ready.current;

    if (caughtUp !== null) ready.current = caughtUp;

    // A live head advances on every token. Only outstanding work and errors are displayed.
    if (update.syncStatus?.reason) pending.current = update.syncStatus;
    else if (caughtUp) pending.current = undefined;
    else if (change.case === "batch") pending.current = threadSyncStatus(change.value);
    else if (update.syncStatus) pending.current = update.syncStatus;

    if (!becameReady && current.current && streaming(update, previous, current.current)) {
      timer.current ??= setTimeout(flush, refreshMs);
    } else flush();
  }

  function begin() {
    ready.current = false;
  }

  return { syncStatus, begin, receive };
}
