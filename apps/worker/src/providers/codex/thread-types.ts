import type { JsonValue } from "@canopy/domain";
import type { MessageInitShape } from "@bufbuild/protobuf";
import type { ServerNotification } from "@canopy/codex-protocol";
import {
  InteractionRequestSchema,
  type InteractionRequest,
  type InteractionResponse,
  type Mention,
  type ThreadEvent,
  type ThreadSpec,
} from "@canopy/contracts";
import type { MediaPart } from "../../media/index.ts";
import type { ViewImageResult } from "../../images/index.ts";
import { Predicate, Schema, type Semaphore } from "effect";
import { Journal, type ThreadEventInit } from "../../journal/index.ts";
import type { ResolvedProfile } from "../profiles.ts";
import { CodexAppServer } from "./app-server.ts";
import type { CodexAppServerLaunch } from "./launch.ts";
import { CodexEventMapper } from "./mapping.ts";
import { RolloutTail } from "./rollout.ts";
import type { codexConnectorMcp } from "./connector-mcp.ts";
import type { AutomationMcpOptions } from "../local-automation.ts";
import type { ThreadShellSpec } from "../thread-shell-tool.ts";
import type { SandboxEvidence } from "./sandbox-profile.ts";
import type { codexProjectSecretProtection } from "./project-secret-protection.ts";
import { projectSecretGuard } from "../../runtime/project-secret-guard.ts";
import type { TurnStartPublication } from "./turn-start-publication.ts";

export class CodexThreadError extends Schema.TaggedError<CodexThreadError>()("CodexThreadError", {
  threadId: Schema.String,
  operation: Schema.String,
  message: Schema.String,
  /** Codex itself refused or failed the request (an app-server error), not the worker. */
  harness: Schema.optional(Schema.Boolean),
}) {}

export type InteractionInit = Omit<MessageInitShape<typeof InteractionRequestSchema>, "threadId" | "requestId">;

export interface CodexThreadsOptions extends AutomationMcpOptions {
  pricing?: import("../pricing/model-catalog.ts").OpenAiPricingCatalog | undefined;
  onUsage?(
    snapshot: import("@canopy/contracts").ProviderUsageSnapshot,
    quota?: import("@canopy/contracts").CodexQuotaObservation | null,
  ): void;
  readQuota?: boolean;
  /** Interval between observations of a missed rollout end. */
  readonly rolloutPollMs?: number;
  readonly browser?: Awaited<ReturnType<typeof import("./browser-only.ts").browserCodexLaunch>>["browser"];
  readonly launch: CodexAppServerLaunch;
  readonly clientVersion: string;
  /** Set by the host only for a verified Linux sandbox and stable policy sources. */
  readonly sandboxProfileRuntime?: { readonly policyDirectory: string };
  /** Resolved provider profile by id ("" = native). */
  profile(id: string): ResolvedProfile | undefined;
  /** Original Canopy rollout and SQLite home when running in the device CLI home. */
  readonly previousPrivateHome?: string;
  /** Repair an imported copy for the selected connection; returns its verified private rollout path. */
  importedResumePath?(spec: ThreadSpec, modelProvider: string): string | undefined;
  /** Called after an event is safely in the journal (e.g. send it to the gateway when connected). */
  publish(event: ThreadEvent): void;
  /** Structured lifecycle diagnostics; never includes input, output, paths or RPC errors. */
  log?(message: string): void;
  /** A notification has finished journaling; the host may recheck a pending drain. */
  onActivitySettled?(): void;
  /** Skip new native wake-ups once the worker has closed admission for an update. */
  allowProviderTurn?(): boolean;
  /** Asks the platform (gateway -> user or parent agent) and waits for the answer. */
  interact(request: InteractionRequest): Promise<InteractionResponse>;
  /** The device owner's default reasoning effort (their config.toml, default-effort.ts); read on every use. */
  configuredEffort?(): string | undefined;
  /** The platform's view_image (worker-side; docs/agent-bus.md), offered to every new thread as a dynamic tool. */
  viewImage?(threadId: string, path: string, original?: boolean): Promise<ViewImageResult>;
  readMedia?(threadId: string, name: string, args: JsonValue, audio: boolean): Promise<MediaPart[]>;
  /** Prepares image previews and writes the event to the journal. */
  recordEvent?(
    journal: Journal["Service"],
    threadId: string,
    init: ThreadEventInit,
  ): ReturnType<Journal["Service"]["append"]>;
  /** Account connectors (Codex apps) are on for this worker (NativeToolsConfig.connectors): list them for mentions. */
  readonly connectors?: boolean;
}

export interface BoundTurn {
  platformId: string;
  command: boolean;
  interrupting?: boolean;
  /** Stop accepting input immediately, but retain the binding until the end is durable. */
  ending?: boolean;
  /** Undefined while awaiting the start, null if unavailable, otherwise the ID actually published. */
  publishedTurnId?: string | null;
}

/** Codex can send a completion from a previous session, without a local binding. */
export interface FinishedTurn extends Partial<BoundTurn> {
  warnedLate?: boolean;
}

export interface Entry {
  audioInput?: boolean;
  originalImage?: boolean;
  builtinReadScope: boolean;
  shellScope: ReturnType<typeof import("./shell-access.ts").shellScope>;
  advisorPolicy: (() => boolean) | undefined;
  advisorReadTurn?: import("./advisor-permissions.ts").AdvisorReadTurn;
  /** A prepared session accepts provider events only after the gateway commits this binding. */
  pendingBinding?: string;
  serviceTier: string;
  readonly sandboxProfile: SandboxEvidence | undefined;
  sandboxProfileInvalid?: boolean;
  voicePolicyOverridden?: boolean;
  voicePolicy?: Pick<ThreadSpec, "providerBindingId" | "providerProfileId" | "permissionMode">;
  readonly platformId: string;
  readonly cwd: string;
  readonly codexId: string;
  readonly mapper: CodexEventMapper;
  /** Pending turn/start bindings, including the release of their buffered notifications. */
  readonly pendingTurns: Set<Promise<void>>;
  /** Notifications wait for admission to bind command turns, without blocking other threads. */
  readonly pendingNotifications: ServerNotification[];
  readonly turnStartPublication: TurnStartPublication;
  readonly recording: Semaphore.Semaphore;
  recordingNotifications: boolean;
  readonly activeTurns: ReadonlyMap<string, BoundTurn>;
  readonly finishedTurns: ReadonlyMap<string, FinishedTurn>;
  readonly platformToCodex: ReadonlyMap<string, string>;
  platformTurn(codexTurn: string): string | undefined;
  bindCommandTurn(codexTurn: string, platformTurn: string): void;
  finishTurn(codexTurn: string): void;
  /** Codex's rollout of the thread: items app-server does not notify about (docs/codex-adapter.md, "Code mode"). */
  readonly rollout: { readonly tail: RolloutTail; turn?: string | undefined; readonly ended: Set<string> } | undefined;
  /** Native wakes interrupted during an update, awaiting the provider's end event. */
  suppressedNativeTurns?: Set<string>;
  /** Steered inputs (SteerTurn.input_id) accepted by Codex. */
  readonly steered: Set<string>;
  /** Original text and ranges until the completed userMessage echo is durable. */
  readonly mentions: Map<string, { readonly text: string; readonly mentions: readonly Mention[]; requests: number }>;
  /** Client IDs only. A replay must not replace the enriched item with the provider's text. */
  readonly completedMentions: Set<string>;
  readonly rolloutPath: string | null;
  /** Set while releasing an out-of-home rollout through unsubscribe and immediate idle unload. */
  onClosed?: () => void;
  privateRollout?: string;
}

export interface CodexThreadContext {
  mediaForModel?(model: string): { audioInput: boolean; originalImage: boolean };
  options: CodexThreadsOptions;
  codex: CodexAppServer["Service"];
  journal: Journal["Service"];
  byPlatform: Map<string, Entry>;
  byCodex: Map<string, Entry>;
  mcpSpecs: Map<string, ThreadShellSpec>;
  connectorMcp?: ReturnType<typeof codexConnectorMcp>;
  projectSecrets?: NonNullable<ReturnType<typeof codexProjectSecretProtection>>;
  failure: string | undefined;
}

export const isAppServerError = Predicate.isTagged("CodexAppServerError");

export const fail = (threadId: string, operation: string) => (error: { message: string }) =>
  new CodexThreadError({
    threadId,
    operation,
    message: projectSecretGuard(threadId).redact(error.message),
    ...(isAppServerError(error) && { harness: true }),
  });
