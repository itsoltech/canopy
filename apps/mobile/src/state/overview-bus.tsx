import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { ThreadHeadSelectionProvider } from "./thread-head-selection";
import { OverviewBootstrap } from "./overview-bootstrap";
import { useSession } from "./session";
import { useStream } from "./stream";
import { OverviewInvalidation } from "@canopy/domain/shared-query-events";
import { plannedDeparture } from "../api/departure";

type Listener = (update: ui.OverviewUpdate) => void;

/**
 * The pairing's only `WatchOverview` subscription. Overview, settings and shared reads all listen here,
 * so the gateway opens only one remote overview subscription per linked computer for this phone.
 */
function useOverviewBusState() {
  const { client, session, queries, modelCatalog, drafts, today, threadCache } = useSession();
  const listeners = useRef(new Set<Listener>());
  const snapshots = useRef(0);
  const [bootstrap] = useState(() => new OverviewBootstrap());
  const heads = useRef<readonly ui.ThreadSyncCursor[]>([]);
  const [overviewHeadIds, setOverviewHeadIds] = useState("");
  const invalidation = useMemo(() => new OverviewInvalidation(queries), [queries]);

  const stream = useStream(
    client
      ? async function* (signal) {
          const close = bootstrap.opening(signal);

          try {
            yield* client.api.watchOverview(
              {
                includeSnapshot: true,
                threadHeadIds: overviewHeadIds ? overviewHeadIds.split(",") : [],
                watchMemoryHabits: true,
              },
              { signal },
            );
          } finally {
            close();
          }
        }
      : null,
    (update: ui.OverviewUpdate) => {
      const change = update.change;
      bootstrap.observe(update);

      if (change.case === "mobileRoutes") client?.update(change.value);

      if (change.case === "threadHeads") heads.current = change.value.heads;

      if (change.case === "gatewayDeparture") client?.departure.receive(change.value);

      if (change.case === "thread") void threadCache?.reconcile(change.value)?.catch(() => {});

      if (change.case === "thread" && change.value.deletedAt) {
        drafts?.removeThread(change.value.id);
        today?.remove(change.value.id);
      }

      for (const listener of listeners.current) listener(update);

      if (change.case === "models") modelCatalog.apply(change.value);

      // A snapshot after a resubscription means the stream had a gap: shared reads are stale once.
      if (change.case === "mobileSnapshot") {
        const departure = client?.departure.snapshot();

        if (client && plannedDeparture(departure))
          void client.api
            .getUpdates({}, { timeoutMs: 10_000 })
            .then((snapshot) => client.departure.reconcile(snapshot, departure))
            .catch(() => {});

        const gap = snapshots.current++ > 0;
        invalidation.synced(change.value.overview?.workers ?? [], change.value.threads, gap);

        if (gap) modelCatalog.invalidate();
      } else invalidation.apply(update);
    },
    `overview:${session?.deviceId}:${overviewHeadIds}`,
  );

  const subscribe = useMemo(
    () => (listener: Listener) => {
      listeners.current.add(listener);

      if (bootstrap.feeds) listener(bootstrap.feeds);

      return () => {
        listeners.current.delete(listener);
      };
    },
    [bootstrap],
  );

  const threadHead = useMemo(() => (id: string) => heads.current.find((head) => head.threadId === id), []);

  const receiveHeads = useCallback((value: ui.ThreadHeads) => {
    heads.current = value.heads;
    const update = create(ui.OverviewUpdateSchema, { change: { case: "threadHeads", value } });

    for (const listener of listeners.current) listener(update);
  }, []);

  return useMemo(
    () => ({ stream, subscribe, threadHead, bootstrap, receiveHeads, setOverviewHeadIds }),
    [stream, subscribe, threadHead, bootstrap, receiveHeads],
  );
}

const Context = createContext<ReturnType<typeof useOverviewBusState> | null>(null);

export function OverviewBusProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();

  return <OverviewBusSession key={session?.deviceId ?? "unpaired"}>{children}</OverviewBusSession>;
}

function OverviewBusSession({ children }: { children: ReactNode }) {
  const bus = useOverviewBusState();

  return (
    <Context.Provider value={bus}>
      <ThreadHeadSelectionProvider receive={bus.receiveHeads} fallback={bus.setOverviewHeadIds}>
        {children}
      </ThreadHeadSelectionProvider>
    </Context.Provider>
  );
}

function useOverviewBus() {
  const value = useContext(Context);

  if (!value) throw new Error("Missing OverviewBusProvider");

  return value;
}

/** The connection of the shared overview stream. */
export const useOverviewStream = () => useOverviewBus().stream;
export const useOverviewThreadHead = () => useOverviewBus().threadHead;
export const useOverviewBootstrap = () => useOverviewBus().bootstrap;

export { useOverviewHeadSelection } from "./thread-head-selection";

/** Late subscribers receive this connection’s advertised feeds before subsequent live updates. */
export function useOverviewEvents(listener: Listener) {
  const { subscribe } = useOverviewBus();
  const receive = useEffectEvent(listener);

  useEffect(() => subscribe((update) => receive(update)), [subscribe]);
}
