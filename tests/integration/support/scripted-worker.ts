import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  SandboxSupportSchema,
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
import type { JsonValue } from "@canopy/domain";
import { applyWorkerConfig } from "@canopy/worker/config";
import { writeWorkerFrame, type GatewayLink } from "@canopy/worker/gateway-link";
import { ThreadSecretFiles } from "../../../apps/worker/src/runtime/thread-secrets.ts";
import type { LogPullSource } from "@canopy/logs";
import type { WorkerTracing } from "../../../apps/worker/src/diagnostics/tracing.ts";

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

type EventArgs = [
  threadId: string,
  turnId: string,
  body: MessageInitShape<typeof ThreadEventSchema>["body"],
  rawJson?: string,
];

type CommandKind = Command["kind"];

/** Takes over a command kind; reply() answers the command. */
export type CommandHandler = (
  value: NonNullable<CommandKind["value"]>,
  reply: (ok: boolean, extra?: CommandReplyExtra) => void,
  commandId?: string,
) => void | Promise<void>;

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
  /** The latest EventAck per thread. */
  readonly acks = new Map<string, bigint>();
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

  #event(...[threadId, turnId, body, rawJson = "{}"]: EventArgs) {
    const journalSeq = (this.#seq.get(threadId) ?? 0n) + 1n;
    this.#seq.set(threadId, journalSeq);

    return create(ThreadEventSchema, {
      threadId,
      turnId,
      journalSeq,
      eventId: Bun.randomUUIDv7(),
      ...(body && { body }),
      rawJson,
    });
  }

  writeEvent(...args: EventArgs) {
    return writeWorkerFrame(this.link, { case: "threadEvent", value: this.#event(...args) });
  }

  emit(...args: EventArgs) {
    const event = this.#event(...args);
    this.link.send({ case: "threadEvent", value: event });

    return event;
  }

  /** What the provider does when the model calls an agent bus tool. */
  callTool(input: {
    threadId: string;
    turnId?: string;
    botId?: string;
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
          botId: input.botId ?? "",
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

      if (payload.case === "eventAck") {
        this.acks.set(payload.value.threadId, payload.value.ackSeq);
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
        await handler(kind.value, reply, commandId);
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
          reply(true, {
            models: this.#catalog().filter(
              (p) =>
                (!kind.value.provider || p.provider === kind.value.provider) &&
                (!kind.value.profileId || p.profileId === kind.value.profileId),
            ),
          });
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
