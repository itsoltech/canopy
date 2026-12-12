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

export interface Entry {
  audioInput?: boolean;
  originalImage?: boolean;
  builtinReadScope: boolean;
  advisorPolicy: (() => boolean) | undefined;
  advisorReadTurn?: import("./advisor-permissions.ts").AdvisorReadTurn;
  /** A prepared session accepts provider events only after the gateway commits this binding. */
  pendingBinding?: string;
  serviceTier: string;
  readonly sandboxProfile: SandboxEvidence | undefined;
  sandboxProfileInvalid?: boolean;
  voicePermissionsConfirmed?: boolean;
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
  /** Warn at most once per completed turn about unexpected late model events. */
  readonly warnedLateTurns: Set<string>;
  readonly codexToPlatform: Map<string, string>;
  readonly platformToCodex: Map<string, string>;
  readonly commandTurns: Set<string>;
  /** Codex's rollout of the thread: items app-server does not notify about (docs/codex-adapter.md, "Code mode"). */
  readonly rollout: { readonly tail: RolloutTail; turn?: string | undefined; readonly ended: Set<string> } | undefined;
  /** Codex turns that completed: a steer for them falls back to the queue. */
  readonly finishedTurns: Set<string>;
  /** Native wakes interrupted during an update, awaiting the provider's end event. */
  suppressedNativeTurns?: Set<string>;
  /** Steered inputs (SteerTurn.input_id) accepted by Codex. */
  readonly steered: Set<string>;
  /** Mentions of the platform's inputs by client id (turn id, steer input id), put on Codex's userMessage echo. */
  /** Input text and mentions by client id: the userMessage echo shows the text as sent (one text, its ranges). */
  readonly mentions: Map<string, { readonly text: string; readonly mentions: readonly Mention[] }>;
  /** Codex turns the platform asked to interrupt (their interruption is the user's). */
  readonly interrupting: Set<string>;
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
  mcpSpecs: Map<string, ThreadSpec>;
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
