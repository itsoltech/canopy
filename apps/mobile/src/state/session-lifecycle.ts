import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import { AppState } from "react-native";
import { addNetworkStateListener } from "expo-network";
import { Code, ConnectError } from "@connectrpc/connect";
import type { SessionPersistence } from "../storage/session";
import { gatewayOrigin } from "../api/client";
import type { routedMobileClient } from "../api/routes";
import { withdrawMobilePushLocally } from "../features/notifications/native-push";

/** One removal per pairing; expected stream failures wait for the unpair RPC's outcome. */
export type ClearPairing = (revoked: boolean, pushKeyCleared: boolean) => Promise<void>;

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

export function useSessionRemoval(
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

  return useMemo(
    () => ({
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
    }),
    [removal, client, deviceId, clearHistory],
  );
}

/** Reset pooled connections inside the event, before React restarts foreground streams. */
export function useSessionConnections(
  client: ReturnType<typeof routedMobileClient> | null,
  setActive: (active: boolean) => void,
  persistence: SessionPersistence,
  deviceId: string | undefined,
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
      if (next === "background") {
        suspended = true;
        setActive(false);

        return;
      }

      if (next === "active") {
        if (suspended) {
          suspended = false;
          client?.reset();
        }

        setActive(true);
      }
      // Transient iOS "inactive" overlays (Control Center, photo picker, Face ID) preserve prior active state.
    });

    const network = addNetworkStateListener((event) => {
      // Reachability also catches Android VPN changes with identical Wi-Fi/cellular state,
      // while a working private/Tailscale route survives public internet probe flaps.
      const next = `${event.type}:${event.isConnected}`;
      const pathChanged = Boolean(path && path !== next);
      const reachabilityChanged = Boolean(path && reachability !== event.isInternetReachable);

      if (pathChanged || (reachabilityChanged && !client?.diagnostics.snapshot().active)) {
        client?.reset();
        advanceNetwork(pathChanged);
      }

      path = next;
      reachability = event.isInternetReachable;
    });

    return () => {
      app.remove();
      network.remove();
    };
  }, [client, setActive]);

  const reconnect = useCallback(() => {
    client?.reset();
    advanceNetwork(true);
  }, [client]);

  const changeAddress = useCallback(
    async (address: string | undefined, pairing: AbortSignal) => {
      if (!client || !deviceId || pairing.aborted) return;
      const origin = address === undefined ? undefined : gatewayOrigin(address);
      await persistence.rememberAddress(deviceId, origin);

      if (pairing.aborted) return;
      client.setManualAddress(origin);
      advanceNetwork(true);
    },
    [client, deviceId, persistence],
  );

  return useMemo(() => ({ ...epochs, reconnect, changeAddress }), [epochs, reconnect, changeAddress]);
}
