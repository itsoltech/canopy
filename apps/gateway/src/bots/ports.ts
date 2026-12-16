import type { ConnectorsRuntime } from "../connectors/runtime.ts";
import type { ui } from "@canopy/contracts";
import type { AttachmentLimits, JsonValue } from "@canopy/domain";
import type { Effect, ManagedRuntime } from "effect";
import type { LinkedAgents } from "../computers/agents.ts";
import type { MoveKind } from "../computers/redirect-ids.ts";
import type { MessengerRuntime } from "../messengers/index.ts";
import type { MessengerTransport } from "../messengers/provider.ts";
import type { MessengerStore } from "../messengers/store.ts";
import type { AttachmentRow, AttachmentStore } from "../store/attachments.ts";
import type { AppearancePreferencePatch, SettingsReceipt, SettingsStore } from "../store/settings.ts";
import type { InteractionBotAnswerer } from "../store/interactions-store.ts";
import type { GatewayStore } from "../store/store.ts";
import type { ArchiveReason, AuthorizeArchive } from "../store/thread-lifecycle.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { WorktreeService } from "../worktrees/index.ts";
import type { DelegationStopResult } from "./cancel-delegation.ts";
import type { BotsRuntime } from "./runtime.ts";
import type { BotStore } from "./store.ts";
import type { BotTurn, StoredCall } from "./types.ts";

/**
 * What the bots service needs from its gateway (docs/architecture.md, "Usługi domenowe"). The gateway core
 * implements it in core/core-bots-host.ts; nothing in bots/ imports core/ (canopy/no-core-imports).
 */

/** The repositories bot effects use. */
export type BotServices = BotStore | GatewayStore | SettingsStore | MessengerStore | AttachmentStore | StoreDatabase;

export type BotDatabaseRuntime = ManagedRuntime.ManagedRuntime<BotServices, unknown>;

/** The current action context: one transaction per action, notifications after its commit. */
export interface BotActions {
  run<A, E>(effect: Effect.Effect<A, E, BotServices>, options?: Effect.RunOptions): Promise<A>;
  /** A tool call that writes on a worker: admitted once, its result saved with the call (docs/bots.md). */
  workerAction<P, A>(
    owner: string,
    turn: BotTurn,
    call: StoredCall,
    admit: () => Promise<P>,
    perform: (plan: P, commit: (write: () => Promise<A>) => Promise<A>) => Promise<A>,
  ): Promise<A>;
}

/** A send that the thread's audience admits only in a narrower form. */
export type BotThreadAccess =
  | { readonly projectControl: true }
  | { readonly restrictedThread: { readonly id: string; readonly title: string } }
  | { readonly questionId: string }
  | undefined;

/** An admitted workspace change: the worker validates the path before the change is saved. */
export interface WorkspacePlan {
  readonly workerId: string;
  readonly path: string;
  save(rootPath: string): Promise<ui.Workspace>;
}

/** Gateway operations the platform tools use. Each one keeps the owner scoping of its UI counterpart. */
export interface BotPlatformHost {
  readonly userId: string;
  readonly runtime: BotDatabaseRuntime;
  readonly messengerTransport?: MessengerTransport | undefined;
  /** The gateway's configured default; the owner's saved limits take precedence (see attachmentLimits). */
  readonly defaultAttachmentLimits?: AttachmentLimits | undefined;
  readonly actions: BotActions;
  readonly batchCall: ConnectorsRuntime["batchCall"];
  readonly bots: Pick<BotsRuntime, "run" | "get" | "list" | "now">;
  readonly messengers: Pick<MessengerRuntime, "run">;
  readonly linkedAgents: Pick<
    LinkedAgents,
    "peer" | "machine" | "overview" | "thread" | "ui" | "botTool" | "snapshot" | "canDecidePermission"
  >;

  attachmentLimits(): Promise<AttachmentLimits>;
  connection(workerId: string): WorkerConnection | undefined;
  draining(): boolean;
  /** This gateway's node ID when it is linked to other computers. */
  localNodeId(): string | undefined;
  /** The current reference of a thread or bot that may have moved to another computer. */
  redirect(kind: MoveKind, id: string): string;
  botAction<A>(turn: BotTurn, call: StoredCall, perform: () => Promise<A>): Promise<A>;

  // Bot access checks shared with the gateway's own bot paths.
  authorizeThreadCall(turn: BotTurn, call: StoredCall, mode?: "prepare" | "execute"): Promise<BotThreadAccess>;
  triggerThreadReads(turn: BotTurn): Promise<boolean>;
  triggerListableSchedules(ids: readonly string[]): Promise<ReadonlySet<string>>;
  currentProjectIds(turn: BotTurn): Promise<readonly string[] | undefined>;
  authorizeProjectCall(turn: BotTurn, call: StoredCall, scope: readonly string[] | undefined): Promise<void>;
  conversationFiles(turn: BotTurn, ids?: readonly string[]): Promise<readonly AttachmentRow[]>;

  // Thread operations on behalf of the bot.
  startBotThread(
    turn: BotTurn,
    call: StoredCall,
    request: ui.CreateThreadRequest,
  ): Promise<{ thread_id: string; turn_id: string | undefined; worker_id: string; thread?: JsonValue }>;
  sendBotThreadMessage(
    turn: BotTurn,
    call: StoredCall,
    threadId: string,
    text: string,
    delivery: string,
  ): Promise<{
    thread_id: string;
    turn_id: string;
    steer_id: string;
    delivery: string;
    worker_id?: string;
    completion?: "unavailable";
  }>;
  updateBotThread(
    turn: BotTurn,
    call: StoredCall,
    request: ui.UpdateThreadRequest,
  ): Promise<{ thread_id: string; title: string; model: string; effort: string }>;
  archiveThread(
    threadId: string,
    archived: boolean,
    reason: ArchiveReason,
    authorize?: AuthorizeArchive,
  ): Promise<void>;
  /** With inherit_parent, the request takes the source thread's checkout (docs/worktrees.md). */
  inheritedWorkspace(
    request: ui.CreateThreadRequest,
    userId: string,
    sourceId: string,
  ): ReturnType<WorktreeService["inheritedWorkspace"]>;

  // The owner's UI operations.
  overview(): Promise<ui.GetOverviewResponse>;
  automationPools(turn: BotTurn): Promise<ui.WorkerPool[]>;
  listProviderInstances(): Promise<ui.ProviderInstance[]>;
  setInstanceWorker(request: ui.SetInstanceWorkerRequest): Promise<ui.ProviderInstance>;
  setInstanceModels(request: ui.SetInstanceModelsRequest): Promise<ui.ProviderInstance>;
  listModels(request: ui.ListModelsRequest): Promise<ui.WorkerModels[]>;
  listDirectory(workerId: string, path: string): Promise<ui.ListDirectoryResponse>;
  listThreads(projectId: string, includeArchived?: boolean): Promise<ui.Thread[]>;
  getThread(threadId: string): Promise<ui.Thread>;
  updateThread(request: ui.UpdateThreadRequest, source?: "owner" | "delegated"): Promise<ui.Thread>;
  deleteThread(threadId: string): Promise<string[]>;
  interrupt(threadId: string): Promise<void>;
  cancelDelegation(turn: BotTurn, call: StoredCall): Promise<DelegationStopResult>;
  regenerateTitle(threadId: string): Promise<void>;
  setGoal(request: ui.SetGoalRequest): Promise<ui.Goal>;
  stopBackgroundTask(request: ui.StopBackgroundTaskRequest): Promise<void>;
  answerInteraction(request: ui.AnswerInteractionRequest, bot?: InteractionBotAnswerer): Promise<ui.Interaction>;
  settings(): Promise<ui.GetSettingsResponse>;
  updateUserSettings(
    request: ui.UpdateUserSettingsRequest,
    options?: { readonly receipt?: SettingsReceipt; readonly appearancePreference?: AppearancePreferencePatch },
  ): Promise<ui.UserSettings>;
  updateProjectSettings(request: ui.UpdateProjectSettingsRequest, signal?: AbortSignal): Promise<ui.ProjectSettings>;
  listSchedules(request: ui.ListSchedulesRequest): Promise<ui.Schedule[]>;
  createSchedule(request: ui.CreateScheduleRequest, author?: "owner" | "bot"): Promise<ui.Schedule>;
  updateSchedule(request: ui.UpdateScheduleRequest, author?: "owner" | "bot"): Promise<ui.Schedule>;
  setScheduleStatus(request: ui.SetScheduleStatusRequest): Promise<ui.Schedule>;
  createBotGroup(input: {
    name: string;
    members: readonly string[];
    requestId: string;
  }): Promise<{ group_id: string; name: string; member_count: number }>;
  createProject(name: string): Promise<ui.Project>;
  renameProject(projectId: string, name: string): Promise<ui.Project>;
  archiveProject(projectId: string): Promise<void>;
  updateWorkspace(request: ui.UpdateWorkspaceRequest): Promise<ui.Workspace>;
  removeWorkspace(workspaceId: string): Promise<void>;
  planWorkspaceCreation(request: ui.CreateWorkspaceRequest): Promise<WorkspacePlan>;
  planWorkspaceUpdate(request: ui.UpdateWorkspaceRequest, path: string): Promise<WorkspacePlan>;
  validateWorkspaceDirectory(workerId: string, path: string): Promise<string>;
  uploadAttachment(name: string, data: Uint8Array): Promise<ui.Attachment>;
}
