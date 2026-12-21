import type { DescMethod, JsonValue, Message, MessageInitShape } from "@bufbuild/protobuf";
import type { computerLink, ThreadTransferOperationSchema, ThreadTransferResult, ui } from "@canopy/contracts";
import type { AgentBusArgs, SpawnTarget } from "@canopy/domain";
import type { Effect, ManagedRuntime } from "effect";
import type { BotsRuntime } from "../bots/runtime.ts";
import type { BotStore } from "../bots/store.ts";
import type { BotTurn } from "../bots/types.ts";
import type { DiagnosticsService } from "../diagnostics/service.ts";
import type { RelocationRuntime } from "../migration/relocation-fence-runtime.ts";
import type { GatewayRole } from "../role.ts";
import type { AgentBusStore } from "../store/agent-bus.ts";
import type { AutomatedAccess } from "../store/automated-permissions.ts";
import type { GoalStore } from "../store/goals.ts";
import type { ThreadRow, TurnRow } from "../store/rows.ts";
import type { SettingsStore } from "../store/settings.ts";
import type { SteerStore } from "../store/steers.ts";
import type { GatewayStore } from "../store/store.ts";
import type { RemoteParent } from "../store/thread-creation-admission.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { WorktreeAttempt } from "../thread-transfers/runner.ts";
import type { GatewayDepartures } from "../updates/departures.ts";
import type { TransferIo } from "../workspace-copy/transfer.ts";
import type { WorktreeService } from "../worktrees/index.ts";
import type { LinkedComputers } from "./runtime.ts";
import type { Connection } from "./runtime-context.ts";

/**
 * What linked computers and linked agents need from their gateway (docs/architecture.md, "Usługi domenowe").
 * The gateway core implements it in core/core-computers-host.ts; nothing in computers/ imports core/
 * (canopy/no-core-imports).
 */

/** The repositories linked computers and linked agents use. */
export type ComputerServices =
  | GatewayStore
  | AgentBusStore
  | SettingsStore
  | BotStore
  | SteerStore
  | GoalStore
  | StoreDatabase;

export type ComputerDatabaseRuntime = ManagedRuntime.ManagedRuntime<ComputerServices, unknown>;

/** The current action context: lookups during an owner action reuse its SQL connection. */
export interface ComputerActions {
  run<A, E>(effect: Effect.Effect<A, E, ComputerServices>): Promise<A>;
}

/** The owner's overview stream. */
export interface ComputerOverviewHub {
  publishOverview(update: ui.OverviewUpdate): void;
  subscribeOverview(): { readonly updates: AsyncIterable<ui.OverviewUpdate>; close(): void };
}

/** This computer's diagnostics, served to direct partners (diagnostics/log-serving.ts, trace-serving.ts, control.ts). */
export interface ComputerDiagnostics extends Pick<
  DiagnosticsService,
  "interceptor" | "link" | "collector" | "logs" | "read" | "workerDiagnosticsEnabled" | "sync" | "syncWatch"
> {
  serveTrace(
    computers: LinkedComputers,
    origin: string,
    connection: Connection,
    message: Message,
    exporting: boolean,
  ): Promise<Message>;
  serveLogs(
    computers: LinkedComputers,
    origin: string,
    connection: Connection,
    message: Message,
    signal: AbortSignal,
  ): AsyncIterable<Message>;
  reset(computers: LinkedComputers, node: string, connection: Connection, request: Message): Promise<Message>;
  receiveInvalidation(
    computers: LinkedComputers,
    sender: string,
    value: computerLink.DiagnosticsInvalidated,
  ): Promise<void>;
}

/** This computer's workers and threads as a move uses them (docs/linked-computers.md, stage 8). */
export interface MoveGateway {
  /** The capabilities of a connected worker; none while it is offline. */
  workerCapabilities(workerId: string): readonly string[] | undefined;
  /** Holds Canopy's writes into a checkout until the returned release runs. */
  blockTransferWrites(workerId: string, cwd: string): Promise<() => void>;
  transferOperation(
    workerId: string,
    operation: MessageInitShape<typeof ThreadTransferOperationSchema>,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<ThreadTransferResult>;
  workerIo(source: string, target: string, signal: AbortSignal): TransferIo;
  drainSource(workerId: string, family: readonly string[], signal: AbortSignal): Promise<void>;
  newWorktree(
    id: string,
    workspace: ui.Workspace,
    head: string,
    branch: string,
    reserve: (attempt: WorktreeAttempt) => Promise<void>,
  ): Promise<{ id: string; path: string }>;
  removeAttempt(workspaceId: string, attempt: WorktreeAttempt): Promise<void>;
  threadsChanged(ids: readonly string[]): Promise<void>;
  watchThread(threadId: string, signal: AbortSignal): AsyncIterable<ui.ThreadUpdate>;
  createMovedThread(
    request: ui.CreateThreadRequest,
    id: string,
    prepare: () => Promise<void>,
    memoryAudience?: string,
    native?: { bindingId: string },
  ): Promise<void>;
  /** Whether the link to `node` carries shared configuration (api/routed-config.ts). */
  carriesConfig(node: string): Promise<boolean>;
}

/** The gateway linked computers run in. Read at use time: the core attaches its links after construction. */
export interface ComputersHost extends MoveGateway {
  readonly role: GatewayRole;
  readonly actions: ComputerActions;
  readonly relocation: RelocationRuntime | undefined;
  readonly diagnostics: ComputerDiagnostics;
  readonly hub: ComputerOverviewHub;
  readonly departures: Pick<GatewayDepartures, "snapshot">;
}

/** A linked message prepared by the sending computer rather than typed by the owner. */
export interface LinkedMessageInput {
  callId: string;
  hops: number;
  input: TurnRow["input"] & { text: string };
}

/** A workspace this computer owns, as the worktree service resolves it. */
export type OwnWorkspace = Awaited<ReturnType<WorktreeService["ownWorkspace"]>>;

/** The gateway operations linked agents use. Each one keeps the owner scoping of its UI counterpart. */
export interface LinkedAgentsHost {
  readonly userId: string;
  readonly computers: LinkedComputers | undefined;
  readonly bots: Pick<BotsRuntime, "get" | "list" | "exchangeView">;
  readonly worktrees: Pick<WorktreeService, "ownWorkspace">;

  overview(botAutomation?: boolean): Promise<ui.GetOverviewResponse>;
  getThread(threadId: string): Promise<ui.Thread>;
  listThreads(
    projectId: string,
    includeArchived?: boolean,
    sidebarOnly?: boolean,
    memoryAudiences?: readonly string[],
    delegatedThreads?: readonly string[],
  ): Promise<ui.Thread[]>;
  watchThread(threadId: string, signal: AbortSignal): AsyncIterable<ui.ThreadUpdate>;
  sendMessage(
    request: ui.SendMessageRequest,
    linked?: LinkedMessageInput,
  ): Promise<{ turn?: ui.Turn | undefined; steer?: ui.Steer | undefined }>;
  answerInteraction(request: ui.AnswerInteractionRequest, linkedBotId?: string): Promise<ui.Interaction>;
  interrupt(threadId: string): Promise<void>;
  setThreadArchived(threadId: string, archived: boolean): Promise<ui.Thread>;

  // Bot thread access shared with the gateway's own bot paths (core/bot-thread-audience.ts).
  botThreadAudience(turn: BotTurn): Promise<string>;
  botThreadAudiences(turn: BotTurn, includePriorWakeups: boolean): Promise<string[]>;
  requireThreadAudience(threadId: string, audiences: readonly string[], writing: boolean): Promise<void>;
  triggerThreadReads(turn: BotTurn): Promise<boolean>;
  triggerListableThreads(ids: readonly string[]): Promise<ReadonlySet<string>>;
  sharedDelegatedThreads(turn: BotTurn, threadId?: string): Promise<string[]>;

  /** Serializes the change with the turn's other permission changes (core/turn-permission-state.ts). */
  withTurnPermissionMutation<A>(threadId: string, perform: () => Promise<A>): Promise<A>;
  agentStartRequest(
    args: AgentBusArgs["start_thread"],
    placement: OwnWorkspace,
    preferred: SpawnTarget,
    permissionMode: ui.CreateThreadRequest["permissionMode"],
    callId: string,
    origin: "linked",
  ): Promise<ui.CreateThreadRequest>;
  createThreadWithAgentTurn(
    input: ui.CreateThreadRequest,
    call: {
      automated: AutomatedAccess;
      remoteParent?: RemoteParent;
      initialTurn?: (row: ThreadRow) => Promise<void>;
      authorizeAndReplay: () => Promise<JsonValue | undefined>;
      record: (thread: ui.Thread) => Promise<JsonValue>;
    },
  ): Promise<JsonValue>;

  // Linked reads through the gateway's routed API (api/routed-home.ts, api/routed-overview.ts).
  forward(node: string, method: DescMethod, request: Message, signal: AbortSignal): AsyncIterable<Message>;
  gather<A extends Message>(name: string, request: Message, signal: AbortSignal): Promise<A[]>;
}
