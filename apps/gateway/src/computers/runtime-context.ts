import { create, type DescMethod, type Message, type MessageInitShape } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { computerLink as link, ui } from "@canopy/contracts";

import { RemoteCalls, type RemoteServe } from "./remote.ts";

import { type MoveHost } from "./moves.ts";

import { type SharedHost } from "../config-sync/host.ts";

import { ComputerStore, type PeerRow } from "./store.ts";

import { Routes, type RouteRow } from "./routes.ts";

import { LanDiscovery, type LanTransportFactory } from "./lan.ts";

import type { NetworkAccess } from "../network/network.ts";
import type { ComputersHost } from "./ports.ts";
import type { PeerReadTiming } from "./reads.ts";
import type { HeartbeatEcho } from "@canopy/domain/diagnostics";

export type Connection = {
  echo?: HeartbeatEcho;
  echoReportedAt?: number;
  send: (frame: MessageInitShape<typeof link.LinkFrameSchema>, grant?: AbortSignal) => void;
  write: (
    frame: MessageInitShape<typeof link.LinkFrameSchema>,
    signal: AbortSignal,
    grant?: AbortSignal,
  ) => Promise<void>;
  close: (reason?: ConnectError) => void;
  seen: number;
  lastSeenWriteAt?: number;
  lastSeenWritePending?: boolean;
  ready: boolean;
  /** An intentional wake/address rotation must not count as a failed liveness probe. */
  retiring?: boolean;
  /** The route this computer dialled; none when the partner dialled this computer. */
  route?: string;
  /** The addresses this computer last told the partner on this link (its hello, then announcements). */
  announced?: string;
  protocol?: number;
  capabilities?: Set<string>;
  remote?: RemoteCalls;
  relayReady?: boolean;
  configReady?: boolean;
  configAccess?: AbortController;
  configReceived?: boolean;
};

export type Options = {
  store: ComputerStore;
  /** The network access listener this computer's link service answers on, and its addresses. */
  network: NetworkAccess;
  minProtocol?: number;
  maxProtocol?: number;
  heartbeatMs?: number;
  /** Application watch timing; independent of link/HTTP2 heartbeats. */
  watchTiming?: { heartbeatMs: number; timeoutMs: number; legacyProbeMs: number };
  /** Clock for persisted presence and expiry; transport heartbeat timing stays independent. */
  presenceNow?: () => number;
  /** Clock for the circuit breaker shared by peer reads and reconnects. */
  backoffNow?: () => number;
  /** Test-only timeout, refresh and retry intervals for background peer reads. */
  readTiming?: PeerReadTiming;
  /** Serves linked computers' calls on this computer's threads (stage 2). Without it the capability is not offered. */
  serve?: RemoteServe;
  /** Configuration shared with linked computers. Without it the capability is not offered. */
  shared?: SharedHost;
  /** The owner's IANA zone for "unreachable since 19:42". */
  zone?: () => Promise<string | undefined>;
  /** Overrides the advertised capabilities (tests of older computers). */
  capabilities?: string[];
  /** Local network discovery of linked computers (stage 6). Without it discovery is unavailable. */
  discovery?: {
    transport: LanTransportFactory;
    unavailable?: string;
    now?: () => number;
    queryIntervalMs?: number;
    testIntervalMs?: number;
  };
  /** The gateway these links run in: diagnostics, overview and moves of threads and bots (stage 8). Without it those
   * capabilities are not offered. */
  gateway?: ComputersHost;
  /** Serves a directly linked computer's app update calls. Without it the capability is not offered. */
  updates?: (nodeId: string, method: DescMethod, request: Message) => Promise<Message>;
  /** Tests: interrupts a move at a phase. */
  moveHook?: MoveHost["hook"];
};

/** A peer changed (presence, name, capabilities) or was removed. */
export type ComputerChange = { nodeId: string; removed: boolean; botsChanged?: boolean };

export const ms = (date: Date | null) => (date ? BigInt(new Date(date).getTime()) : 0n);

export const peerMessage = (p: PeerRow, capabilities: string[] = [], routes: RouteRow[] = []) =>
  create(ui.LinkedComputerSchema, {
    nodeId: p.node_id,
    name: p.name,
    displayName: p.display_name,
    addresses: p.addresses,
    fingerprint: p.fingerprint,
    appVersion: p.app_version,
    minProtocol: p.min_protocol,
    maxProtocol: p.max_protocol,
    status: p.status,
    statusSinceMs: ms(p.status_since),
    lastSeenMs: ms(p.last_seen),
    linkedAtMs: ms(p.linked_at),
    updateNodeId: p.update_node_id,
    capabilities,
    routes: routes.map((r) => ({
      address: r.address,
      source: r.source,
      addedAtMs: ms(r.added_at),
      lastSuccessMs: ms(r.last_success),
      lastFailureMs: ms(r.last_failure),
      latencyMs: r.latency_ms ?? 0,
      withdrawnAtMs: ms(r.withdrawn_at),
    })),
  });

export const WILDCARD = new Set(["0.0.0.0", "::"]);

/** last_seen is shown, not used for liveness: a heartbeat writes it at most this often. */
export const LAST_SEEN_WRITE_MS = 5000;

export const STATE_TEXT = new Map(
  Object.entries({
    updating: "is updating",
    restarting: "is restarting",
    sleeping: "is asleep",
    shutting_down: "is offline",
    unreachable: "is unreachable",
    pairing_required: "must be paired again",
  }),
);

/** For pairing and linking only: the address, the code and Network access are what the user can check. */
export const LINK_FAILED = "Computer link operation failed. Check the address, code and Network access settings.";

/** Unexpected failures become `failure`, without internal details; the caller names what did not happen. */
export async function computerGuard<A>(run: () => Promise<A>, failure = LINK_FAILED): Promise<A> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError(failure, failure === LINK_FAILED ? Code.FailedPrecondition : Code.Internal);
  }
}

export const computersState: unique symbol = Symbol("LinkedComputers state");

export class LinkedComputersState {
  identity!: Awaited<ReturnType<ComputerStore["identity"]>>;

  unsubscribe: (() => void) | undefined;

  /** Stops following this computer's worker records (runtime-workers.ts). */
  workerRecords: (() => void) | undefined;

  timer: ReturnType<typeof setInterval> | undefined;

  stopped = false;

  ready = false;

  paused = false;

  announced = "connected";

  active = new Map<string, Set<Connection>>();

  dialing = new Map<string, AbortController>();

  tasks = new Set<Promise<void>>();

  retry = new Map<string, { at: number; delay: number }>();

  /** Consecutive failed dial rounds, bound to the saved pin and the certificate proved at each manual route. */
  identityChecks = new Map<string, { expected: string; routes: Map<string, string> }>();

  tickRunning = false;

  pulsed = 0;

  listeners = new Set<(change: ComputerChange) => void>();

  names = new Map<string, string>();

  capabilities = new Map<string, string[]>();

  mirroring = new Map<string, AbortController>();
  staleMirrors = new Map<string, number>();

  botMirroring = new Map<string, AbortController>();

  configChanges = new Map<string, Promise<void>>();
  configWatching = new Map<string, AbortController>();
  configServing = new Map<string, Set<AbortController>>();

  routes!: Routes;

  lan: LanDiscovery | undefined;

  lanError = "";

  advertised: string[] = [];

  network = "";

  /** Whether the listener was bound at the last advertisement. */
  listening = false;

  tested = new Map<string, number>();

  testBudget = { start: 0, count: 0 };
}
