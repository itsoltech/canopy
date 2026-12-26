import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { useNetworkState } from "expo-network";
import { routedMobileClient } from "../api/routes";
import { pinnedTransport } from "../api/pinned";
import { SessionPersistence, type DeviceSession } from "../storage/session";
import { prepareThreadCache } from "../storage/thread-cache-native";
import { prepareArchivedCache } from "../storage/archived-cache-native";
import type { PersistentArchivedCache } from "../storage/archived-cache";
import { type PersistentThreadCache } from "../storage/thread-cache";
import { prepareBotCache } from "../storage/bot-cache-native";
import { clearPairedHistory, type PersistentBotCache } from "../storage/bot-cache";
import { prepareImageCache } from "../storage/image-cache-native";
import type { ImmutableImageCache } from "../storage/image-cache";
import { MobilePlan } from "../features/today/store";
import { forgetAnswerStorage } from "../features/threads/answer-storage";
import { BotDirectory } from "./bot-directory";
import { ModelCatalogCache } from "../features/models/catalog-cache";
import { pairedQueries } from "../features/bot-rooms/read-room-list";
import { QueryCache } from "@canopy/domain/shared-query";
import { startMobileDiagnostics } from "../features/settings/client-diagnostics";
import { clearDiagnosticLogs } from "../features/settings/diagnostics-log-file";
import { useWorkspaceStore, forgetWorkspace, prepareWorkspaceMetadata } from "../features/workspace/store";
import { prepareMobileDrafts } from "../features/drafts/storage";
import { clearVisualCaches } from "../features/visuals/visual-source";
import type { MobileDrafts } from "../features/drafts/store";
import { useThreadCreations } from "../features/new-thread/useThreadCreations";
import { useSessionConnections, useSessionRemoval } from "./session-lifecycle";

const SHARED_READ_FAILED = "Could not load settings. Check the connection and retry.";

/** Without a pairing nothing reads. */
const unpaired = new QueryCache();

unpaired.dispose();

function useSessionCaches(persistence: SessionPersistence) {
  const [{ session, drafts }, setPairing] = useState<{ session: DeviceSession | null; drafts: MobileDrafts | null }>({
    session: null,
    drafts: null,
  });

  const scope = session ? `${session.deviceId}-${session.fingerprint}` : "";
  const today = useMemo(() => (scope ? new MobilePlan(scope) : null), [scope]);
  useEffect(() => today?.load(), [today]);

  const [ready, setReady] = useState(false);
  const [threadCache, setThreadCache] = useState<PersistentThreadCache | null>(null);
  const [archivedCache, setArchivedCache] = useState<PersistentArchivedCache | null>(null);
  const [botCache, setBotCache] = useState<PersistentBotCache | null>(null);
  const [imageCache, setImageCache] = useState<ImmutableImageCache | null>(null);
  const [workspaceMetadata, setWorkspaceMetadata] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void persistence
      .load()
      .then(async (value) => {
        const [loadedDrafts, threads, archived, bots, images, workspace] = await Promise.all([
          prepareMobileDrafts(value),
          prepareThreadCache(value),
          prepareArchivedCache(value),
          prepareBotCache(value),
          prepareImageCache(value),
          prepareWorkspaceMetadata(value),
        ]);

        setThreadCache(threads);
        setArchivedCache(archived);
        setBotCache(bots);
        setImageCache(images);
        setWorkspaceMetadata(workspace);
        setPairing({ session: value, drafts: loadedDrafts });
      })
      .catch((cause) =>
        setError(cause instanceof Error ? cause.message : "Could not read secure storage. Pair this phone again."),
      )
      .finally(() => setReady(true));
  }, [persistence]);

  const applyPairing = useCallback(
    async (value: DeviceSession, disposeCreations: () => void) => {
      disposeCreations();
      await Promise.all([
        clearVisualCaches(),
        today?.close(),
        drafts?.close(),
        threadCache?.close(),
        archivedCache?.close(),
        botCache?.close(),
        imageCache?.close(),
      ]);

      const [nextDrafts, cache, archive, botHistory, images, workspace] = await Promise.all([
        prepareMobileDrafts(value),
        prepareThreadCache(value),
        prepareArchivedCache(value),
        prepareBotCache(value),
        prepareImageCache(value),
        prepareWorkspaceMetadata(value),
      ]);

      await persistence.save(value);
      setThreadCache(cache);
      setArchivedCache(archive);
      setBotCache(botHistory);
      setImageCache(images);
      setWorkspaceMetadata(workspace);
      setPairing({ session: value, drafts: nextDrafts });
      setError("");
    },
    [today, drafts, threadCache, archivedCache, botCache, imageCache, persistence],
  );

  const resetPairing = useCallback(
    async (revoked: boolean, pushKeyCleared: boolean, cleanup: () => void) => {
      cleanup();
      await clearVisualCaches();
      forgetWorkspace(session);
      await drafts?.close();
      await prepareMobileDrafts(null);
      setPairing({ session: null, drafts: null });
      setWorkspaceMetadata(null);
      clearDiagnosticLogs();

      const answers = session ? { close: () => forgetAnswerStorage(session.deviceId) } : null;

      const cleared = await clearPairedHistory([today, threadCache, botCache, archivedCache, imageCache, answers], () =>
        persistence.forget(),
      );

      setThreadCache(null);
      setArchivedCache(null);
      setBotCache(null);
      setImageCache(null);
      setError(historyMessage(cleared && pushKeyCleared, revoked));
    },
    [session, today, drafts, threadCache, botCache, archivedCache, imageCache, persistence],
  );

  return {
    session,
    today,
    drafts,
    ready,
    threadCache,
    archivedCache,
    botCache,
    imageCache,
    workspaceMetadata,
    error,
    setError,
    applyPairing,
    resetPairing,
  };
}

function useSessionState() {
  const [persistence] = useState(() => new SessionPersistence());

  const {
    session,
    today,
    drafts,
    ready,
    threadCache,
    archivedCache,
    botCache,
    imageCache,
    workspaceMetadata,
    error,
    setError,
    applyPairing,
    resetPairing,
  } = useSessionCaches(persistence);

  const botDirectory = useMemo(() => new BotDirectory(botCache), [botCache]);
  const [active, setActive] = useState(AppState.currentState !== "background");
  const network = useNetworkState();

  const client = usePairedClient(session, persistence, setError);
  const networkChanges = useSessionConnections(client, setActive, persistence, session?.deviceId);
  const { epoch } = networkChanges;
  // A private tailnet gateway may be reachable even when public internet probes fail.
  const online = network.isConnected !== false;
  const internetReachable = network.isInternetReachable === true;
  const threadCreations = useThreadCreations(client?.api, drafts, active, epoch);
  const workspace = useWorkspaceStore(client, session, workspaceMetadata);
  useEffect(() => (client ? startMobileDiagnostics(client.api) : undefined), [client]);
  useDraftWatch(client, drafts, active, online, epoch);

  const modelCatalog = useMemo(() => new ModelCatalogCache(client?.api), [client]);
  const threadPlacement = useRememberedThreadProject(session, persistence);

  const clearHistory = useCallback(
    (revoked: boolean, pushKeyCleared: boolean) =>
      resetPairing(revoked, pushKeyCleared, () => {
        threadCreations?.dispose();
        workspace.clear();
      }),
    [resetPairing, threadCreations, workspace],
  );

  const removal = useSessionRemoval(client, session?.deviceId, clearHistory);
  const { queries, searches, mediaQueries } = useSessionQueries(client, removal.expired);

  const rememberModules = useCallback(
    (id: string, order: string) => persistence.rememberModules(id, order),
    [persistence],
  );

  const pair = useCallback(
    (value: DeviceSession) => applyPairing(value, () => threadCreations?.dispose()),
    [applyPairing, threadCreations],
  );

  return useMemo(
    () => ({
      rememberModules,
      rememberMobilePush: persistence.rememberMobilePush,
      rememberVoiceConsent: persistence.rememberVoiceConsent,
      rememberServerMigration: persistence.rememberServerMigration,
      threadCreations,
      ...threadPlacement,
      today,
      drafts,
      session,
      client,
      modelCatalog,
      queries,
      searches,
      mediaQueries,
      workspace,
      threadCache,
      archivedCache,
      botCache,
      imageCache,
      botDirectory,
      ready,
      error,
      active,
      ...networkChanges,
      online,
      internetReachable,
      pair,
      ...removal,
    }),
    [
      rememberModules,
      persistence,
      threadCreations,
      threadPlacement,
      today,
      drafts,
      session,
      client,
      modelCatalog,
      queries,
      searches,
      mediaQueries,
      workspace,
      threadCache,
      archivedCache,
      botCache,
      imageCache,
      botDirectory,
      ready,
      error,
      active,
      networkChanges,
      online,
      internetReachable,
      pair,
      removal,
    ],
  );
}

function useRememberedThreadProject(session: DeviceSession | null, persistence: SessionPersistence) {
  const [choice, setChoice] = useState<{ deviceId: string; projectId: string }>();
  const deviceId = session?.deviceId;
  const lastThreadProjectId = choice?.deviceId === deviceId ? choice?.projectId : session?.lastThreadProjectId;

  const rememberThreadProject = useCallback(
    (projectId: string) => {
      if (!deviceId) return;
      setChoice({ deviceId, projectId });
      void persistence.rememberThreadProject(deviceId, projectId).catch(() => {});
    },
    [deviceId, persistence],
  );

  return useMemo(() => ({ lastThreadProjectId, rememberThreadProject }), [lastThreadProjectId, rememberThreadProject]);
}

// The query cache lives for the client lifetime, even when the pairing cleanup callback changes.
function useExpiryHandler(expired: ReturnType<typeof useSessionRemoval>["expired"]) {
  const expire = useRef(expired);
  useLayoutEffect(() => {
    expire.current = expired;
  }, [expired]);

  return useCallback((source: ReturnType<typeof routedMobileClient>) => void expire.current(source), []);
}

function useSessionQueries(
  client: ReturnType<typeof routedMobileClient> | null,
  expired: ReturnType<typeof useSessionRemoval>["expired"],
) {
  const onExpired = useExpiryHandler(expired);

  const queries = useMemo(
    () => (client ? pairedQueries(client, onExpired, SHARED_READ_FAILED) : unpaired),
    [client, onExpired],
  );

  // Recent mention searches and PR media never push shared settings/capabilities out of the main LRU.
  const searches = useMemo(() => (client ? new QueryCache({ idle: 64 }) : unpaired), [client]);
  const mediaQueries = useMemo(() => (client ? new QueryCache({ idle: 64 }) : unpaired), [client]);
  useEffect(() => () => queries.dispose(), [queries]);
  useEffect(() => () => searches.dispose(), [searches]);
  useEffect(() => () => mediaQueries.dispose(), [mediaQueries]);

  return { queries, searches, mediaQueries };
}

function useDraftWatch(
  client: ReturnType<typeof routedMobileClient> | null,
  drafts: MobileDrafts | null,
  active: boolean,
  online: boolean,
  epoch: number,
) {
  useEffect(() => {
    if (!client || !drafts || !active || !online) return;
    const controller = new AbortController();
    void drafts.watch(client.api, controller.signal);

    return () => controller.abort();
  }, [client, drafts, active, online, epoch]);
}

function historyMessage(cleared: boolean, revoked: boolean) {
  if (!cleared)
    return revoked
      ? "This device was revoked. Could not clear local storage. Clear Canopy’s app data before pairing again."
      : "Could not clear local storage. Clear Canopy’s app data before pairing again.";

  return revoked ? "This device was revoked. Create a new code in Settings → Devices on a paired device." : "";
}

function usePairedClient(
  session: DeviceSession | null,
  persistence: SessionPersistence,
  setError: (error: string) => void,
) {
  return useMemo(
    () =>
      session
        ? routedMobileClient({
            connection: session,
            token: session.token,
            transport: pinnedTransport,
            changed(connection) {
              void persistence
                .update(session.deviceId, connection)
                .catch(() => setError("Could not save the latest network addresses. Reconnect and try again."));
            },
          })
        : null,
    [session, persistence, setError],
  );
}

const Context = createContext<ReturnType<typeof useSessionState> | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useSessionState()}>{children}</Context.Provider>;
}

export function useSession() {
  const value = useContext(Context);

  if (!value) throw new Error("Missing SessionProvider");

  return value;
}
