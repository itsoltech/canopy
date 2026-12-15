import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSession } from "../../state/session";
import { useRouteStatus } from "../../state/route-status";
import { useOverviewStream } from "../../state/overview-bus";
import type { ServerMigrationNotice } from "../../storage/session";
import { ListSkeleton } from "../../ui/Skeleton";
import { ServerMigrationScreen } from "./ServerMigrationScreen";

/** Outside the router, including push/deep-link destinations and all native sheets. Keyed by the pairing above. */
export function ServerMigrationGate({ children }: { children: ReactNode }) {
  const { active, online, client, queries, session, epoch, pairingSignal, rememberServerMigration, reconnect } =
    useSession();

  const { connection } = useOverviewStream();
  const [notice, setNotice] = useState(session?.pendingServerMigration);
  const route = useRouteStatus();
  const reachable = Boolean(route.active);
  const [checked, setChecked] = useState(false);
  const [cached, setCached] = useState(!online);
  const [failure, setFailure] = useState<"read" | "accept">();
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const accepting = useRef(false);
  const owner = session?.deviceId;
  const pending = Boolean(notice);
  const needsCheck = !checked || pending || Boolean(failure);

  const remember = useCallback(
    (next: ServerMigrationNotice | undefined) => {
      setNotice(next);

      if (owner) void rememberServerMigration(owner, next).catch(() => {});
    },
    [owner, rememberServerMigration],
  );

  const received = useEffectEvent((next: ServerMigrationNotice | undefined) => {
    if (notice && !next) reconnect();
    remember(next);
    setChecked(true);
    setFailure((current) => (next && current === "accept" ? current : undefined));
  });

  useEffect(() => {
    if (!active || !online || !client || saving || !needsCheck) return;
    let cancelled = false;
    const version = ++request.current;
    const current = () => !cancelled && !pairingSignal.aborted && version === request.current;
    const freshCheck = attempt > 0 || pending;

    if (freshCheck) queries.invalidate("GetClientCapabilities");
    void queries
      .read(
        "GetClientCapabilities",
        (signal) => client.api.getClientCapabilities({}, { signal, timeoutMs: 12_000 }),
        freshCheck ? 0 : 30_000,
      )
      .then((caps) => {
        if (current()) received(caps.gatewayRole === "server" ? caps.serverSqliteMigration : undefined);
      })
      .catch((cause) => {
        if (!current()) return;
        const code = ConnectError.from(cause).code;

        if (code === Code.Unimplemented) received(undefined);
        else {
          setFailure((old) => (old === "accept" ? old : "read"));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, online, client, queries, epoch, attempt, saving, needsCheck, pending, pairingSignal]);

  // Retry immediately if the route or overview stream recovers after a failed check.
  useEffect(() => {
    if (failure === "read" && active && online && !saving && (reachable || connection === "live"))
      setAttempt((n) => n + 1);
  }, [failure, active, online, saving, reachable, connection]);

  // The gateway can reject WatchOverview until another client accepts. Recheck even without stream events.
  useEffect(() => {
    if (!active || !online || saving || (!pending && !failure)) return;
    const timer = setTimeout(() => setAttempt((n) => n + 1), 15_000);

    return () => clearTimeout(timer);
  }, [active, online, saving, pending, failure, attempt]);

  async function accept() {
    if (!client || !notice || accepting.current || pairingSignal.aborted) return;
    accepting.current = true;
    ++request.current;
    setSaving(true);
    setFailure(undefined);

    try {
      await client.api.acknowledgeServerSqliteMigration(
        { installationId: notice.installationId },
        { signal: pairingSignal, timeoutMs: 12_000 },
      );

      if (pairingSignal.aborted) return;
      remember(undefined);
      setChecked(true);
      reconnect();
    } catch {
      if (!pairingSignal.aborted) setFailure("accept");
    } finally {
      accepting.current = false;

      if (!pairingSignal.aborted) setSaving(false);
    }
  }

  // A new route race clears retryAt. Never tear down the offline workspace while rechecking.
  if (!cached && (!online || route.retryAt !== undefined || connection === "unavailable")) setCached(true);

  if (!client || (!notice && (checked || cached || failure))) return children;

  if (!notice) return <ListSkeleton />;

  return (
    <ServerMigrationScreen
      notice={notice}
      busy={saving}
      ackFailed={failure === "accept"}
      onPress={() => void accept()}
    />
  );
}
