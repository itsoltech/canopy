import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "expo-router";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { updatesRunning, type UpdateRequest } from "./model";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { confirmUpdate } from "./confirmation";
import { useUpdateNotices } from "./use-update-notices";
import { bulkUpdatesAvailable, plannedUpdateRun } from "@canopy/domain/release/update-plan";
import {
  canopyUpdateAction,
  canopyUpdateSnapshot,
  updateControlMessage,
  updateGatewayMessage,
} from "@canopy/domain/release/update-actions";
import {
  furthestStatus,
  gatewayUpdateLifecycle,
  runStatuses,
  updateTargetKey,
  type UpdateStatus,
} from "@canopy/domain/release/update-status";

/** What the user just asked for, shown at once and replaced by the gateway's answer (or reverted by its error). */
interface Optimistic {
  run: ui.UpdateRun | undefined;
  rows: ReadonlyMap<string, UpdateStatus>;
}

function expected(request: UpdateRequest, snapshot: ui.UpdatesSnapshot | undefined, target: string) {
  if (request.action === "update_all" && snapshot) return { run: plannedUpdateRun(snapshot, ""), rows: new Map() };
  const steps = snapshot?.run?.steps ?? [];
  let retried: ui.UpdateStep[] = [];

  if (request.action === "retry_failed") retried = steps.filter((step) => ["failed", "blocked"].includes(step.state));

  if (request.action === "retry_step") retried = steps.filter((_, index) => index === (request.updateStepIndex ?? 0));

  const rows = new Map<string, UpdateStatus>([
    ...retried.map((step) => [updateTargetKey(step), "starting"] as const),
    ...(target ? [[target, "starting"] as const] : []),
  ]);

  return rows.size ? { run: undefined, rows } : undefined;
}

/** Web: UpdatesState.run / rowStatus / failedStep. Each row's state from the run and the user's last action. */
function useRunRows(snapshot: ui.UpdatesSnapshot | undefined, optimistic: Optimistic | undefined, pending: string) {
  // The run rows follow: the gateway's while it runs, otherwise the one just requested.
  const reportedRun = snapshot?.run;
  const run = reportedRun?.state === "running" ? reportedRun : (optimistic?.run ?? reportedRun);
  const statuses = useMemo(() => runStatuses(run), [run]);
  const active = !!pending || run?.state === "running" || gatewayUpdateLifecycle(snapshot?.gatewayState);

  const rowStatus = useCallback(
    (key: string, own: UpdateStatus | string) =>
      furthestStatus(furthestStatus(own, statuses.get(key)), optimistic?.rows.get(key)),
    [statuses, optimistic],
  );

  const failedStep = useCallback(
    (key: string) =>
      reportedRun && ["failed", "blocked"].includes(reportedRun.state)
        ? reportedRun.steps.findIndex(
            (step) => ["failed", "blocked"].includes(step.state) && updateTargetKey(step) === key,
          )
        : -1,
    [reportedRun],
  );

  return useMemo(() => ({ run, active, rowStatus, failedStep }), [run, active, rowStatus, failedStep]);
}

function useUpdateGeneration() {
  const { client } = useSession();
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;

    return () => {
      generation.current = current + 1;
    };
  }, [client]);

  return generation;
}

function useUpdatePolling({
  reload,
  busy,
}: {
  reload: (signal: AbortSignal) => Promise<ui.UpdatesSnapshot | undefined>;
  busy: boolean;
}) {
  const { client, active, online } = useSession();
  const { pushed, nudge } = useUpdateNotices(active, online);
  const scheduleRef = useRef({ busy, pushed });
  const reschedule = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    scheduleRef.current = { busy, pushed };
    reschedule.current?.();
  }, [busy, pushed]);

  useEffect(() => {
    if (!client || !active || !online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;

    const scheduleNext = () => {
      if (controller.signal.aborted || inFlight) return;
      clearTimeout(timer);
      timer = undefined;
      const { busy: isBusy, pushed: isPushed } = scheduleRef.current;
      const delay = isBusy ? 2500 : isPushed ? undefined : 60_000;

      if (delay !== undefined) timer = setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      timer = undefined;
      inFlight = true;

      try {
        await reload(controller.signal);
      } finally {
        inFlight = false;
      }

      scheduleNext();
    };

    reschedule.current = scheduleNext;
    // A change notice is merged with others arriving in the same moment.
    timer = setTimeout(() => void tick(), nudge ? 150 : 0);

    return () => {
      reschedule.current = undefined;
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, active, online, reload, nudge]);
}

/** Observes route changes outside UpdatesProvider so navigation never cascades to every useUpdates() consumer. */
function UpdateRouteObserver({
  onEnter,
}: {
  onEnter: (signal?: AbortSignal) => Promise<ui.UpdatesSnapshot | undefined>;
}) {
  const viewing = usePathname() === "/settings/app-updates";
  const wasViewing = useRef(false);

  useEffect(() => {
    const entered = viewing && !wasViewing.current;
    wasViewing.current = viewing;

    if (!entered) return;
    const controller = new AbortController();
    void onEnter(controller.signal);

    return () => controller.abort();
  }, [viewing, onEnter]);

  return null;
}

function useManageUpdates({
  snapshot,
  setSnapshot,
  snapshotRevision: snapshotRevisionRef,
  generation,
  reload,
}: {
  snapshot: ui.UpdatesSnapshot | undefined;
  setSnapshot: (value: ui.UpdatesSnapshot | undefined) => void;
  snapshotRevision: React.RefObject<number>;
  generation: React.RefObject<number>;
  reload: (signal?: AbortSignal) => Promise<ui.UpdatesSnapshot | undefined>;
}) {
  const { client } = useSession();
  const threads = useOverviewThreadStore();
  const [pending, setPending] = useState("");
  const [optimistic, setOptimistic] = useState<Optimistic>();
  const [error, setError] = useState("");
  const [details, setDetails] = useState("");
  const running = useRef(false);
  const latestSnapshot = useRef(snapshot);
  useEffect(() => {
    latestSnapshot.current = snapshot;
  }, [snapshot]);

  const manage = useCallback(
    async function manageUpdate(request: UpdateRequest, target = "") {
      // The dialog keeps the original command. Polling can replace it before the user confirms.
      const currentSnapshot = request.action === "force_worker" ? latestSnapshot.current : snapshot;

      if (!client || running.current || gatewayUpdateLifecycle(currentSnapshot?.gatewayState)) return;
      const current = generation.current;

      if (
        confirmUpdate(
          request,
          currentSnapshot,
          threads.snapshot(),
          (confirmed) => {
            if (current === generation.current) void manageUpdate(confirmed, target);
          },
          (message) => {
            setError(message);
            setDetails("");
          },
        )
      )
        return;
      running.current = true;
      snapshotRevisionRef.current++;
      setPending(request.action || "update");
      setOptimistic(expected(request, snapshot, target));
      setError("");
      setDetails("");
      const action = canopyUpdateAction(request.action);

      try {
        const value =
          request.action === "check" && !snapshot?.admin && !snapshot?.gatewayBundled
            ? undefined
            : await client.api.manageUpdates({ ...request, action }, { timeoutMs: 150_000 });

        if (value && current === generation.current) {
          snapshotRevisionRef.current++;
          setSnapshot(canopyUpdateSnapshot(value));
        }

        await reload();
      } catch (cause) {
        const failure = ConnectError.from(cause);
        const controlMessage = failure.code === Code.Unavailable ? updateControlMessage(failure.rawMessage) : "";

        // Older gateways report an empty plan with these same words.
        const emptyPlan =
          request.action === "update_all" &&
          failure.code === Code.FailedPrecondition &&
          failure.rawMessage.startsWith("No updates Canopy can install");

        if ((emptyPlan || controlMessage) && current === generation.current) {
          snapshotRevisionRef.current++;
          const refreshed = await reload();

          if (refreshed && gatewayUpdateLifecycle(refreshed.gatewayState)) return;

          if (emptyPlan && refreshed && !bulkUpdatesAvailable(refreshed)) return;
        }

        if (current === generation.current) {
          setError(
            emptyPlan
              ? failure.rawMessage
              : updateGatewayMessage(action, failure.rawMessage) ||
                  "Canopy could not finish this update action. Check the connection and retry.",
          );
          setDetails(emptyPlan || controlMessage ? "" : failure.rawMessage);
        }
      } finally {
        if (current === generation.current) {
          running.current = false;
          setPending("");
          setOptimistic(undefined);
        }
      }
    },
    [client, generation, reload, snapshot, setSnapshot, snapshotRevisionRef, threads],
  );

  const dismissError = useCallback(() => {
    setError("");
    setDetails("");
  }, []);

  return { pending, optimistic, error, details, manage, dismissError };
}

function useUpdatesState() {
  const { client } = useSession();
  const [snapshot, setSnapshot] = useState<ui.UpdatesSnapshot>();
  const [loadError, setLoadError] = useState("");
  const snapshotRevision = useRef(0);
  const generation = useUpdateGeneration();

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      if (!client) return;
      const current = generation.current;
      const revision = snapshotRevision.current;
      const departure = client.departure.snapshot();

      try {
        const value = await client.api.getUpdates({}, { ...(signal && { signal }), timeoutMs: 10_000 });

        if (current === generation.current && revision === snapshotRevision.current && !signal?.aborted) {
          const next = canopyUpdateSnapshot(value);
          setSnapshot(next);
          setLoadError("");
          client.departure.reconcile(value, departure);

          return next;
        }
      } catch {
        if (current === generation.current && !signal?.aborted)
          setLoadError("Could not load updates. Check the connection and retry.");
      }
    },
    [client, generation],
  );

  const { pending, optimistic, error, details, manage, dismissError } = useManageUpdates({
    snapshot,
    setSnapshot,
    snapshotRevision,
    generation,
    reload,
  });

  const rows = useRunRows(snapshot, optimistic, pending);
  // While an action is pending, reads keep going so its progress shows as soon as it starts.
  const busy = !!pending || (!!snapshot && updatesRunning(snapshot));
  useUpdatePolling({ reload, busy });

  const displayedError = error || (!snapshot ? loadError : "");

  return useMemo(
    () => ({
      snapshot,
      pending,
      error: displayedError,
      details,
      reload,
      manage,
      optimistic,
      ...rows,
      dismissError,
    }),
    [snapshot, pending, displayedError, details, reload, manage, optimistic, rows, dismissError],
  );
}

const Context = createContext<ReturnType<typeof useUpdatesState> | null>(null);

export function UpdatesProvider({ children }: { children: ReactNode }) {
  const value = useUpdatesState();

  return (
    <Context.Provider value={value}>
      <UpdateRouteObserver onEnter={value.reload} />
      {children}
    </Context.Provider>
  );
}

export function useUpdates() {
  const value = useContext(Context);

  if (!value) throw new Error("Missing UpdatesProvider");

  return value;
}
