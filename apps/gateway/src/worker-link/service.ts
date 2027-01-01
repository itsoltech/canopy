import { detachDatabaseScope } from "../database-runner.ts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError, type ConnectRouter, type HandlerContext } from "@connectrpc/connect";
import {
  WelcomeSchema,
  WorkerConfigSchema,
  WorkerLinkService,
  type BlobChunk,
  type GatewayMessage,
  gatewayFrameBytes,
  type Hello,
  type WorkerMessage,
  type ProbeNetworkRouteRequest,
  type ThreadSecretDelivery,
} from "@canopy/contracts";
import { WorkerLinkChannel } from "@canopy/transport";
import {
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  MIN_WORKER_LINK_PROTOCOL,
  WORKER_LINK_PROTOCOL,
  workerLinkCompatible,
} from "@canopy/domain/release/protocol";
import { WorkerConnection } from "./connection.ts";
import { gatewayMessage } from "./messages.ts";
import { pendingWorkerFrame } from "./authorized-result.ts";
import { needsConfigurationDelivery } from "./configuration-compatibility.ts";
import { RevocationEpochs } from "../revocation-epochs.ts";
import type { RpcObservation } from "../diagnostics/collector.ts";

export interface WorkerLinkOptions {
  /** Maps a bearer credential to a worker id. Returns undefined when unknown or revoked. */
  authenticate(credential: string): Promise<string | undefined>;
  /** Builds the Welcome for an authenticated Hello (e.g. persisted seq per thread from the DB). */
  welcome(workerId: string, hello: Hello): Promise<MessageInitShape<typeof WelcomeSchema>>;
  /**
   * Remote configuration for the worker (docs/worker-config.md). Sent right after Welcome when the
   * worker does not already hold this version. Undefined = the worker is not configured yet.
   */
  config?(workerId: string): Promise<MessageInitShape<typeof WorkerConfigSchema> | undefined>;
  /** Called after Welcome (and config) are queued. The connection is already registered. */
  onConnected?(connection: WorkerConnection): void | Promise<void>;
  /** Authenticated ephemeral diagnostics; runs before the application's database-backed message pump. */
  onMessage?(connection: WorkerConnection, message: WorkerMessage): boolean;
  /** Applies backpressure before preview bytes can accumulate in the application inbox. */
  onBlobChunk?(connection: WorkerConnection, chunk: BlobChunk): Promise<void>;
  /** Authorizes and decrypts a project grant when its metadata leaves the outbound queue. */
  projectSecretDeliveryValue?(
    connection: WorkerConnection,
    delivery: ThreadSecretDelivery,
  ): Promise<string | undefined>;
  observeCommand?(kind: string): RpcObservation | undefined;
  diagnosticsEnabled?: () => boolean;
  workerDiagnosticsEnabled?: () => boolean;
  helloTimeoutMs?: number;
}

export interface WorkerLink {
  readonly routes: (router: ConnectRouter) => void;
  /** Live connections by worker id. A reconnect replaces (and closes) the previous connection. */
  readonly connections: ReadonlyMap<string, WorkerConnection>;
  /** Pushes a changed configuration to a connected worker. False when the worker is offline (it gets it on connect). */
  pushConfig(workerId: string, config: MessageInitShape<typeof WorkerConfigSchema>): boolean;
  /** Invalidates in-flight handshakes and closes the current stream after a credential change. */
  disconnect(workerId: string): void;
  /**
   * Sends Drain to every worker, then ends their streams cleanly.
   * Workers reconnect after `reconnectAfterMs` plus a per-worker random jitter,
   * so a rolling update does not cause a reconnect storm on the next instance.
   */
  shutdown(options?: DrainOptions): Promise<void>;
}

export interface DrainOptions {
  readonly reason?: string;
  readonly reconnectAfterMs?: number;
  readonly jitterMs?: number;
}

interface ProviderSupport {
  antigravity: boolean;
  acp: boolean;
}

function configureConnection(
  connection: WorkerConnection,
  config: MessageInitShape<typeof WorkerConfigSchema> | undefined,
  previous: ProviderSupport | undefined,
) {
  const { hello } = connection;

  const support = {
    antigravity: hello.capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY),
    acp: hello.capabilities.includes(ACP_THREADS_CAPABILITY),
  };

  if (config)
    connection.sendConfig(
      config,
      needsConfigurationDelivery(
        config,
        hello.configVersion,
        previous?.antigravity !== support.antigravity,
        previous?.acp !== support.acp,
      ),
    );

  return support;
}

export function createWorkerLink(options: WorkerLinkOptions): WorkerLink {
  const connections = new Map<string, WorkerConnection>();
  const sessions = new Set<Promise<void>>();
  const providerSupport = new Map<string, ProviderSupport>();
  // Per-worker: rotating or revoking one worker fails only that worker's in-flight handshakes.
  const credentialEpochs = new RevocationEpochs();
  let shuttingDown = false;
  const helloTimeoutMs = options.helloTimeoutMs ?? 10_000;

  async function* connect(requests: AsyncIterable<WorkerMessage>, ctx: HandlerContext): AsyncIterable<GatewayMessage> {
    if (shuttingDown) throw new ConnectError("gateway shutting down", Code.Unavailable);
    const check = credentialEpochs.begin();
    let accepted: Handshake;

    try {
      accepted = await handshake(options, requests, ctx, helloTimeoutMs);

      // No await between this check and registration: a rotation/revoke cannot leave a stale handshake live.
      if (check.revoked(workerKey(accepted.connection.workerId)))
        throw new ConnectError("worker credentials changed; reconnect", Code.Unauthenticated);
    } finally {
      check.end();
    }

    const { connection, inbound, outbound, config } = accepted;
    const { workerId, hello } = connection;
    const support = configureConnection(connection, config, providerSupport.get(workerId));

    if (shuttingDown) throw new ConnectError("gateway shutting down", Code.Unavailable);
    connections.get(workerId)?.close();
    connections.set(workerId, connection);
    providerSupport.set(workerId, support);
    void connection.closed.then(() => {
      if (connections.get(workerId) === connection) connections.delete(workerId);
    });
    ctx.signal.addEventListener("abort", () => connection.finish(undefined), { once: true });

    // Inbound pump runs alongside the outbound generator below.
    void detachDatabaseScope(async () => {
      try {
        for (let next = await inbound.next(); !next.done; next = await inbound.next()) {
          if (!connection.isOpen) break;

          if (
            next.value.payload.case === "heartbeat" &&
            next.value.payload.value.echoSequence &&
            hello.capabilities.includes("diagnostics_v1") &&
            (options.diagnosticsEnabled?.() ?? true)
          )
            connection.send({
              case: "heartbeatEcho",
              value: { sequence: next.value.payload.value.echoSequence },
            });

          if (options.onMessage?.(connection, next.value)) continue;

          if (next.value.payload.case === "blobChunk" && options.onBlobChunk) {
            await options.onBlobChunk(connection, next.value.payload.value);
            continue;
          }

          await connection.deliver(next.value);
        }

        connection.finish(undefined);
      } catch (error) {
        connection.finish(error);
      }
    });

    const serving = Promise.resolve()
      .then(() => options.onConnected?.(connection))
      .catch(() => connection.close());

    sessions.add(serving);
    void serving.finally(() => sessions.delete(serving));
    yield* workerMessages(outbound, connection, options);
  }

  return {
    routes: (router) =>
      router.service(WorkerLinkService, {
        connect,
        async *preview(events, ctx) {
          const credential = bearerToken(ctx.requestHeader.get("authorization"));
          const workerId = credential && (await options.authenticate(credential));

          if (!workerId) throw new ConnectError("invalid worker credential", Code.Unauthenticated);
          const connection = connections.get(workerId);

          if (!connection?.isOpen || shuttingDown) throw new ConnectError("Worker link unavailable", Code.Unavailable);
          yield* connection.previewWatches.serve(events, ctx);
        },
        async probeNetworkRoute(request: ProbeNetworkRouteRequest, ctx: HandlerContext) {
          const credential = bearerToken(ctx.requestHeader.get("authorization"));
          const workerId = credential && (await options.authenticate(credential));

          if (!workerId) throw new ConnectError("invalid worker credential", Code.Unauthenticated);

          if (workerId !== request.workerId)
            throw new ConnectError("worker id does not match credential", Code.PermissionDenied);

          return {};
        },
      }),
    connections,
    disconnect: (workerId) => {
      const key = workerKey(workerId);
      credentialEpochs.revoke(key);

      // Ids compare case-insensitively in the database; a differently cased id must not miss the live link.
      for (const id of [...connections.keys(), ...providerSupport.keys()]) {
        if (workerKey(id) !== key) continue;
        providerSupport.delete(id);
        connections.get(id)?.close();
        connections.delete(id);
      }
    },
    pushConfig: (workerId, config) => {
      const connection = connections.get(workerId);

      if (!connection?.isOpen) return false;
      connection.sendConfig(config);

      return true;
    },
    shutdown: async ({ reason = "gateway shutting down", reconnectAfterMs = 1_000, jitterMs = 4_000 } = {}) => {
      shuttingDown = true;
      const open = [...connections.values()];

      for (const connection of open) {
        const delay = reconnectAfterMs + Math.floor(Math.random() * jitterMs);

        if (connection.isOpen) connection.send({ case: "drain", value: { reason, reconnectAfterMs: delay } });
        connection.close();
      }

      await Promise.all(open.map((connection) => connection.closed));
      await Promise.all(sessions);
    },
  };
}

interface Handshake {
  connection: WorkerConnection;
  inbound: AsyncIterator<WorkerMessage>;
  outbound: WorkerLinkChannel<GatewayMessage>;
  config: MessageInitShape<typeof WorkerConfigSchema> | undefined;
}

/** Authenticates the credential, reads Hello and prepares Welcome and config. Registration is the caller's. */
async function handshake(
  options: WorkerLinkOptions,
  requests: AsyncIterable<WorkerMessage>,
  ctx: HandlerContext,
  helloTimeoutMs: number,
): Promise<Handshake> {
  const credential = bearerToken(ctx.requestHeader.get("authorization"));

  if (!credential) throw new ConnectError("missing worker credential", Code.Unauthenticated);
  const workerId = await options.authenticate(credential);

  if (!workerId) throw new ConnectError("invalid worker credential", Code.Unauthenticated);

  const inbound = requests[Symbol.asyncIterator]();
  const first = await withTimeout(inbound.next(), helloTimeoutMs, ctx.signal);

  if (first.done || first.value.payload.case !== "hello") {
    throw new ConnectError("first message must be Hello", Code.FailedPrecondition);
  }

  const hello = first.value.payload.value;

  if (hello.workerId !== workerId)
    throw new ConnectError("Hello.worker_id does not match credential", Code.PermissionDenied);

  if (!workerLinkCompatible(hello.minWorkerLinkProtocol, hello.workerLinkProtocol)) {
    throw new ConnectError(
      `WorkerLink protocol ${hello.minWorkerLinkProtocol}..${hello.workerLinkProtocol} is incompatible with gateway ${MIN_WORKER_LINK_PROTOCOL}..${WORKER_LINK_PROTOCOL}; use canopy.update.v1.UpdateService to update`,
      Code.FailedPrecondition,
    );
  }

  const outbound = new WorkerLinkChannel(gatewayFrameBytes);
  const connection = new WorkerConnection(workerId, hello, outbound, options.observeCommand);
  const welcome = await welcomeMessage(options, workerId, hello);
  outbound.push(
    gatewayMessage({ case: "welcome", value: { ...welcome, previewStreamId: connection.previewWatches.streamId } }),
  );

  return { connection, inbound, outbound, config: await options.config?.(workerId) };
}

async function* workerMessages(
  outbound: AsyncIterable<GatewayMessage>,
  connection: WorkerConnection,
  options: WorkerLinkOptions,
) {
  for await (const message of outbound) {
    const payload = message.payload;

    const pending = pendingWorkerFrame(message);

    if (pending === null) continue;

    if (pending) {
      try {
        await pending.authorize();
        // Keep the final in-memory validity check adjacent to yielding the frame to Connect.
        pending.publish();
        pending.resolve();
      } catch (error) {
        pending.reject(error instanceof Error ? error : new Error("Worker frame delivery failed."));
        continue;
      }
    } else if (payload.case === "threadSecretDelivery" && payload.value.turnId && !payload.value.remove) {
      if (!connection.isOpen) continue;
      const value = await options.projectSecretDeliveryValue?.(connection, payload.value);

      if (!value || !connection.isOpen) continue;
      payload.value.value = value;
    }

    yield message;
  }
}

async function welcomeMessage(options: WorkerLinkOptions, workerId: string, hello: Hello) {
  return {
    ...(await options.welcome(workerId, hello)),
    diagnosticsV1: (options.diagnosticsEnabled?.() ?? true) && hello.capabilities.includes("diagnostics_v1"),
    workerDiagnosticsV1: workerMetricsSupported(options, hello),
    threadVisualsV1: true,
    threadHtmlV1: true,
    threadVideoRepliesV1: true,
    sshOwnerApprovalV1: true,
    threadStorageCleanupV1: true,
  };
}

function workerMetricsSupported(options: WorkerLinkOptions, hello: Hello) {
  return (
    (options.diagnosticsEnabled?.() ?? true) &&
    (options.workerDiagnosticsEnabled?.() ?? true) &&
    hello.capabilities.includes("diagnostics_v1") &&
    hello.capabilities.includes("worker_diagnostics_v1")
  );
}

/** Worker ids are UUIDs that the database compares without case. */
function workerKey(workerId: string) {
  return workerId.toLowerCase();
}

function bearerToken(header: string | null): string | undefined {
  const match = header?.match(/^Bearer\s+(\S+)$/i);

  return match?.[1];
}

function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ConnectError("Hello not received in time", Code.DeadlineExceeded)), ms);
    const onAbort = () => reject(new ConnectError("stream aborted", Code.Canceled));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    });
  });
}
