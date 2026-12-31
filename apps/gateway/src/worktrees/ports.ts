import type { GitHubAccounts } from "../github/index.ts";
import type { CloneProgress, CommandResult, Provider, QueryProgress, ui } from "@canopy/contracts";
import type { Effect } from "effect";
import { GatewayStore, type AgentBusStore, type ThreadRow } from "../store/index.ts";
import type { StoreDatabase } from "../store/transaction.ts";
import type { CommandInit, WorkerConnection } from "../worker-link/index.ts";

/**
 * What the worktrees service needs from its gateway (docs/architecture.md, "Usługi domenowe"). The gateway core
 * implements it in core-composition.ts; nothing in worktrees/ imports core/ (canopy/no-core-imports).
 */

/** The repositories worktree effects use. */
export type WorktreeServices = GatewayStore | AgentBusStore | StoreDatabase;

/** The current action context: one transaction per action, notifications after its commit. */
export interface WorktreeActions {
  run<A, E>(effect: Effect.Effect<A, E, WorktreeServices>): Promise<A>;
  transaction<A>(perform: () => Promise<A>): Promise<A>;
  /** Queue `action` after the current transaction commits; false outside a transaction. */
  defer(action: () => void | Promise<void>): boolean;
}

export interface WorkerQueryOptions {
  commandId?: string;
  requiredCapability?: string;
  signal?: AbortSignal | undefined;
  progress?: (progress: CloneProgress) => void;
  queryProgress?: (progress: QueryProgress) => void;
}

/** The steps of a new worktree that the thread creation progress shows. */
export type WorktreeProgress = (
  step: "check_workspace" | "fetch_remote" | "create_worktree",
  status: "running" | "completed" | "skipped",
  detail?: string,
) => void;

/** A model check scope of a thread that does not exist yet. */
export interface WorktreeModelScope {
  workspaceId: string;
  provider: Provider;
  profileId: string;
}

export interface WorktreeHost {
  readonly userId: string;
  readonly actions: WorktreeActions;
  readonly github: GitHubAccounts;
  readonly refsTimeoutMs?: number | undefined;
  log(message: string): void;

  /** The worker's link, open or not. */
  connection(workerId: string): WorkerConnection | undefined;
  /** A command sent directly to an online worker; offline is Unavailable, a refusal a WorkerQueryError. */
  workerQuery(
    workerId: string,
    kind: CommandInit,
    timeoutMs: number,
    options?: WorkerQueryOptions,
  ): Promise<CommandResult>;
  /** The owner's workers as the UI lists them. */
  workers(): Promise<ui.Worker[]>;

  broadcastThread(threadId: string): Promise<void>;
  broadcastTurn(threadId: string, turnId: string): Promise<void>;
  publishThread(threadId: string, update: ui.ThreadUpdate): void;
  /** Start the thread's queued work when it is free. */
  pump(threadId: string): Promise<void>;
  /** The thread's checkout changed: look for its pull request again. */
  detectGitHub(threadId: string): void;
  uiThread(row: ThreadRow): ui.Thread;

  /** Text from the owner's text-generation model, with the threads module version it was admitted under. */
  generateText(thread: ThreadRow, prompt: () => string): Promise<{ text: string; version: bigint }>;
  /** Apply a generated result only while the threads module still has that version. */
  withGenerationVersion<T>(version: bigint, use: () => T): Promise<T>;

  /** Canopy's own write into a checkout, fenced while a thread move reads it. */
  admitCheckoutWrite<A>(workerId: string, cwd: string, work: () => Promise<A>): Promise<A>;
  /** A connector confirms the branch's pull request was merged at `head`. */
  connectorMerged(
    owner: string,
    projectId: string,
    workerId: string,
    repository: string,
    branch: string,
    head: string,
    signal?: AbortSignal,
  ): Promise<boolean>;

  requireThreadModule(): Promise<void>;
  requireProjectAgentRoles(projectId: string): Promise<void>;
  checkProvider(request: ui.CreateThreadRequest): Promise<void>;
  checkModel(where: WorktreeModelScope, model: string, effort: string, serviceTier: string): Promise<void>;
  assertAgentToolPolicy(
    workerId: string | null,
    provider: Provider,
    policy: ui.ProjectAgentToolPolicy | undefined,
  ): void;
  /** Deliver a committed thread's start command. */
  startThread(row: ThreadRow): Promise<void>;
}

/** A gateway store operation in the current action context. */
export function storeRun<A, E>(
  host: Pick<WorktreeHost, "actions">,
  use: (store: GatewayStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return host.actions.run(GatewayStore.use(use));
}
