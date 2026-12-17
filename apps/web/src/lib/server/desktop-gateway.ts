import type { ServerSqliteMigration } from "#lib/shared/server-sqlite-migration.ts";
import { createClient, Code, ConnectError, type Transport } from "@connectrpc/connect";
import { bffTarget } from "@canopy/domain/bff-target";
import { ui } from "@canopy/contracts";
import { fromJsonString } from "@bufbuild/protobuf";
import { Match } from "effect";
import { observeReads, routedPinnedTransport } from "@canopy/transport";
import { DESKTOP_CLIENT_PROTOCOL, MIN_DESKTOP_CLIENT_PROTOCOL } from "@canopy/domain/release/protocol";
import { gatewayFailure } from "./gateway-errors.ts";
import { isolatedGatewayTransport } from "./gateway-transport.ts";

/** How long a successful negotiation is reused without a failing call (ms). */
const READY_MS = 60_000;
const COOLDOWN_MS = 1000;
const PROBE_MS = 2500;
const RETRY_MS = 1000;
const coreMethods = ["GetOverview", "ListThreads", "GetThread", "GetSettings", "WatchOverview", "WatchThread"];

// A gateway that predates project catalogues ignores projectId on these existing methods.
const projectRoleMethods = new Set(["GetProjectAgentRoles", "SaveProjectAgentRole", "ImportProjectAgentRole"]);
const RENEGOTIATE = new Set([Code.Unavailable, Code.Unimplemented, Code.Unauthenticated, Code.Canceled]);

export interface GatewayCompatibility {
  state: "ready" | "gateway-update" | "app-update" | "unavailable" | "pairing";
  message: string;
  methods: string[];
  gatewayVersion: string;
  linkedComputers: boolean;
  offerOnboarding: boolean;
  archiveWorkerFilter?: boolean;
  botMascotReferenceImage?: boolean;
  independentBotGroups?: boolean;
  moduleListContractVersion?: number;
  pushRelaySettings?: boolean;
  gatewayRole: string;
  serverSqliteMigration?: ServerSqliteMigration;
  legacyCapabilities?: boolean;
  /** This server BFF's version against the gateway's (gateway.ts); absent for the desktop. */
  webLag?: "older" | "newer" | "";
}

function protocolState(info: ui.ClientCapabilities): GatewayCompatibility["state"] {
  return info.minProtocol > DESKTOP_CLIENT_PROTOCOL
    ? "app-update"
    : info.maxProtocol < MIN_DESKTOP_CLIENT_PROTOCOL ||
        info.minProtocol === 0 ||
        info.maxProtocol < info.minProtocol ||
        coreMethods.some((method) => !info.methods.includes(method))
      ? "gateway-update"
      : "ready";
}

interface Negotiation {
  info: GatewayCompatibility;
  failureCode?: Code;
}

function describeGateway(info: ui.ClientCapabilities): GatewayCompatibility {
  const name = info.gatewayName || "your gateway";
  const state = protocolState(info);

  return {
    state,
    gatewayVersion: info.gatewayVersion,
    methods: info.methods,
    linkedComputers: info.linkedComputers,
    offerOnboarding: info.offerOnboarding,
    archiveWorkerFilter: info.archiveWorkerFilter,
    botMascotReferenceImage: info.botMascotReferenceImage,
    independentBotGroups: info.independentBotGroups,
    moduleListContractVersion: info.moduleListContractVersion,
    pushRelaySettings: state === "ready" && info.pushRelaySettings,
    gatewayRole: info.gatewayRole,
    ...(info.serverSqliteMigration && { serverSqliteMigration: info.serverSqliteMigration }),
    message: Match.value(state).pipe(
      Match.when("app-update", () => "Update this app to connect to this gateway"),
      Match.when("gateway-update", () => `Update Canopy on ${name} to use this app`),
      Match.orElse(() => ""),
    ),
  };
}

function failedNegotiation(cause: unknown): Negotiation {
  const code = cause instanceof ConnectError ? cause.code : undefined;

  return {
    failureCode: code ?? Code.Internal,
    info: {
      state: code === Code.Unimplemented ? "gateway-update" : code === Code.Unauthenticated ? "pairing" : "unavailable",
      message:
        code === Code.Unimplemented
          ? "Update Canopy on your gateway to use this app"
          : code === Code.Unauthenticated
            ? "Desktop access was revoked. Pair this app again in gateway Settings → Devices"
            : gatewayFailure(cause).message,
      methods: [],
      gatewayVersion: "",
      linkedComputers: false,
      offerOnboarding: false,
      gatewayRole: "",
    },
  };
}

/** A suspended process can receive a response long after its gRPC timer should have fired. */
async function probe(read: (timeoutMs: number) => Promise<ui.ClientCapabilities>, now: () => number) {
  async function attempt(timeoutMs: number) {
    const started = now();
    const info = await read(timeoutMs);

    if (now() - started > timeoutMs) throw new ConnectError("Gateway negotiation expired", Code.DeadlineExceeded);

    return info;
  }

  try {
    return await attempt(PROBE_MS);
  } catch (cause) {
    // Only the shared, read-only handshake is retried. Unavailable includes TLS pin failures.
    if (!(cause instanceof ConnectError) || (cause.code !== Code.DeadlineExceeded && cause.code !== Code.Canceled))
      throw cause;

    return attempt(RETRY_MS);
  }
}

/** A caller may leave the shared handshake without cancelling it for other RPCs. */
async function waitForProbe<T>(pending: Promise<T>, signal: AbortSignal | undefined, timeoutMs: number | undefined) {
  if (!signal && timeoutMs === undefined) return pending;

  const interrupted = Promise.withResolvers<never>();
  const cancel = () => interrupted.reject(ConnectError.from(signal?.reason, Code.Canceled));
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => interrupted.reject(timedOut()), timeoutMs);

  try {
    return await Promise.race([pending, interrupted.promise]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

function timedOut() {
  return new ConnectError("The gateway request timed out", Code.DeadlineExceeded);
}

/** Server-only bearer, supplied by Electron's controller. No service token from the remote server. */
export function desktopGateway(routesJson: string, token: string, now = Date.now) {
  const routes = fromJsonString(ui.MobileRoutesSchema, routesJson, { ignoreUnknownFields: true });
  const pools: ReturnType<typeof routedPinnedTransport>[] = [];

  const transport = isolatedGatewayTransport((interceptors) => {
    const pool = routedPinnedTransport(routes, token, interceptors);
    pools.push(pool);

    return pool.transport;
  });

  const raw = createClient(ui.GatewayService, transport);
  const generation = bffTarget()?.generation;

  function checkTarget(signal?: AbortSignal) {
    if (signal?.aborted) throw ConnectError.from(signal.reason, Code.Canceled);

    if (generation !== bffTarget()?.generation) throw new ConnectError("The desktop gateway changed", Code.Aborted);
  }

  async function refresh(): Promise<Negotiation> {
    try {
      const info = await probe((timeoutMs) => {
        checkTarget();

        return raw.getClientCapabilities({}, { timeoutMs });
      }, now);

      checkTarget();

      if (info.routes) for (const pool of pools) pool.update(info.routes);

      return { info: describeGateway(info) };
    } catch (cause) {
      return failedNegotiation(cause);
    }
  }

  let snapshot: Negotiation | undefined;
  let expires = 0;
  let pending: Promise<Negotiation> | undefined;

  function cached() {
    return now() < expires ? snapshot : undefined;
  }

  function negotiate() {
    return (pending ??= refresh().then((result) => {
      snapshot = result;
      expires = now() + (result.info.state === "ready" ? READY_MS : COOLDOWN_MS);
      pending = undefined;

      return result;
    }));
  }

  async function compatibility(fresh = false) {
    // A capabilities GET after an acknowledgement must start after any older handshake completes.
    if (fresh && pending) await pending;

    const previous = cached();

    if (previous && (!fresh || previous.info.state === "unavailable")) return previous.info;

    return (await negotiate()).info;
  }

  async function requireMethod(name: string, signal: AbortSignal | undefined, timeoutMs: number | undefined) {
    checkTarget(signal);

    // Connect uses zero for subscriptions without a deadline.
    const budget = timeoutMs !== undefined && timeoutMs > 0 ? timeoutMs : undefined;
    const started = now();

    const { info, failureCode } = cached() ?? (await waitForProbe(negotiate(), signal, budget));

    const remaining = budget === undefined ? undefined : budget - Math.max(0, now() - started);

    if (remaining !== undefined && remaining <= 0) throw timedOut();

    if (info.state !== "ready") throw new ConnectError(info.message, failureCode ?? Code.FailedPrecondition);

    if (
      !info.methods.includes(name) ||
      (projectRoleMethods.has(name) && !info.methods.includes("DeleteProjectAgentRole"))
    )
      throw new ConnectError("Update Canopy on your gateway to use this feature", Code.Unimplemented);

    return remaining ?? timeoutMs;
  }

  function invalidate(cause: unknown, signal: AbortSignal | undefined) {
    if (
      snapshot?.info.state === "ready" &&
      cause instanceof ConnectError &&
      RENEGOTIATE.has(cause.code) &&
      !(cause.code === Code.Canceled && signal?.aborted)
    )
      expires = 0;
  }

  const unary: Transport["unary"] = async (...args) => {
    args[2] = await requireMethod(args[0].name, args[1], args[2]);
    checkTarget(args[1]);

    try {
      return await transport.unary(...args);
    } catch (cause) {
      invalidate(cause, args[1]);

      if (cause instanceof ConnectError && cause.code === Code.Unimplemented)
        throw new ConnectError("Update Canopy on your gateway to use this feature", Code.Unimplemented);

      throw cause;
    }
  };

  const stream: Transport["stream"] = async (...args) => {
    args[2] = await requireMethod(args[0].name, args[1], args[2]);
    checkTarget(args[1]);

    try {
      const response = await transport.stream(...args);

      return { ...response, message: observeReads(response.message, (cause) => invalidate(cause, args[1])) };
    } catch (cause) {
      invalidate(cause, args[1]);
      throw cause;
    }
  };

  return { transport: { unary, stream }, compatibility, preferencesIdentity: routes.fingerprint };
}
