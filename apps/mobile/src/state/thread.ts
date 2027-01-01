import { LockedDesktopActivity } from "@canopy/client-state/locked-desktop-activity";
import { ThreadPreviewActivity, type PreviewActivity } from "@canopy/client-state/thread-preview-activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { ConnectError } from "@connectrpc/connect";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { useSession } from "./session";
import { useStream } from "./stream";
import { useThreadHistoryPage } from "./thread-history";
import {
  ThreadWatchRecovery,
  threadWatchMessage,
  threadUpdateFailure,
  threadWatchFailure,
} from "@canopy/domain/thread-watch-recovery";
import { recordThreadWatchFailure } from "@canopy/domain/diagnostics";
import { useThreadPersistence } from "./thread-persistence";
import { useThreadPresentation } from "./thread-presentation";
import { useVisibility } from "../ui/viewport";
import { threadWatchReady } from "@canopy/domain/thread-watch-state";
import { useThreadLiveness } from "./thread-liveness";
import {
  mobileSnapshotStarted,
  mobileSnapshotFinished,
  mobileCurrentVisible,
  mobileMeasurements,
} from "../features/settings/client-diagnostics";

function applyUpdate(previous: ui.ThreadSnapshot | undefined, update: ui.ThreadUpdate) {
  try {
    return applyThreadUpdate(previous, update);
  } catch (cause) {
    const failure = threadUpdateFailure(cause);
    throw new ConnectError("Thread resynchronization required", failure.code, {
      "canopy-sync-reason": failure.reason ?? "decode_error",
      "canopy-frame-bytes": String(failure.frameBytes ?? 0),
    });
  }
}

function useThreadPreview(id: string) {
  const { client } = useSession();
  const preview = useMemo(() => new ThreadPreviewActivity(), [id, client]);
  const [previewActivity, setPreviewActivity] = useState<PreviewActivity>();

  const clearPreview = useCallback(() => {
    preview.clear();
    setPreviewActivity(undefined);
  }, [preview]);

  function applyPreview(snapshot: ui.ThreadSnapshot, update: ui.ThreadUpdate, previous?: ui.ThreadSnapshot) {
    const before = preview.current;
    preview.apply(snapshot, update, previous);

    if (before !== preview.current) setPreviewActivity(preview.current);
  }

  return { previewActivity, applyPreview, clearPreview };
}

/** Read the durable base before subscribing; every retry uses the latest atomic checkpoint. */
export function useThreadSnapshot(id: string) {
  const { client, session } = useSession();
  const persistence = useThreadPersistence(id);
  const { snapshot, setSnapshot, current, view, loaded, reset } = persistence;
  const repair = useMemo(() => new ThreadWatchRecovery(), [id, client]);
  const [lockedTurnId, setLockedTurnId] = useState("");
  const locked = useMemo(() => new LockedDesktopActivity(setLockedTurnId), [id, client]);
  const { previewActivity, applyPreview, clearPreview } = useThreadPreview(id);
  useEffect(() => () => locked.clear(), [locked]);
  const pageSize = useRef(12);
  const computerAway = useMemo(() => ({ current: false }), [id, client]);
  const visible = useVisibility();
  const { syncStatus, begin, receive } = useThreadPresentation(persistence);

  const stream = useStream(
    client && loaded && visible
      ? (signal) => {
          begin();
          signal.addEventListener("abort", clearPreview, { once: true });

          return client.api.watchThread(
            {
              threadId: id,
              pageSize: pageSize.current,
              sequence: true,
              includeRunningTasks: true,
              includePreviewActivity: true,
              syncCursor: current.current?.syncCursor,
              incremental: true,
              cursor: current.current?.cursor ?? "",
              fromTurnId: current.current?.historyBeforeTurnId ?? "",
              historyVersion: current.current?.historyVersion ?? "",
            },
            { signal },
          );
        }
      : null,
    (update: ui.ThreadUpdate) => {
      const sampled =
        update.change.case === "snapshot" || update.change.case === "batch" ? mobileSnapshotStarted(id) : 0;

      if (update.syncStatus) computerAway.current = update.syncStatus.reason === "computer_unreachable";

      const previous = current.current;

      current.current = applyUpdate(previous, update);
      locked.apply(current.current, update, previous);
      applyPreview(current.current, update, previous);
      mobileSnapshotFinished(sampled);

      const caughtUp = threadWatchReady(update);
      receive(update, previous, caughtUp);

      if (caughtUp) {
        computerAway.current = false;
        mobileCurrentVisible(id);
        repair.advanced(current.current.syncCursor?.appliedSeq ?? 0n);
      }

      return caughtUp;
    },
    `${session?.deviceId}:${id}`,
    (error) => {
      locked.clear();
      clearPreview();

      const failure = threadWatchFailure(
        error.code,
        error.metadata.get("canopy-sync-reason") ?? "",
        error.metadata.get("canopy-error-scope") === "computer" ||
          (error.metadata.get("canopy-stream-ended") === "true" && computerAway.current),
        Number(error.metadata.get("canopy-frame-bytes")),
      );

      failure.transport =
        [4, 14].includes(error.code) &&
        !error.metadata.has("canopy-sync-reason") &&
        error.metadata.get("canopy-error-scope") !== "thread" &&
        error.metadata.get("canopy-stream-ended") !== "true";
      const decision = repair.failed(failure);
      recordThreadWatchFailure(mobileMeasurements, failure, decision.reason);

      if (decision.action === "reset" || decision.action === "smaller") reset();

      if (decision.action === "smaller") pageSize.current = 8;
      console.warn("Thread watch failed", { reason: decision.reason, code: error.code, action: decision.action });

      return {
        retry: decision.action !== "stop",
        issue: threadWatchMessage(decision.reason),
        detail: `RPC ${failure.code} · ${decision.reason}`,
      };
    },
  );

  const connection = syncStatus?.reason ? "error" : stream.connection;

  useThreadLiveness(id, () => current.current?.syncCursor, connection, stream.retry);

  const history = useThreadHistoryPage(id, client?.api, persistence, stream.retry);

  return {
    snapshot,
    previewActivity: (connection === "live" || connection === "syncing") && visible ? previewActivity : undefined,
    locked: { activity: locked, turnId: lockedTurnId, connection },
    view,
    history,
    stream: {
      ...stream,
      connection,
      ...(syncStatus?.reason && {
        issue: threadWatchMessage(syncStatus.reason, syncStatus.computerName),
      }),
      retry() {
        repair.reset();
        stream.retry();
      },
      loadFromScratch() {
        reset();
        repair.reset();
        pageSize.current = 12;
        stream.retry();
      },
    },
    syncStatus,
    setSnapshot(update: (previous: ui.ThreadSnapshot | undefined) => ui.ThreadSnapshot | undefined) {
      current.current = update(current.current);
      setSnapshot(current.current);
    },
  };
}

export function useLockedTurnId(
  { activity, turnId, connection }: ReturnType<typeof useThreadSnapshot>["locked"],
  away: boolean,
) {
  const watching = !away && (connection === "live" || connection === "syncing");

  useEffect(() => {
    if (!watching) activity.clear();
  }, [activity, watching, turnId]);

  return watching ? turnId : "";
}
