import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { addNetworkStateListener, useNetworkState } from "expo-network";
import { Code, ConnectError } from "@connectrpc/connect";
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
import { BotDirectory } from "./bot-directory";
import { ModelCatalogCache } from "../features/models/catalog-cache";
import { pairedQueries } from "../features/bot-rooms/read-room-list";
import { QueryCache } from "@canopy/domain/shared-query";
import { startMobileDiagnostics } from "../features/settings/client-diagnostics";
import { clearDiagnosticLogs } from "../features/settings/diagnostics-log-file";
import { useWorkspaceStore, forgetWorkspace } from "../features/workspace/store";
import { prepareMobileDrafts } from "../features/drafts/storage";
import { clearVisualCaches } from "../features/visuals/visual-source";
import type { MobileDrafts } from "../features/drafts/store";
import { useThreadCreations } from "../features/new-thread/useThreadCreations";
import { withdrawMobilePushLocally } from "../features/notifications/native-push";

const SHARED_READ_FAILED = "Could not load settings. Check the connection and retry.";

/** Without a pairing nothing reads. */
const unpaired = new QueryCache();

unpaired.dispose();

function useSessionState() {
  const [{ session, drafts }, setPairing] = useState<{ session: DeviceSession | null; drafts: MobileDrafts | null }>({
    session: null,
    drafts: null,
  });

  const [ready, setReady] = useState(false);
  const [threadCache, setThreadCache] = useState<PersistentThreadCache | null>(null);
  const [archivedCache, setArchivedCache] = useState<PersistentArchivedCache | null>(null);
  const [botCache, setBotCache] = useState<PersistentBotCache | null>(null);
  const [imageCache, setImageCache] = useState<ImmutableImageCache | null>(null);
  const botDirectory = useMemo(() => new BotDirectory(botCache), [botCache]);
  const [error, setError] = useState("");
  const [persistence] = useState(() => new SessionPersistence());
  const [active, setActive] = useState(AppState.currentState !== "background");
  const network = useNetworkState();

  useEffect(() => {
    void persistence
      .load()
      .then(async (value) => {
        const loadedDrafts = await prepareMobileDrafts(value);
        setThreadCache(await prepareThreadCache(value));
        setArchivedCache(await prepareArchivedCache(value));
        setBotCache(await prepareBotCache(value));
        setImageCache(await prepareImageCache(value));
        setPairing({ session: value, drafts: loadedDrafts });
      })
      .catch((cause) =>
        setError(cause instanceof Error ? cause.message : "Could not read secure storage. Pair this phone again."),
      )
      .finally(() => setReady(true));
  }, [persistence]);

  const client = usePairedClient(session, persistence, setError);
  const networkChanges = useSessionConnections(client, setActive);
  const { epoch } = networkChanges;
  const threadCreations = useThreadCreations(client?.api, drafts, active, epoch);
  const workspace = useWorkspaceStore(client, session);
  useEffect(() => (client ? startMobileDiagnostics(client.api) : undefined), [client]);
  useDraftWatch(client, drafts, active, epoch);

  const modelCatalog = useMemo(() => new ModelCatalogCache(client?.api), [client]);
  const threadPlacement = useRememberedThreadProject(session, persistence);

  async function clearHistory(revoked: boolean, pushKeyCleared: boolean) {
    threadCreations?.dispose();
    workspace.clear();
    await clearVisualCaches();
    forgetWorkspace(session);
    await drafts?.close();
    await prepareMobileDrafts(null);
    setPairing({ session: null, drafts: null });
    clearDiagnosticLogs();

    const cleared = await clearPairedHistory([threadCache, botCache, archivedCache, imageCache], () =>
      persistence.forget(),
    );

    setThreadCache(null);
    setArchivedCache(null);
    setBotCache(null);
    setImageCache(null);
    setError(historyMessage(cleared && pushKeyCleared, revoked));
  }

  const removal = useSessionRemoval(client, session?.deviceId, clearHistory);
  const { queries, searches } = useSessionQueries(client, removal.expired);

  return {
    rememberModules: useCallback((id: string, order: string) => persistence.rememberModules(id, order), [persistence]),
    rememberMobilePush: persistence.rememberMobilePush,
    rememberServerMigration: persistence.rememberServerMigration,
    threadCreations,
    ...threadPlacement,
    drafts,
    session,
    client,
    modelCatalog,
    queries,
    searches,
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
    // A private tailnet gateway may be reachable even when public internet probes fail.
    online: network.isConnected !== false,
    internetReachable: network.isInternetReachable === true,
    async pair(value: DeviceSession) {
      threadCreations?.dispose();
      await clearVisualCaches();
      await drafts?.close();
      const nextDrafts = await prepareMobileDrafts(value);
      await threadCache?.close();
      await archivedCache?.close();
      await botCache?.close();
      await imageCache?.close();
      const cache = await prepareThreadCache(value);
      const archive = await prepareArchivedCache(value);
      const botHistory = await prepareBotCache(value);
      const images = await prepareImageCache(value);
      await persistence.save(value);
      setThreadCache(cache);
      setArchivedCache(archive);
      setBotCache(botHistory);
      setImageCache(images);
      setPairing({ session: value, drafts: nextDrafts });
      setError("");
    },
    ...removal,
  };
}

function useRememberedThreadProject(session: DeviceSession | null, persistence: SessionPersistence) {
  const [choice, setChoice] = useState<{ deviceId: string; projectId: string }>();
  const deviceId = session?.deviceId;

  return {
    lastThreadProjectId: choice?.deviceId === deviceId ? choice?.projectId : session?.lastThreadProjectId,
    rememberThreadProject(projectId: string) {
      if (!deviceId) return;
      setChoice({ deviceId, projectId });
      void persistence.rememberThreadProject(deviceId, projectId).catch(() => {});
    },
  };
}

/** One removal per pairing; expected stream failures wait for the unpair RPC's outcome. */
type ClearPairing = (revoked: boolean, pushKeyCleared: boolean) => Promise<void>;

class SessionRemoval {
  readonly lifetime = new AbortController();
  #unpairing = false;
  #unauthenticated = false;
  #clearing: Promise<void> | undefined;

  constructor(readonly client: ReturnType<typeof routedMobileClient> | null) {}

  forget(clearHistory: ClearPairing) {
    return this.#clear(clearHistory);
  }

  async unpair(revoke: () => Promise<void>, clearHistory: ClearPairing) {
    if (this.#unpairing || this.#clearing) return;
    // Set intent synchronously, before revocation can end any of this pairing's streams.
    this.#unpairing = true;

    try {
      await revoke();
    } catch (error) {
      this.#unpairing = false;

      // Failed unpairing does not suppress evidence of an actual revoked token.
      if (this.#unauthenticated || ConnectError.from(error).code === Code.Unauthenticated)
        await this.#clear(clearHistory, true);

      throw error;
    }

    await this.#clear(clearHistory);
  }

  expired(clearHistory: ClearPairing) {
    if (this.#clearing) return this.#clearing;

    if (this.#unpairing) {
      this.#unauthenticated = true;

      return Promise.resolve();
    }

    return this.#clear(clearHistory, true);
  }

  #clear(clearHistory: ClearPairing, revoked = false) {
    this.lifetime.abort();

    return (this.#clearing ??= withdrawMobilePushLocally().then((cleared) => clearHistory(revoked, cleared)));
  }
}

function useSessionRemoval(
  client: ReturnType<typeof routedMobileClient> | null,
  deviceId: string | undefined,
  clearHistory: ClearPairing,
) {
  const removal = useMemo(() => new SessionRemoval(client), [client]);
  const current = useRef<SessionRemoval | null>(removal);

  // A read begun before switching gateways may finish after the old screen has unmounted.
  useLayoutEffect(() => {
    current.current = removal;

    return () => {
      current.current = null;
    };
  }, [removal]);

  return {
    pairingSignal: removal.lifetime.signal,
    forget: () => removal.forget(clearHistory),
    unpair: () =>
      client && deviceId
        ? removal.unpair(async () => {
            await client.api.revokeMobileDevice({ id: deviceId });
          }, clearHistory)
        : Promise.resolve(),
    expired(source: ReturnType<typeof routedMobileClient> | null = client) {
      if (!client || current.current !== removal || source !== removal.client) return Promise.resolve();

      return removal.expired(clearHistory);
    },
  };
}

function useSessionQueries(
  client: ReturnType<typeof routedMobileClient> | null,
  expired: ReturnType<typeof useSessionRemoval>["expired"],
) {
  const expire = useRef(expired);
  useLayoutEffect(() => {
    expire.current = expired;
  }, [expired]);

  const queries = useMemo(
    () => (client ? pairedQueries(client, (source) => void expire.current(source), SHARED_READ_FAILED) : unpaired),
    [client],
  );

  // Recent mention searches never push shared reads out of the LRU.
  const searches = useMemo(() => (client ? new QueryCache({ idle: 64 }) : unpaired), [client]);
  useEffect(() => () => queries.dispose(), [queries]);
  useEffect(() => () => searches.dispose(), [searches]);

  return { queries, searches };
}

function useDraftWatch(
  client: ReturnType<typeof routedMobileClient> | null,
  drafts: MobileDrafts | null,
  active: boolean,
  epoch: number,
) {
  useEffect(() => {
    if (!client || !drafts || !active) return;
    const controller = new AbortController();
    void drafts.watch(client.api, controller.signal);

    return () => controller.abort();
  }, [client, drafts, active, epoch]);
}

function historyMessage(cleared: boolean, revoked: boolean) {
  if (!cleared)
    return revoked
      ? "This device was revoked. Could not clear local storage. Clear Canopy’s app data before pairing again."
      : "Could not clear local storage. Clear Canopy’s app data before pairing again.";

  return revoked ? "This device was revoked. Create a new code in Settings → Devices on a paired device." : "";
}

/** Reset pooled connections inside the event, before React restarts foreground streams. */
function useSessionConnections(
  client: ReturnType<typeof routedMobileClient> | null,
  setActive: (active: boolean) => void,
) {
  // A working private Preview route survives changes to the public internet probe.
  const [epochs, advanceNetwork] = useReducer(
    (previous: { epoch: number; pathEpoch: number }, pathChanged: boolean) => ({
      epoch: previous.epoch + 1,
      pathEpoch: previous.pathEpoch + Number(pathChanged),
    }),
    { epoch: 0, pathEpoch: 0 },
  );

  useEffect(() => {
    let suspended = AppState.currentState === "background";
    let path = "";
    let reachability: boolean | undefined;

    const app = AppState.addEventListener("change", (next) => {
      if (next === "background") suspended = true;

      if (next === "active" && suspended) {
        suspended = false;
        client?.reset();
      }

      setActive(next === "active");
    });

    const network = addNetworkStateListener((event) => {
      // Reachability also catches Android VPN changes with identical Wi-Fi/cellular state.
      const next = `${event.type}:${event.isConnected}`;

      if (path && (path !== next || reachability !== event.isInternetReachable)) {
        client?.reset();
        advanceNetwork(path !== next);
      }

      path = next;
      reachability = event.isInternetReachable;
    });

    return () => {
      app.remove();
      network.remove();
    };
  }, [client, setActive]);

  return {
    ...epochs,
    reconnect() {
      client?.reset();
      advanceNetwork(true);
    },
  };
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
