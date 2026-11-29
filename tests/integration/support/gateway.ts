import { SandboxSupportSchema } from "@canopy/contracts";
/**
 * Gateway on PostgreSQL with a scripted worker, for end-to-end tests of the UI API and the agent bus:
 * BFF client (gRPC, service token) -> GatewayService -> core -> outbox -> worker link -> scripted worker
 * -> events -> ingest -> live updates.
 */
import { randomBytes } from "node:crypto";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import {
  ItemStatus,
  NoticeLevel,
  PermissionMode,
  Provider,
  ProviderProfileKind,
  ThreadEventSchema,
  type HelloSchema,
  TurnOrigin,
  TurnOutcome,
  ui,
  type AgentToolResult,
  type AgentPreviewCommand,
  type Command,
  type CommandResultSchema,
  type InputAttachment,
  type UserInput,
  type InteractionRequest,
  type InteractionResponse,
  type ProfileModelsSchema,
  type ThreadSecretDelivery,
  type ThreadSecretReceiptSchema,
  type WorkerConfig,
} from "@canopy/contracts";
import { migrate } from "@canopy/db";
import type { TestPostgres } from "@canopy/db/testing";
import { GatewayCore, type GatewayCoreOptions } from "@canopy/gateway/core";
import type { PushRelayOptions } from "../../../apps/gateway/src/push/relay.ts";
import { gatewayProcessApi } from "../../../apps/gateway/src/api/process-routes.ts";
import {
  AgentBusStore,
  AttachmentStore,
  BackgroundTaskStore,
  GatewayStore,
  GoalStore,
  Ingest,
  PrCheckWatchStore,
  ModelStore,
  InstanceStore,
  QueueStore,
  SettingsStore,
  SteerStore,
} from "@canopy/gateway/store";
import type { AttachmentLimits, JsonValue } from "@canopy/domain";
import { startGrpcServer } from "@canopy/transport";
import { applyWorkerConfig } from "@canopy/worker/config";
import { openGatewayLink, type GatewayLink } from "@canopy/worker/gateway-link";
import { ThreadSecretFiles } from "../../../apps/worker/src/runtime/thread-secrets.ts";
import { Layer, ManagedRuntime } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { DatabaseMonitor, bindDatabaseMonitor, observedSql } from "../../../apps/gateway/src/diagnostics/database.ts";
import { BotStore } from "../../../apps/gateway/src/bots/store.ts";
import { MessengerStore } from "../../../apps/gateway/src/messengers/store.ts";
import type { LogPullSource } from "@canopy/logs";
import type { BotModel } from "../../../apps/gateway/src/bots/types.ts";
import type { WorkerTracing } from "../../../apps/worker/src/diagnostics/tracing.ts";

export const SERVICE_TOKEN = "t".repeat(48);

export type TestRuntime = ManagedRuntime.ManagedRuntime<
  | GatewayStore
  | Ingest
  | AgentBusStore
  | SettingsStore
  | ModelStore
  | SteerStore
  | QueueStore
  | GoalStore
  | InstanceStore
  | AttachmentStore
  | BackgroundTaskStore
  | PrCheckWatchStore
  | BotStore
  | MessengerStore
  | SqlClient.SqlClient,
  unknown
>;

/** Where the scripted worker keeps attachments (Hello.attachments_root). */
export const SCRIPTED_ATTACHMENTS_ROOT = "/data/attachments";

/** The scripted worker's Codex models (native profile): what a real worker would list. */
export const SCRIPTED_MODELS: MessageInitShape<typeof ProfileModelsSchema>[] = [
  {
    provider: Provider.CODEX,
    profileId: "native",
    models: [
      {
        id: "gpt-6.1-sol",
        displayName: "GPT-6.1-Sol",
        isDefault: true,
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "low",
      },
      { id: "gpt-5.5", displayName: "GPT-5.5", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    ],
  },
];

type CommandKind = Command["kind"];

/** Takes over a command kind; reply() answers the command. */
export type CommandHandler = (
  value: NonNullable<CommandKind["value"]>,
  reply: (ok: boolean, extra?: CommandReplyExtra) => void,
  commandId?: string,
) => void;

/** Result fields a handler adds to its command's reply. */
export type CommandReplyExtra = Omit<MessageInitShape<typeof CommandResultSchema>, "$typeName" | "commandId" | "ok">;

export interface ScriptedWorkerOptions {
  readonly onCommand?: (command: Command) => void;
  readonly onSecretDelivery?: (
    delivery: ThreadSecretDelivery,
  ) => MessageInitShape<typeof ThreadSecretReceiptSchema> | undefined;
  readonly sandboxOffline?: boolean;
  readonly tracing?: WorkerTracing;
  readonly logs?: LogPullSource;
  readonly secretsDataDir?: string;
  /** Restore the worker's existing journal sequence when the same worker reconnects. */
  readonly resumeJournal?: boolean;
  /** Report Claude as available (default: only Codex). */
  readonly claude?: boolean;
  /** Report the agy executable as installed. */
  readonly antigravity?: boolean;
  /** Its model catalog (default SCRIPTED_MODELS: Codex only). */
  readonly models?: MessageInitShape<typeof ProfileModelsSchema>[];
  /** More Hello fields (e.g. capabilities and running_turns of a restarted worker). */
  readonly hello?: Pick<
    MessageInitShape<typeof HelloSchema>,
    | "capabilities"
    | "configVersion"
    | "runningTurns"
    | "threads"
    | "attachmentsRoot"
    | "scratchRoot"
    | "homeDirectory"
    | "host"
  >;
}

/** Plays a worker: answers commands and emits the events a real provider would. */
export class ScriptedWorker {
  readonly secrets: ThreadSecretFiles | undefined;
  /** Every command received, in order. */
  readonly commands: CommandKind[] = [];
  /** Custom behaviour per command kind (e.g. a turn that keeps running); the default answers otherwise. */
  readonly handlers = new Map<string, CommandHandler>();
  readonly previewCommands: AgentPreviewCommand[] = [];
  previewHandler?: (command: AgentPreviewCommand) => void;
  readonly interactionAnswers: { requestId: string; allow: boolean }[] = [];
  readonly interactionResponses = new Map<string, InteractionResponse>();
  /** Threads this worker was asked to create, with their cwd. */
  readonly created: {
    threadId: string;
    cwd: string;
    enableAgentBus: boolean;
    depth: number;
    model: string;
    instructions: string;
    permissionMode: number;
    provider: Provider;
    providerProfileId: string;
  }[] = [];
  /** Inputs of the turns this worker ran, per thread. */
  readonly inputs = new Map<string, string[]>();
  /** The whole input of each started turn (and steer), by turn id (steer: input id). */
  readonly started = new Map<string, UserInput>();
  /** Attachments of each started turn, by turn id. */
  readonly attachments = new Map<string, InputAttachment[]>();
  /** Model and effort each turn was started with, by turn id. */
  readonly turnSettings = new Map<string, { model: string; effort: string }>();
  readonly turnServiceTiers = new Map<string, string>();
  /** StartTurn.permission_mode and the thread's mode (ThreadSpec) per turn. */
  readonly turnModes = new Map<string, { turn: PermissionMode; thread: PermissionMode }>();
  /** Steers this worker got: input id -> text. */
  readonly steered = new Map<string, string>();
  /** Turns stay running until finish() (to steer into them). */
  holdTurns = false;
  /** What a SteerTurn does: join the turn, find it over, or be taken and then dropped (Claude, turn ended first). */
  steerMode: "accept" | "not_running" | "drop" = "accept";
  /** Models listed by ListModels (and in the catalog after a config); other Codex profiles list the same ones. */
  models: MessageInitShape<typeof ProfileModelsSchema>[];
  /** Every configuration the gateway sent, in order (with its secrets, as a real worker gets them). */
  readonly configs: WorkerConfig[] = [];
  #profiles: string[] = [];
  readonly #running = new Map<string, string>();
  readonly #seq = new Map<string, bigint>();
  readonly #toolResults = new Map<string, (result: AgentToolResult) => void>();
  readonly #fetches = new Map<
    string,
    { chunks: Uint8Array[]; resolve: (result: { data?: Uint8Array; error?: string }) => void }
  >();
  constructor(
    readonly link: GatewayLink,
    readonly options: ScriptedWorkerOptions = {},
  ) {
    this.models = options.models ?? SCRIPTED_MODELS;
    this.secrets = options.secretsDataDir ? new ThreadSecretFiles(options.secretsDataDir) : undefined;

    if (options.resumeJournal)
      for (const { threadId, lastSeq } of link.welcome.persisted) this.#seq.set(threadId, lastSeq);

    void this.#loop().catch((error) => {
      // The test closed the link while a command was on its way: like a worker that went away, the reply is lost.
      if (ConnectError.from(error).code !== Code.Unavailable) throw error;
    });
  }

  emit(threadId: string, turnId: string, body: MessageInitShape<typeof ThreadEventSchema>["body"], rawJson = "{}") {
    const journalSeq = (this.#seq.get(threadId) ?? 0n) + 1n;
    this.#seq.set(threadId, journalSeq);

    const event = create(ThreadEventSchema, {
      threadId,
      turnId,
      journalSeq,
      eventId: Bun.randomUUIDv7(),
      ...(body && { body }),
      rawJson,
    });

    this.link.send({ case: "threadEvent", value: event });

    return event;
  }

  /** What the provider does when the model calls an agent bus tool. */
  callTool(input: {
    threadId: string;
    turnId?: string;
    tool: string;
    args: JsonValue;
    callId?: string;
    connectorAccountId?: string;
    expiresAt?: Date;
    cancelled?: boolean;
  }): Promise<AgentToolResult> {
    const callId = input.callId ?? Bun.randomUUIDv7();

    return new Promise((resolve) => {
      this.#toolResults.set(callId, resolve);
      this.link.send({
        case: "agentToolCall",
        value: {
          callId,
          threadId: input.threadId,
          turnId: input.turnId ?? "",
          itemId: `tool-${callId.slice(-6)}`,
          toolName: input.tool,
          argumentsJson: JSON.stringify(input.args),
          connectorAccountId: input.connectorAccountId ?? "",
          expiresAt: input.expiresAt ? timestampFromDate(input.expiresAt) : undefined,
          cancelled: input.cancelled ?? false,
        },
      });
    });
  }

  /** The createThread this worker got for `threadId`. The gateway sends it after the call that stored the thread. */
  createdThread(threadId: string): Promise<ScriptedWorker["created"][number] | undefined> {
    return eventually(
      async () => this.created.find((c) => c.threadId === threadId),
      (c) => c !== undefined,
    );
  }

  /** Ends a held turn like the provider would. */
  finish(threadId: string, turnId: string, text = "done") {
    this.#running.delete(threadId);
    this.emit(threadId, turnId, {
      case: "itemCompleted",
      value: {
        item: {
          itemId: `msg-${turnId}`,
          status: ItemStatus.COMPLETED,
          content: { case: "agentMessage", value: { text, phase: "final_answer" } },
        },
      },
    });

    return this.emit(threadId, turnId, {
      case: "turnFinished",
      value: { outcome: TurnOutcome.COMPLETED, providerTurnRef: `ct-${turnId.slice(-4)}` },
    });
  }

  /** FetchBlob like a real worker before a turn with attachments: the bytes, or the gateway's error. */
  fetchBlob(threadId: string, sha256: string): Promise<{ data?: Uint8Array; error?: string }> {
    const requestId = Bun.randomUUIDv7();

    return new Promise((resolve) => {
      this.#fetches.set(requestId, { chunks: [], resolve });
      this.link.send({ case: "fetchBlob", value: { requestId, threadId, sha256 } });
    });
  }

  /** Uploads a preview (BlobChunk) in chunks of `chunkBytes`, as a worker does before the event that shows it. */
  uploadPreview(sha256: string, data: Uint8Array, mimeType: string, chunkBytes = 64 * 1024, threadId = ""): void {
    for (let offset = 0; offset < data.length; offset += chunkBytes) {
      const end = Math.min(offset + chunkBytes, data.length);
      this.link.send({
        case: "blobChunk",
        value: {
          sha256,
          offset: BigInt(offset),
          data: data.subarray(offset, end),
          last: end === data.length,
          mimeType,
          threadId,
        },
      });
    }
  }

  ask(request: MessageInitShape<typeof ui.InteractionSchema> & Partial<InteractionRequest>): void {
    this.link.send({ case: "interactionRequest", value: request as InteractionRequest });
  }

  /** The models of every Codex profile the last configuration made available. */
  #catalog(): MessageInitShape<typeof ProfileModelsSchema>[] {
    const native = this.models.filter((p) => p.provider === Provider.CODEX && p.profileId === "native");

    return [...this.models, ...this.#profiles.flatMap((profileId) => native.map((p) => ({ ...p, profileId })))];
  }

  async #loop(): Promise<void> {
    for await (const message of this.link.messages) {
      const payload = message.payload;

      if (payload.case === "agentPreview") {
        this.previewCommands.push(payload.value);
        this.previewHandler?.(payload.value);
        continue;
      }

      if (payload.case === "diagnosticsTraceCommand" && this.options.tracing) {
        this.link.send({ case: "diagnosticsTraceReply", value: this.options.tracing.receive(payload.value) });
        continue;
      }

      if (payload.case === "diagnosticsLogCommand" && this.options.logs) {
        const command = payload.value;
        const part = await this.options.logs.receive(command);
        this.link.send({
          case: "diagnosticsLogReply",
          value: { session: command.session, requestId: command.requestId, part },
        });
        continue;
      }

      if (payload.case === "threadSecretDelivery") {
        const receipt =
          payload.value.turnId || this.options.onSecretDelivery
            ? this.options.onSecretDelivery?.(payload.value)
            : this.secrets?.apply(payload.value);

        if (receipt) this.link.send({ case: "threadSecretReceipt", value: receipt });
        continue;
      }

      if (payload.case === "config") {
        this.configs.push(payload.value);

        // Profiles as the real worker validates and reports them (no CLI probing: the device runs nothing).
        const applied = applyWorkerConfig(payload.value, {
          which: (command) =>
            command === "codex" ||
            (command === "claude" && this.options.claude) ||
            (command === "agy" && this.options.antigravity)
              ? `/usr/bin/${command}`
              : null,
          version: (executable) => (executable.endsWith("/agy") ? "1.5.16" : "0.164.0"),
          realDirectory: (path) => path,
        });

        const profiles = applied.report.profiles?.length
          ? applied.report.profiles
          : [
              {
                id: "native",
                kind: ProviderProfileKind.NATIVE,
                providers: [Provider.CLAUDE, Provider.CODEX],
                available: true,
              },
            ];

        this.#profiles = profiles
          .filter((p) => p.available && p.id !== "native" && p.providers?.includes(Provider.CODEX))
          .map((p) => p.id ?? "");
        // Like a real worker: what this device offers (here Codex and its profiles; Claude missing).
        this.link.send({
          case: "configApplied",
          value: {
            version: payload.value.version,
            applied: true,
            providers: [
              ...(applied.report.providers ?? []).filter(
                (p) => p.provider === Provider.ANTIGRAVITY || p.provider === Provider.ACP,
              ),
              { provider: Provider.CODEX, available: true, version: "0.164.0" },
              this.options.claude
                ? { provider: Provider.CLAUDE, available: true, version: "2.1.316" }
                : { provider: Provider.CLAUDE, available: false, detail: "claude CLI not found" },
            ],
            profiles: this.options.sandboxOffline
              ? profiles.map((profile) =>
                  profile.providers?.length === 1 && profile.providers[0] === Provider.CODEX
                    ? { ...profile, sandboxSupport: create(SandboxSupportSchema, { offline: true }) }
                    : profile,
                )
              : profiles,
          },
        });
        this.link.send({
          case: "modelCatalog",
          value: { configVersion: payload.value.version, profiles: this.#catalog() },
        });
      }

      if (payload.case === "blobChunk") {
        const fetch = this.#fetches.get(payload.value.requestId);

        if (!fetch) continue;
        fetch.chunks.push(payload.value.data);

        if (payload.value.last) {
          this.#fetches.delete(payload.value.requestId);
          fetch.resolve(
            payload.value.error
              ? { error: payload.value.error }
              : { data: new Uint8Array(Buffer.concat(fetch.chunks)) },
          );
        }

        continue;
      }

      if (payload.case === "interactionResponse") {
        this.interactionAnswers.push({ requestId: payload.value.requestId, allow: payload.value.allow });
        this.interactionResponses.set(payload.value.requestId, payload.value);
      }

      if (payload.case === "agentToolResult") {
        this.#toolResults.get(payload.value.callId)?.(payload.value);
        this.#toolResults.delete(payload.value.callId);
      }

      if (payload.case !== "command") continue;
      const { commandId, kind } = payload.value;

      const reply = (ok: boolean, extra: CommandReplyExtra = {}) =>
        this.link.send({ case: "commandResult", value: { commandId, ok, ...extra } });

      this.commands.push(kind);
      this.options.onCommand?.(payload.value);
      const handler = kind.case ? this.handlers.get(kind.case) : undefined;

      if (handler && kind.value) {
        handler(kind.value, reply, commandId);
        continue;
      }

      switch (kind.case) {
        case "rewindThread":
          reply(true, {
            rewind: {
              providerThreadId: kind.value.restoreProviderThreadId || Bun.randomUUIDv7(),
              providerBindingId: this.options.hello?.capabilities?.includes("thread_provider_switch_v1")
                ? (kind.value.thread?.providerBindingId ?? "")
                : "",
            },
          });
          break;
        case "listDirectory":
          if (kind.value.path.includes("missing"))
            reply(false, { errorCode: "CWD_NOT_FOUND", errorMessage: `${kind.value.path} does not exist` });
          else
            reply(true, {
              directoryPath: kind.value.path || "/home/test",
              entries: [{ name: "repo-a", isDir: true, isGitRepo: true }],
            });
          break;
        case "createThread": {
          const spec = (kind.value.profiledThread?.thread ?? kind.value.thread)!;

          if (spec.cwd.includes("forbidden")) {
            reply(false, { errorCode: "CWD_NOT_FOUND", errorMessage: `${spec.cwd} does not exist` });
            break;
          }

          this.created.push({
            threadId: spec.threadId,
            cwd: spec.cwd,
            enableAgentBus: spec.enableAgentBus,
            depth: spec.depth,
            model: spec.model,
            instructions: spec.instructions,
            permissionMode: spec.permissionMode,
            provider: spec.provider,
            providerProfileId: spec.providerProfileId,
          });
          reply(true);
          // Unique per worker like a real provider's (threads_provider_thread): a shortened id collides now and
          // then, the gateway cannot store the event and drops the link.
          this.emit(spec.threadId, "", {
            case: "threadReady",
            value: { providerThreadId: `codex-${spec.threadId}` },
          });
          break;
        }

        case "listModels":
          reply(true, { models: this.#catalog() });
          break;
        case "steerTurn": {
          const { threadId, turnId, inputId, input } = kind.value;

          if (this.steerMode === "not_running" || this.#running.get(threadId) !== turnId) {
            reply(false, { errorCode: "STEER_NOT_RUNNING", errorMessage: "the turn is not running on this worker" });
            break;
          }

          this.steered.set(inputId, input!.text);
          this.started.set(inputId, input!);
          reply(true);

          if (this.steerMode === "drop") {
            this.emit(threadId, turnId, {
              case: "notice",
              value: {
                level: NoticeLevel.WARNING,
                code: "steer_dropped",
                message: "the message did not join the turn before it ended",
                dataJson: JSON.stringify({ input_id: inputId }),
              },
            });
          } else {
            this.emit(threadId, turnId, {
              case: "itemCompleted",
              value: {
                item: {
                  itemId: `user-${inputId}`,
                  status: ItemStatus.COMPLETED,
                  content: { case: "userMessage", value: { text: input!.text, clientId: inputId } },
                },
              },
            });
          }

          break;
        }

        case "startTurn": {
          const { turnId, input, model, effort, permissionMode } = kind.value;
          const thread = kind.value.profiledThread?.thread ?? kind.value.thread;
          const threadId = thread!.threadId;
          this.inputs.set(threadId, [...(this.inputs.get(threadId) ?? []), input!.text]);
          this.attachments.set(turnId, input!.attachments);
          this.started.set(turnId, input!);
          this.turnSettings.set(turnId, { model, effort });
          this.turnServiceTiers.set(turnId, kind.value.serviceTier);
          this.turnModes.set(turnId, { turn: permissionMode, thread: thread!.permissionMode });
          reply(true);
          this.emit(threadId, turnId, {
            case: "turnStarted",
            value: { providerTurnRef: `ct-${turnId.slice(-4)}`, origin: TurnOrigin.COMMAND },
          });

          if (this.holdTurns) {
            this.#running.set(threadId, turnId);
            break;
          }

          this.emit(threadId, turnId, {
            case: "itemCompleted",
            value: {
              item: {
                itemId: `msg-${turnId}`,
                status: ItemStatus.COMPLETED,
                content: { case: "agentMessage", value: { text: `Echo: ${input!.text}`, phase: "final_answer" } },
              },
            },
          });
          this.emit(threadId, turnId, {
            case: "turnFinished",
            value: {
              outcome: TurnOutcome.COMPLETED,
              providerTurnRef: `ct-${turnId.slice(-4)}`,
              usage: { inputTokens: 10n, outputTokens: 2n },
            },
          });
          break;
        }

        default:
          reply(true);
      }
    }
  }
}

export interface TestGateway {
  readonly pg: TestPostgres;
  readonly runtime: TestRuntime;
  readonly core: GatewayCore;
  readonly api: Client<typeof ui.GatewayService>;
  readonly grpcUrl: string;
  readonly userId: string;
  /** CANOPY_SECRETS_KEY of this gateway (linked computers re-encrypt shared secrets with their own). */
  readonly secretsKey: Buffer;
  readonly worker: ScriptedWorker;
  readonly workerId: string;
  /** Ephemeral credential for reconnecting the fixture's primary worker after a gateway restart. */
  readonly workerCredential: string;
  /** Registers another worker; optional roots exercise compatibility with stored old configs. */
  addWorker(name: string, allowedRoots?: string[]): Promise<{ workerId: string; credential: string }>;
  /** Connects a scripted worker; closed with the gateway. */
  connect(workerId: string, credential: string, os?: string, options?: ScriptedWorkerOptions): Promise<ScriptedWorker>;
  close(keepDatabase?: boolean): Promise<void>;
}

/** Starts PostgreSQL, the gateway (UI API + worker link on one server) and a connected worker "laptop" (root /repo). */
export async function startTestGateway(
  options: {
    role?: GatewayCoreOptions["role"];
    mobilePush?: PushRelayOptions;
    managedMobilePush?: Omit<NonNullable<GatewayCoreOptions["managedMobilePush"]>, "secretsKey">;
    skillSources?: GatewayCoreOptions["skillSources"];
    cliLatest?: GatewayCoreOptions["cliLatest"];
    updates?: GatewayCoreOptions["updates"];
    github?: GatewayCoreOptions["github"];
    attachmentLimits?: AttachmentLimits;
    backgroundGraceMs?: number;
    botModel?: BotModel;
    botClock?: GatewayCoreOptions["botClock"];
    proxyAccountsClock?: GatewayCoreOptions["proxyAccountsClock"];
    messengerTransport?: GatewayCoreOptions["messengerTransport"];
    worker?: ScriptedWorkerOptions;
    secretTtlMs?: number;
    watchProbeMs?: number;
    log?: GatewayCoreOptions["log"];
    diagnostics?: boolean;
    logSources?: GatewayCoreOptions["logSources"];
    diagnosticsLogDirectory?: string;
    diagnosticsStorage?: GatewayCoreOptions["diagnosticsStorage"];
    postgres?: TestPostgres;
    storage?: { pg: TestPostgres; secretsKey: Buffer; workerId: string; workerCredential: string };
  } = {},
): Promise<TestGateway> {
  const pg =
    options.storage?.pg ??
    options.postgres ??
    (await (await import("@canopy/db/testing")).startPostgres({ migrated: true }));

  const secretsKey = options.storage?.secretsKey ?? randomBytes(32);
  const monitor = options.diagnostics ? new DatabaseMonitor() : undefined;

  const database: Layer.Layer<SqlClient.SqlClient, SqlError.SqlError> = monitor
    ? observedSql(monitor).pipe(Layer.provideMerge(pg.poolLayer))
    : pg.layer;

  const auditDirectory = process.env["CANOPY_SQL_AUDIT_DIR"];

  const audit = auditDirectory
    ? await (await import("../../../scripts/bench/test-audit.ts")).testAudit(database, auditDirectory)
    : undefined;

  const measured = audit?.layer ?? database;

  const runtime: TestRuntime = ManagedRuntime.make(
    Layer.mergeAll(
      GatewayStore.layer(secretsKey),
      Ingest.layer,
      AgentBusStore.layer,
      SettingsStore.layer,
      ModelStore.layer,
      SteerStore.layer,
      QueueStore.layer,
      GoalStore.layer,
      InstanceStore.layer(secretsKey),
      AttachmentStore.layer,
      BackgroundTaskStore.layer,
      PrCheckWatchStore.layer,
      BotStore.layer(secretsKey),
      MessengerStore.layer(secretsKey),
    ).pipe(Layer.provideMerge(measured)),
  );

  if (monitor) bindDatabaseMonitor(runtime, monitor);

  await runtime.runPromise(migrate);
  audit?.start();
  const userId = await runtime.runPromise(GatewayStore.use((s) => s.ensureUser("dev@localhost", "Dev")));

  const addWorker = async (name: string, allowedRoots?: string[]) => {
    const added = await runtime.runPromise(GatewayStore.use((s) => s.addWorker({ name, ownerUserId: userId })));
    await runtime.runPromise(
      GatewayStore.use((s) =>
        s.setWorkerConfig(
          added.workerId,
          { ...(allowedRoots && { allowedRoots }), codex: { enabled: true }, claude: { enabled: true } },
          userId,
        ),
      ),
    );
    // Its effective provider instances (the built-in native ones, all workers).
    await runtime.runPromise(InstanceStore.use((s) => s.sync(userId, [added.workerId])));

    return added;
  };

  // Non-live worker tests must not depend on public CLI registries or their network timeouts.
  const cliRegistry =
    options.cliLatest || process.env["CANOPY_LIVE"] === "1"
      ? undefined
      : Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () => Response.json({ latest: "0.0.0", version: "0.0.0" }),
        });

  const core = new GatewayCore({
    ...(options.role && { role: options.role }),
    ...(options.managedMobilePush && { managedMobilePush: { ...options.managedMobilePush, secretsKey } }),
    relaySettingsKey: secretsKey,
    ...(options.skillSources && { skillSources: options.skillSources }),
    runtime,
    instanceId: "test",
    userId,
    sshSecretsKey: secretsKey,
    ...(options.messengerTransport && { messengerTransport: options.messengerTransport }),
    ...(options.logSources && { logSources: options.logSources }),
    ...(options.diagnosticsLogDirectory && { diagnosticsLogDirectory: options.diagnosticsLogDirectory }),
    ...(options.diagnosticsStorage && { diagnosticsStorage: options.diagnosticsStorage }),
    ...(cliRegistry && {
      cliLatest: {
        sources: {
          claude: cliRegistry.url.href,
          codex: cliRegistry.url.href,
          grok: cliRegistry.url.href,
          antigravity: cliRegistry.url.href,
        },
        allowHttpForTests: true,
      },
    }),
    ...(options.cliLatest && { cliLatest: options.cliLatest }),
    ...(options.updates && { updates: options.updates }),
    ...(options.github && { github: options.github }),
    ...(options.secretTtlMs !== undefined && { secretTtlMs: options.secretTtlMs }),
    ...(options.watchProbeMs !== undefined && { watchProbeMs: options.watchProbeMs }),
    ...(options.botModel && { botModel: options.botModel }),
    ...(options.botClock && { botClock: options.botClock }),
    ...(options.proxyAccountsClock && { proxyAccountsClock: options.proxyAccountsClock }),
    ...(options.attachmentLimits && { attachmentLimits: options.attachmentLimits }),
    ...(options.backgroundGraceMs !== undefined && { backgroundGraceMs: options.backgroundGraceMs }),
    log:
      options.log ?? ((m) => (process.env["CANOPY_TEST_LOG"] === "1" || m.startsWith("agent bus")) && console.error(m)),
  });

  const processApi = gatewayProcessApi(core, SERVICE_TOKEN);
  await core.mobilePush.initialize(options.role === "desktop" ? undefined : () => options.mobilePush);

  const grpc = await startGrpcServer({
    routes: processApi.routes,
    interceptors: [...(options.diagnostics ? [core.diagnostics.interceptor] : []), processApi.auth],
  });

  const api = createClient(
    ui.GatewayService,
    createGrpcTransport({
      baseUrl: grpc.url,
      interceptors: [
        (next) => (request) => (request.header.set("authorization", `Bearer ${SERVICE_TOKEN}`), next(request)),
      ],
    }),
  );

  const workers: ScriptedWorker[] = [];

  const connect = async (workerId: string, credential: string, os?: string, options?: ScriptedWorkerOptions) => {
    const worker = new ScriptedWorker(
      await openGatewayLink({
        baseUrl: grpc.url,
        credential,
        hello: {
          workerId,
          journalId: `journal-${workerId.slice(-6)}`,
          attachmentsRoot: SCRIPTED_ATTACHMENTS_ROOT,
          scratchRoot: "/worker-data/scratch",
          homeDirectory: "/home/test",
          ...(os && {
            host: { os },
            ...(os === "win32" && { scratchRoot: "C:\\worker-data\\scratch", homeDirectory: "C:\\Users\\test" }),
          }),
          ...options?.hello,
          ...(options?.secretsDataDir && { capabilities: [...(options.hello?.capabilities ?? []), "thread_secrets"] }),
        },
      }),
      options,
    );

    workers.push(worker);

    return worker;
  };

  const laptop = options.storage
    ? { workerId: options.storage.workerId, credential: options.storage.workerCredential }
    : await addWorker("laptop");

  const worker = await connect(laptop.workerId, laptop.credential, undefined, options.worker);
  // Directory validation can finish before configuration/catalog delivery. Return a ready fixture.
  await eventually(
    () => api.getOverview({}),
    (o) => o.workers.some((w) => w.id === laptop.workerId && w.appliedVersion > 0n),
  );
  await eventually(
    () => api.listModels({}),
    (r) => r.workers.some((w) => w.workerId === laptop.workerId && w.configVersion > 0n),
  );

  return {
    pg,
    runtime,
    core,
    api,
    grpcUrl: grpc.url,
    userId,
    secretsKey,
    worker,
    workerId: laptop.workerId,
    workerCredential: laptop.credential,
    addWorker,
    connect,
    close: async (keepDatabase = false) => {
      await core.stopSweep();
      await core.mobilePush.close();
      await core.messengers.stop();
      await core.bots.stop();

      for (const w of workers) {
        w.link.close();
        w.secrets?.close();
      }

      await core.link.shutdown();
      await core.diagnostics.stop();
      await grpc.close();
      cliRegistry?.stop(true);
      await runtime.dispose();

      if (!keepDatabase) await pg.stop();
      await audit?.flush();
    },
  };
}

/** Collects WatchThread updates until the predicate holds (10 s at most by default). */
export async function watchUntil(
  api: Client<typeof ui.GatewayService>,
  threadId: string,
  done: (updates: ui.ThreadUpdate[]) => boolean,
  onUpdate?: (u: ui.ThreadUpdate) => void,
  timeoutMs = 10_000,
): Promise<ui.ThreadUpdate[]> {
  const controller = new AbortController();
  const updates: ui.ThreadUpdate[] = [];
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for await (const update of api.watchThread({ threadId }, { signal: controller.signal })) {
      updates.push(update);
      onUpdate?.(update);

      if (done(updates)) break;
    }
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }

  return updates;
}

/** Agent messages in a list of updates (snapshot items and live events). */
export const answers = (updates: ui.ThreadUpdate[]) =>
  [
    ...updates.flatMap((u) => (u.change.case === "snapshot" ? u.change.value.items.map((i) => i.item) : [])),
    ...updates.flatMap((u) =>
      u.change.case === "event" && u.change.value.event?.body.case === "itemCompleted"
        ? [u.change.value.event.body.value.item]
        : [],
    ),
  ].flatMap((item) => (item?.content.case === "agentMessage" ? [item.content.value.text] : []));

/** Message of the error a call fails with ("" if it succeeds). `await expect(p).rejects` hangs on Connect calls in Bun 1.4. */
export const failure = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "",
    (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  );

/** Polls until the predicate holds (5 s at most). */
export async function eventually<A>(
  read: () => Promise<A>,
  done: (value: A) => boolean,
  timeoutMs = 5_000,
): Promise<A> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const value = await read();

    if (done(value) || Date.now() > deadline) return value;
    await Bun.sleep(25);
  }
}
