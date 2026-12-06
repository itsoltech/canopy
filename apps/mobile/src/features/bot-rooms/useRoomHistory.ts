import { useCallback, useEffect, useRef, useState } from "react";
import { Code } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";
import { RoomHistoryStore, type RoomHistorySnapshot } from "./room-history";

const FULL_READ_MS = 5_000;
const ACTIVITY_MS = 1_250;
const READ_TIMEOUT_MS = 20_000;
const empty: RoomHistorySnapshot = { error: "", loading: false };

/** Follow an open room while the app, screen and network are available. A new pairing or room starts over. */
export function useRoomHistory(roomId: string) {
  const { client, active, online, epoch, expired } = useSession();
  const visible = useVisibility();

  const caps = useSharedQuery(
    "GetClientCapabilities",
    (signal) => client!.api.getClientCapabilities({}, { signal }),
    !!client,
    30_000,
  );

  const activitySupported = !!caps.data?.methods.includes("GetBotRoomActivity");
  const [snapshot, setSnapshot] = useState<{ store: RoomHistoryStore; state: RoomHistorySnapshot }>();
  const expiredRef = useRef(expired);

  useEffect(() => {
    expiredRef.current = expired;
  }, [expired]);

  // Created in an effect so a remount or a new pairing never reuses a disposed store.
  const [store, setStore] = useState<RoomHistoryStore>();

  useEffect(() => {
    if (!client) {
      setStore(undefined);

      return;
    }

    const bots = client.domains.bots;

    const created: RoomHistoryStore = new RoomHistoryStore(
      {
        read: (beforeSequence, signal) =>
          bots.getBotRoom({ roomId, beforeSequence }, { signal, timeoutMs: READ_TIMEOUT_MS }),
        activity: (signal) => bots.getBotRoomActivity({ roomId }, { signal, timeoutMs: READ_TIMEOUT_MS }),
      },
      (state) => setSnapshot({ store: created, state }),
      (cause) => {
        if (cause.code === Code.Unauthenticated) void expiredRef.current(client);
      },
    );

    setStore(created);

    return () => created.dispose();
  }, [client, roomId]);

  const follow = !!store && active && online && visible;

  useEffect(() => {
    if (!store || !follow) return;
    let nextFullRead = 0;
    let readingActivity = false;

    const refresh = () => {
      if (store.state.loading) return;
      nextFullRead = Date.now() + FULL_READ_MS;
      void store.refresh();
    };

    const poll = async () => {
      if (store.state.loading) return;

      if (Date.now() >= nextFullRead) return refresh();

      if (
        readingActivity ||
        !activitySupported ||
        !store.state.view?.assignments.some((job) => job.status === "running" || job.status === "queued")
      )
        return;
      readingActivity = true;

      try {
        await store.refreshActivity();
      } finally {
        readingActivity = false;
      }
    };

    // Foreground, focus, network path and pairing route changes all read the room again at once.
    refresh();
    const timer = setInterval(() => void poll(), ACTIVITY_MS);

    return () => clearInterval(timer);
  }, [store, follow, activitySupported, epoch]);

  const state = snapshot && snapshot.store === store ? snapshot.state : empty;
  const refresh = useCallback(async () => store?.refresh(), [store]);
  const earlier = useCallback(async () => store?.earlier(), [store]);
  const reveal = useCallback(async (entryId: string) => (store ? store.reveal(entryId) : false), [store]);
  const apply = useCallback((view: ui.BotRoomView) => store?.apply(view), [store]);

  return { view: state.view, error: state.error, loading: state.loading, refresh, earlier, reveal, apply };
}
