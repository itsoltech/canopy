import { assertWorkerRpcAllowed } from "../action-transaction.ts";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  CommandSchema,
  DeviceLogin,
  CommandResultSchema,
  Provider,
  ItemDeltaField,
  type ThreadEvent,
  WorkerConfigSchema,
  type CommandResult,
  type ConfigApplied,
  type CliToolsReport,
  type CloneProgress,
  type QueryProgress,
  type GatewayMessage,
  type Hello,
  type WorkerMessage,
  type NetworkRouteStatus,
  type ThreadFilesUpdate,
  type CodexVoiceEvent,
} from "@canopy/contracts";
import type { AsyncChannel } from "@canopy/transport";
import type { StorageCursor } from "../store/worker-storage.ts";
import { gatewayMessage, type GatewayPayloadInit } from "./messages.ts";
import { turnNotRunning, workerIngress } from "./ingress.ts";
import {
  enqueueVaultLogin,
  enqueueAuthorizedResult,
  enqueueGuardedFrame,
  type GuardedToolResult,
} from "./authorized-result.ts";
import type { RpcObservation } from "../diagnostics/collector.ts";
import { LogPullClient } from "../diagnostics/log-pull.ts";
import { TraceWorkerClient } from "../diagnostics/trace-worker.ts";
import { harnessCommandProblem } from "./harness-commands.ts";
import { PreviewWatches } from "./preview-watches.ts";
import { WorkerConfigurationCompatibility } from "./configuration-compatibility.ts";

const MAX_BATCH_EVENTS = 32;
const MAX_BATCH_DELTA_BYTES = 256 * 1024;

function batchableDelta(event: ThreadEvent) {
  const delta = event.body.case === "itemDelta" ? event.body.value : undefined;

  return delta?.field === ItemDeltaField.TEXT || delta?.field === ItemDeltaField.OUTPUT ? delta : undefined;
}

/** One command variant, e.g. `{ case: "unloadThread", value: { threadId } }`. */
export type CommandInit = Exclude<NonNullable<MessageInitShape<typeof CommandSchema>["kind"]>, { case: undefined }>;

type AdmittedKind = "runBotTurn" | "generateText" | "readGitPrContext" | "startTurn" | "runAgentTool";

interface PendingCommand {
  promise: Promise<CommandResult>;
  resolve(result: CommandResult): void;
  reject(cause: unknown): void;
  timer: Timer;
  progress?: (progress: CloneProgress) => void;
  queryProgress?: (progress: QueryProgress) => void;
  observation: RpcObservation | undefined;
  /** InterruptTurn: the thread whose earlier events must be persisted before TURN_NOT_RUNNING settles. */
  fence?: string;
  /** The result waits for ingest through the thread's watermark observed when it arrived. */
  held?: { threadId: string; through: bigint; result: CommandResult };
}

/** One live WorkerLinkService.Connect stream, seen from the gateway. */
export class WorkerConnection {
  readonly workerId: string;
  readonly hello: Hello;
  readonly threadLifecycle = new Map<string, boolean>();
  readonly fileWatches = new Map<string, (update?: ThreadFilesUpdate) => void>();
  readonly voiceWatches = new Map<string, (event?: CodexVoiceEvent) => void>();
  readonly previewWatches: PreviewWatches;
  registrationEpoch: bigint | undefined;
  projectSecretLeasesReady = false;
  threadLifecycleRevision = 0;
  storageCursor: StorageCursor = { recent: [] };
  /** Scope key to thread ID. Only unoffered profiles and unconfirmed work survive the current batch. */
  readonly storageCleanupReady = new Map<string, string>();
  readonly storageCleanupDeferred = new Map<string, string>();
  storageCleanupPending: { requestId: string; keys: Map<string, string>; sentAt: number } | undefined;
  networkRouteStatus: NetworkRouteStatus | undefined;
  memoryPressure: boolean;
  sandboxConfigReport: ConfigApplied | undefined;
  /** A manual probe ACK may arrive before the core has persisted its preceding report. */
  latestCliTools: CliToolsReport | undefined;
  /** Worker messages after the handshake. CommandResults matched by sendCommand() are not repeated here. */
  readonly messages: AsyncIterable<WorkerMessage>;
  /** Resolves when the stream ends, for any reason. */
  readonly closed: Promise<void>;
  readonly logSource: LogPullClient;
  readonly tracing: TraceWorkerClient;

  readonly #outbound: Pick<AsyncChannel<GatewayMessage>, "push" | "write" | "close" | "closed">;
  // Some control frames are handled inside deliver() and never reach the core's inbox.
  readonly #firstDelta = new WeakSet<ThreadEvent>();
  #previousDelta: { threadId: string; turnId: string; itemId: string; field: ItemDeltaField } | undefined;
  readonly #inbound = workerIngress();
  readonly #pending = new Map<string, PendingCommand>();
  readonly #unpersisted = new Map<string, bigint>();
  readonly #acpProfiles = new Map<string, boolean>();
  readonly #configuration: WorkerConfigurationCompatibility;
  #markClosed!: () => void;

  constructor(
    workerId: string,
    hello: Hello,
    outbound: Pick<AsyncChannel<GatewayMessage>, "push" | "write" | "close" | "closed">,
    readonly observeCommand?: (kind: string) => RpcObservation | undefined,
  ) {
    this.workerId = workerId;
    this.hello = hello;
    this.previewWatches = new PreviewWatches(hello.capabilities);
    this.#configuration = new WorkerConfigurationCompatibility(hello.capabilities);
    this.networkRouteStatus = hello.networkRouteStatus;
    this.memoryPressure = hello.memoryPressure ?? false;
    this.tracing = new TraceWorkerClient((command) => this.send({ case: "diagnosticsTraceCommand", value: command }));
    this.logSource = new LogPullClient(crypto.randomUUID(), (command) =>
      this.send({ case: "diagnosticsLogCommand", value: command }),
    );
    this.#outbound = outbound;
    this.sendVaultLogin = enqueueVaultLogin.bind(null, outbound, this.#lifetime.signal);
    this.messages = this.#inbound;
    this.closed = new Promise((resolve) => (this.#markClosed = resolve));
  }

  get isOpen(): boolean {
    return !this.#outbound.closed;
  }

  get idle(): boolean {
    return this.#pending.size === 0 && this.#unpersisted.size === 0 && this.#inbound.queuedItems === 0;
  }

  hasUnpersistedEvents(threadId: string): boolean {
    return this.#unpersisted.has(threadId);
  }

  /** Unknown threads keep their journal on the worker but need no cleanup barrier on this gateway. */
  finishedIngest(threadId: string, through: bigint): void {
    const last = this.#unpersisted.get(threadId);

    if (last !== undefined && through >= last) this.#unpersisted.delete(threadId);

    for (const [commandId, { held, timer, resolve, observation }] of this.#pending) {
      if (held?.threadId !== threadId || through < held.through) continue;
      clearTimeout(timer);
      this.#pending.delete(commandId);
      observation?.finish(Code.Unknown);
      resolve(held.result);
    }
  }

  send(payload: GatewayPayloadInit): void {
    if (payload.case === "agentPreview" && this.previewWatches.route(payload.value)) return;

    if (payload.case === "eventAck" && payload.value.threadId)
      this.finishedIngest(payload.value.threadId, BigInt(payload.value.ackSeq ?? 0));

    if (!this.#outbound.push(gatewayMessage(payload))) {
      throw new ConnectError(`worker ${this.workerId} is offline`, Code.Unavailable);
    }
  }

  async write(payload: GatewayPayloadInit, signal = this.#lifetime.signal) {
    const accepted = await this.#outbound.write(gatewayMessage(payload), signal);

    if (accepted && payload.case === "eventAck" && payload.value.threadId)
      this.finishedIngest(payload.value.threadId, BigInt(payload.value.ackSeq ?? 0));

    return accepted;
  }

  readonly #lifetime = new AbortController();
  readonly sendVaultLogin;

  sendAuthorizedResult(callId: string, signal: AbortSignal | undefined, result: GuardedToolResult) {
    return enqueueAuthorizedResult(
      this.#outbound,
      callId,
      signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal,
      result,
    );
  }

  acceptsAcpCli(profile: string): boolean {
    return this.#acpProfiles.get(profile) === true;
  }

  sendConfig(config: MessageInitShape<typeof WorkerConfigSchema>, deliver = true): void {
    // Even a reconnect that already applied this version needs its owner-scoped command admission state.
    this.#acpProfiles.clear();

    for (const profile of config.profiles ?? []) {
      if (profile.id && profile.providers?.length === 1 && profile.providers[0] === Provider.ACP)
        this.#acpProfiles.set(
          profile.id,
          !!config.acp?.enabled && config.acp.deviceLogin !== DeviceLogin.NONE && !profile.disabled,
        );
    }

    if (!deliver) return;
    this.sandboxConfigReport = undefined;
    this.send({ case: "config", value: this.#configuration.prepare(config) });
  }

  /** Sends a command, preserving its durable outbox id on retries. Concurrent retries share the acknowledgement. */
  sendCommand(
    command: CommandInit,
    timeoutMs = 10_000,
    commandId = Bun.randomUUIDv7(),
    progress?: (progress: CloneProgress) => void,
    queryProgress?: (progress: QueryProgress) => void,
    signal?: AbortSignal,
  ): Promise<CommandResult> {
    assertWorkerRpcAllowed(command.case);

    return this.#dispatchCommand(command, timeoutMs, commandId, progress, queryProgress, signal);
  }

  sendAdmittedCommand(
    command: Extract<CommandInit, { case: AdmittedKind }>,
    timeout: number,
    id: string,
    admit: () => Promise<void>,
    signal?: AbortSignal,
  ) {
    assertWorkerRpcAllowed(command.case);
    const lifetime = signal ? AbortSignal.any([this.#lifetime.signal, signal]) : this.#lifetime.signal;

    return this.#dispatchCommand(command, timeout, id, undefined, undefined, lifetime, admit);
  }

  /** Publish generation under module admission. Its acknowledgement can only be awaited after commit. */
  handoffGeneration(
    command: Extract<CommandInit, { case: "generateText" | "renameWorktreeBranch" }>,
    timeout: number,
    id = Bun.randomUUIDv7(),
  ) {
    // A missing ACK represents an unknown outcome after the handoff commits.
    const ack = this.#dispatchCommand(command, timeout, id).catch(() => undefined);

    return () => {
      assertWorkerRpcAllowed(command.case);

      return ack;
    };
  }

  #dispatchCommand(
    command: CommandInit,
    timeoutMs = 10_000,
    commandId = Bun.randomUUIDv7(),
    progress?: (progress: CloneProgress) => void,
    queryProgress?: (progress: QueryProgress) => void,
    signal?: AbortSignal,
    admit?: () => Promise<void>,
  ): Promise<CommandResult> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const problem = harnessCommandProblem(command, this.hello.capabilities, this.#acpProfiles);

    if (problem)
      return Promise.resolve(
        create(CommandResultSchema, {
          commandId,
          errorCode: "PROVIDER_UNSUPPORTED",
          errorMessage: problem,
        }),
      );

    const existing = this.#pending.get(commandId);

    if (existing) return existing.promise;
    const observation = this.observeCommand?.(command.case);
    const { promise, resolve, reject } = Promise.withResolvers<CommandResult>();

    const admission = new AbortController();

    const timer = setTimeout(() => {
      admission.abort();
      this.#pending.delete(commandId);
      observation?.finish(Code.DeadlineExceeded);
      reject(new ConnectError(`command ${commandId} timed out`, Code.DeadlineExceeded));
    }, timeoutMs);

    this.#pending.set(commandId, {
      promise,
      resolve,
      reject,
      timer,
      observation,
      ...(progress && { progress }),
      ...(queryProgress && { queryProgress }),
      ...(command.case === "interruptTurn" && command.value.threadId && { fence: command.value.threadId }),
    });

    const value = create(CommandSchema, { commandId, kind: command });
    const admissionSignal = signal ? AbortSignal.any([signal, admission.signal]) : admission.signal;

    const sending = admit
      ? enqueueGuardedFrame(this.#outbound, gatewayMessage({ case: "command", value }), admissionSignal, admit).then(
          () => true,
        )
      : this.write({ case: "command", value }, admissionSignal);

    void sending
      .then((accepted) => {
        if (!accepted) throw new ConnectError("WorkerLink closed", Code.Unavailable);
      })
      .catch((error: Error) => {
        if (this.#pending.get(commandId)?.promise !== promise) return;
        clearTimeout(timer);
        this.#pending.delete(commandId);
        observation?.finish(ConnectError.from(error).code);
        reject(error);
      });

    if (!signal) return promise;

    // Only transient queries pass a signal. A late result follows the same path as a timed-out query.
    const cancel = () => {
      if (this.#pending.get(commandId)?.promise !== promise) return;
      clearTimeout(timer);
      this.#pending.delete(commandId);
      observation?.finish(Code.Canceled);
      reject(signal.reason);
    };

    signal.addEventListener("abort", cancel, { once: true });

    return promise.finally(() => signal.removeEventListener("abort", cancel));
  }

  /** Ends the stream from the gateway side (e.g. credential revoked, replaced by a newer connection). */
  close(): void {
    this.#outbound.close();
    this.#finish(undefined);
  }

  /** Drain only adjacent deltas already waiting behind this event. */
  eventBatch(first: ThreadEvent): [ThreadEvent, ...ThreadEvent[]] {
    const events: [ThreadEvent, ...ThreadEvent[]] = [first];
    const delta = batchableDelta(first);

    if (!delta || this.#firstDelta.has(first)) return events;

    let deltaBytes = Buffer.byteLength(delta.chunk) + Buffer.byteLength(first.rawJson);
    let nextSeq = first.journalSeq + 1n;

    while (events.length < MAX_BATCH_EVENTS && deltaBytes < MAX_BATCH_DELTA_BYTES) {
      const next = this.#inbound.takeIf(({ payload }) => {
        if (payload.case !== "threadEvent") return false;
        const event = payload.value;

        if (
          event.threadId !== first.threadId ||
          event.turnId !== first.turnId ||
          event.journalSeq !== nextSeq ||
          event.body.case !== "itemDelta" ||
          event.body.value.field !== delta.field ||
          (delta.field === ItemDeltaField.OUTPUT && event.body.value.itemId !== delta.itemId) ||
          this.#firstDelta.has(event)
        )
          return false;
        deltaBytes += Buffer.byteLength(event.body.value.chunk) + Buffer.byteLength(event.rawJson);

        return deltaBytes <= MAX_BATCH_DELTA_BYTES;
      });

      if (next?.payload.case !== "threadEvent") break;
      events.push(next.payload.value);
      nextSeq++;
    }

    return events;
  }

  /** @internal Called by the service for every inbound message. */
  deliver(message: WorkerMessage) {
    if (message.payload.case === "threadEvent") {
      const event = message.payload.value;
      // A command ACK can otherwise overtake earlier events queued for ingest.
      const { threadId, journalSeq } = event;

      if (journalSeq > (this.#unpersisted.get(threadId) ?? 0n)) this.#unpersisted.set(threadId, journalSeq);
      const delta = batchableDelta(event);
      const previous = this.#previousDelta;

      if (
        delta &&
        (previous?.threadId !== threadId ||
          previous.field !== delta.field ||
          (delta.field === ItemDeltaField.OUTPUT &&
            (previous.turnId !== event.turnId || previous.itemId !== delta.itemId)))
      )
        this.#firstDelta.add(event);
      this.#previousDelta = delta && { threadId, turnId: event.turnId, itemId: delta.itemId, field: delta.field };
    } else this.#previousDelta = undefined;

    if (message.payload.case === "cliTools") this.latestCliTools = message.payload.value;

    if (message.payload.case === "configApplied") {
      const report = this.#configuration.report(message.payload.value);
      this.sandboxConfigReport = report;

      return this.#inbound.write({
        ...message,
        payload: { case: "configApplied", value: report },
      });
    }

    if (message.payload.case === "codexVoice") {
      this.voiceWatches.get(message.payload.value.sessionId)?.(message.payload.value);

      return;
    }

    if (message.payload.case === "agentPreview") return this.previewWatches.inline(message.payload.value);

    if (message.payload.case === "threadFilesUpdate") {
      this.fileWatches.get(message.payload.value.subscriptionId)?.(message.payload.value);

      return;
    }

    if (message.payload.case === "diagnosticsTraceReply") {
      this.tracing.receive(message.payload.value);

      return;
    }

    if (message.payload.case === "diagnosticsLogReply") {
      this.logSource.receive(message.payload.value);

      return;
    }

    if (message.payload.case === "queryProgress") {
      this.#pending.get(message.payload.value.commandId)?.queryProgress?.(message.payload.value);

      return;
    }

    if (message.payload.case === "cloneProgress") {
      this.#pending.get(message.payload.value.commandId)?.progress?.(message.payload.value);

      return;
    }

    if (message.payload.case === "commandResult") {
      const result = message.payload.value;
      const pending = this.#pending.get(result.commandId);

      if (pending?.held) return;

      if (pending) {
        const threadId = pending.fence && turnNotRunning(result) ? pending.fence : undefined;
        const through = threadId && this.#unpersisted.get(threadId);

        // Ending the turn before its already received events would replace their outcome. Only the watermark seen
        // now counts; later turns of the thread may keep streaming. The command deadline and disconnect still apply.
        if (threadId && through) {
          pending.held = { threadId, through, result };

          return;
        }

        clearTimeout(pending.timer);
        this.#pending.delete(result.commandId);
        pending.observation?.finish(result.ok ? 0 : Code.Unknown);
        pending.resolve(result);

        return;
      }
    }

    return this.#inbound.write(message);
  }

  /** @internal Called by the service when the inbound side ends. */
  finish(cause: unknown): void {
    this.#outbound.close();
    this.#finish(cause);
  }

  #finish(cause: unknown): void {
    this.#lifetime.abort();
    this.tracing.close();
    this.logSource.close();
    this.#inbound.close(cause);
    const reason = new ConnectError(`worker ${this.workerId} disconnected`, Code.Unavailable);

    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.observation?.finish(Code.Unavailable);
      pending.reject(reason);
    }

    this.#pending.clear();

    for (const close of this.fileWatches.values()) close();
    this.fileWatches.clear();

    this.previewWatches.close();

    for (const close of this.voiceWatches.values()) close();
    this.voiceWatches.clear();
    this.#markClosed();
  }
}
