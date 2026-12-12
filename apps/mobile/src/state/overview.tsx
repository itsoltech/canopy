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
import { ui } from "@canopy/contracts";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import {
  forgetComputerProjects,
  retainProjects,
  retainLinkedRows,
  replaceComputerProjects,
  replaceComputerRows,
  upsertLinkedRows,
  workersWithAvailability,
} from "@canopy/client-state/linked-snapshot";
import { projectChoices } from "@canopy/domain/projects";
import { useSession } from "./session";
import { changesOverview } from "./overview-bootstrap";
import { useOverviewEvents, useOverviewBootstrap, useOverviewStream } from "./overview-bus";
import { ThreadWarmingController, useThreadWarmerInstance } from "./thread-warming";
import { useSettleThread } from "./settle-thread";
import { useLastUsedAgent } from "./last-used-agent";
import { OverviewThreads, OverviewThreadsContext } from "./overview-threads";
import { sameComputer, sameProject, sameWorker, upsertComputer, upsertProject, useOverviewRows } from "./overview-rows";

const MAX_READ_CHANGES = 256;
const unpairedThreads = new OverviewThreads();

/** Keep stream metadata intact, and only apply the response while the original snooze is current. */
function applyThreadSnooze(threads: OverviewThreads, before: ui.Thread, saved: ui.Thread) {
  const row = threads.latestThread(before.id);

  if (!row || row.deletedAt || row.archivedAt || row.status === "archived" || row.snoozed !== before.snoozed) return;

  const deadline = (thread: ui.Thread) => (thread.snoozedUntil ? timestampMs(thread.snoozedUntil) : undefined);

  if (deadline(row) !== deadline(before) || (row.snoozed === saved.snoozed && deadline(row) === deadline(saved)))
    return;

  threads.upsert({ ...row, snoozed: saved.snoozed, snoozedUntil: saved.snoozedUntil });
}

function useInitialOverview(
  waiting: boolean,
  reload: (signal: AbortSignal) => Promise<void>,
  apply: (snapshot: ui.MobileOverviewSnapshot) => void,
) {
  const receive = useEffectEvent(apply);
  const bootstrap = useOverviewBootstrap();
  useEffect(() => {
    if (!waiting) return;
    const snapshot = bootstrap.take();

    if (snapshot) {
      receive(snapshot);

      return;
    }

    const controller = new AbortController();
    const read = () => void reload(controller.signal).catch(() => undefined);
    // The migration gate can mount this reader after the initial snapshot has already passed.
    // Otherwise let a prompt snapshot satisfy bootstrap, keeping unary reads for slow or older gateways.
    const timer = bootstrap.seen ? undefined : setTimeout(read, 500);

    if (timer === undefined) read();

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [waiting, bootstrap, reload]);

  return bootstrap;
}

function useLinkedReload(reload: (signal?: AbortSignal) => Promise<void>) {
  const linked = useRef<{ timer?: ReturnType<typeof setTimeout>; controller?: AbortController }>({});

  useEffect(() => {
    const current = linked.current;

    return () => {
      clearTimeout(current.timer);
      current.timer = undefined;
      current.controller?.abort();
      current.controller = undefined;
    };
  }, [reload]);

  return useCallback(() => {
    clearTimeout(linked.current.timer);
    linked.current.timer = setTimeout(() => {
      linked.current.timer = undefined;
      linked.current.controller?.abort();
      const controller = new AbortController();
      linked.current.controller = controller;
      void reload(controller.signal).catch(() => undefined);
    }, 50);
  }, [reload]);
}

function useOverviewData() {
  const { client, archivedCache } = useSession();
  const [threadStore] = useState(() => new OverviewThreads());
  useEffect(() => threadStore.stop, [threadStore]);
  const setThreads = threadStore.update;
  const { value: lastUsedAgent, receive: receiveLastUsedAgent, startRead: readLastUsedAgent } = useLastUsedAgent();
  const [projects, setProjects] = useOverviewRows(sameProject);
  const [workers, setWorkers] = useOverviewRows(sameWorker);
  const [computers, setComputers] = useOverviewRows(sameComputer);
  const [loaded, setLoaded] = useState(false);
  const [linkedReads, setLinkedReads] = useState(() => new Set<string>());
  const pending = useRef<ui.OverviewUpdate["change"][] | undefined>(undefined);

  useEffect(() => {
    if (!loaded || !archivedCache) return;

    const timer = setTimeout(() => {
      void archivedCache.rememberMetadata(projects, workers)?.catch(() => {});
    }, 500);

    return () => clearTimeout(timer);
  }, [archivedCache, loaded, projects, workers]);

  useWarmModels(workers, computers);

  const applyRowChange = useCallback(
    (change: ui.OverviewUpdate["change"]) => {
      if (change.case === "computer") setComputers((rows) => upsertComputer(rows, change.value));

      // Unlinked: its workers, projects and threads leave the lists.
      if (change.case === "computerRemoved") {
        setComputers((rows) => rows.filter((c) => c.nodeId !== change.value));
        setWorkers((rows) => rows.filter((r) => r.nodeId !== change.value));
        setProjects((rows) => forgetComputerProjects(rows, change.value));
        setThreads((rows) => rows.filter((r) => r.nodeId !== change.value));
      }

      // A linked computer reconnected: its rows replace the ones listed before.
      if (change.case === "computerSnapshot") {
        const { nodeId, overview, threads: listed } = change.value;

        setWorkers((rows) => replaceComputerRows(rows, overview?.workers ?? [], nodeId));
        setProjects((rows) => replaceComputerProjects(rows, overview?.projects ?? [], nodeId));
        setThreads((rows) => replaceComputerRows(rows, listed, nodeId));
      }

      if (change.case === "thread") threadStore.receive(change.value);

      if (change.case === "project") setProjects((rows) => upsertProject(rows, change.value));

      if (change.case === "worker") setWorkers((rows) => upsertLinkedRows(rows, [change.value]));

      if (change.case === "workerRemoved") setWorkers((rows) => rows.filter((r) => r.id !== change.value));
    },
    [setThreads, threadStore, setComputers, setProjects, setWorkers],
  );

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      if (!client) return;
      const changes: ui.OverviewUpdate["change"][] = [];
      pending.current = changes;

      try {
        while (!signal?.aborted && pending.current === changes) {
          changes.length = 0;
          const seed = readLastUsedAgent();

          const [overview, list] = await Promise.all([
            client.api.getOverview({}, { signal }),
            client.api.listThreads({ sidebarOnly: true }, { signal }),
          ]);

          if (signal?.aborted || pending.current !== changes) return;

          // Bound replay memory if the gateway is busy while both reads are in flight.
          if (changes.length > MAX_READ_CHANGES) continue;
          setProjects((rows) => retainProjects(rows, overview.projects, overview.computers));
          setWorkers((rows) => retainLinkedRows(rows, overview.workers, overview.computers));
          setComputers(overview.computers);
          setThreads((rows) => retainLinkedRows(rows, list.threads, overview.computers));

          for (const change of changes) applyRowChange(change);
          seed(overview.lastUsedAgent, changes);
          setLoaded(true);

          return;
        }
      } finally {
        if (pending.current === changes) pending.current = undefined;
      }
    },
    [client, readLastUsedAgent, applyRowChange, setThreads, setComputers, setProjects, setWorkers],
  );

  function applySnapshot(snapshot: ui.MobileOverviewSnapshot) {
    pending.current = undefined;
    void archivedCache?.reconcileMany(snapshot.threads)?.catch(() => {});
    const next = snapshot.overview;
    const peers = next?.computers ?? [];
    setProjects((rows) => retainProjects(rows, next?.projects ?? [], peers));
    setWorkers((rows) => retainLinkedRows(rows, next?.workers ?? [], peers));
    setThreads((rows) => retainLinkedRows(rows, snapshot.threads, peers));
    setComputers(peers);
    setLoaded(true);
    receiveLastUsedAgent(snapshot.overview?.lastUsedAgent);
  }

  const scheduleLinkedReload = useLinkedReload(reload);
  const bootstrap = useInitialOverview(Boolean(client) && !loaded, reload, applySnapshot);
  useEffect(() => {
    const requests = pending;

    return () => {
      requests.current = undefined;
    };
  }, [reload]);

  useOverviewEvents((update: ui.OverviewUpdate) => {
    const change = update.change;

    // The archive tracks which linked reads have completed. Repeated reads still
    // invalidate their own queries on the bus without refreshing every screen.
    if (change.case === "linkedReadCompleted")
      setLinkedReads((seen) => (seen.has(change.value) ? seen : new Set(seen).add(change.value)));

    if (change.case === "linkedReadCompleted" && ["GetOverview", "ListThreads"].includes(change.value))
      scheduleLinkedReload();

    if (change.case === "mobileSnapshot") {
      bootstrap.take();
      applySnapshot(change.value);
    }

    if (!changesOverview(change) || change.case === "linkedReadCompleted") return;

    if (change.case === "computerRemoved") void archivedCache?.forgetComputer(change.value).catch(() => {});

    if (change.case === "thread") void archivedCache?.reconcile(change.value)?.catch(() => {});

    if (change.case === "computerSnapshot") void archivedCache?.reconcileMany(change.value.threads)?.catch(() => {});

    const changes = pending.current;

    if (changes && changes.length <= MAX_READ_CHANGES) changes.push(change);
    applyRowChange(change);
  });

  return { threadStore, lastUsedAgent, projects, workers, computers, loaded, linkedReads, reload };
}

function useOverviewState() {
  const { client, archivedCache } = useSession();
  const { threadStore, lastUsedAgent, projects, workers, computers, loaded, linkedReads, reload } = useOverviewData();
  const [warmQuery, setWarmQuery] = useState("");
  const stream = useOverviewStream();
  const warming = useThreadWarmerInstance();

  const updateThread = threadStore.upsert;

  const choices = useMemo(() => projectChoices(projects.filter((project) => !project.archivedAt)), [projects]);
  const availableWorkers = useMemo(() => workersWithAvailability(workers, computers), [workers, computers]);
  const settleThread = useSettleThread(threadStore, stream.connection === "live", archivedCache, updateThread);

  const updateThreadSnooze = useCallback(
    (before: ui.Thread, saved: ui.Thread) => applyThreadSnooze(threadStore, before, saved),
    [threadStore],
  );

  const seed = client ? lastUsedAgent : undefined;

  const overview = useMemo(
    () => ({
      lastUsedAgent: seed,
      projects,
      projectChoices: choices,
      workers: availableWorkers,
      computers,
      loaded,
      linkedCount: linkedReads.size,
      stream,
      warming,
      setWarmQuery,
      reload,
      updateThread,
      updateThreadSnooze,
      settleThread,
    }),
    [
      seed,
      projects,
      choices,
      availableWorkers,
      computers,
      loaded,
      linkedReads.size,
      stream,
      warming,
      reload,
      updateThread,
      updateThreadSnooze,
      settleThread,
    ],
  );

  return {
    overview,
    threads: client ? threadStore : unpairedThreads,
    warmQuery,
    projects,
    live: stream.connection === "live",
  };
}

/** Warm model names and efforts before a composer mounts in one batched request. */
function useWarmModels(workers: ui.Worker[], computers: ui.LinkedComputer[]) {
  const { client, modelCatalog } = useSession();

  const onlineIds = useMemo(
    () =>
      workersWithAvailability(workers, computers)
        .filter((worker) => worker.online)
        .map((worker) => worker.id)
        .sort()
        .join(","),
    [workers, computers],
  );

  useEffect(() => {
    if (!client || !onlineIds) return;
    void modelCatalog.loadAll(onlineIds.split(",")).catch(() => {});
  }, [client, modelCatalog, onlineIds]);
}

const Context = createContext<ReturnType<typeof useOverviewState>["overview"] | null>(null);

export function OverviewProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();

  return <OverviewSession key={session?.deviceId}>{children}</OverviewSession>;
}

function OverviewSession({ children }: { children: ReactNode }) {
  const { overview, threads, warmQuery, projects, live } = useOverviewState();

  return (
    <Context.Provider value={overview}>
      <OverviewThreadsContext.Provider value={threads}>
        <ThreadWarmingController warming={overview.warming} projects={projects} live={live} query={warmQuery} />
        {children}
      </OverviewThreadsContext.Provider>
    </Context.Provider>
  );
}

export function useOverview() {
  const value = useContext(Context);

  if (!value) throw new Error("Missing OverviewProvider");

  return value;
}
