import type { ui } from "@canopy/contracts";
import { supportsSessionFork } from "@canopy/domain/harnesses";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import { getContext, setContext } from "svelte";
import { isFinishedGoal, takesGoals } from "#lib/features/goals/goals.ts";
import type { ThreadSchedulePreset } from "#lib/features/schedules/schedules.ts";
import type { ThreadWorkspace } from "#lib/features/workspace/thread-workspace.svelte.ts";
import { forkFrom, lastForkPoint } from "./fork.svelte.ts";
import { useThreadDirectory } from "./thread-directory.ts";
import { canGenerateTitle } from "./title-actions.ts";
import { requestThreadInterrupt, type ThreadCommandContext } from "./thread-commands.ts";
import type { ThreadState } from "./thread-state.svelte.ts";
import type { ThreadTree } from "./thread-tree.ts";

const key = Symbol("thread-page-actions");
export const useThreadPageActions = () => getContext<ThreadPageActions | undefined>(key);

/** The thread page as its actions read it, live. */
export interface ThreadPageActionsHost {
  readonly threadId: () => string;
  readonly thread: () => ui.Thread | undefined;
  readonly tree: () => ThreadTree | undefined;
  readonly view: () => ThreadState;
  /** Why the thread's computer is away (read-only meanwhile). */
  readonly away: () => string | undefined;
  readonly worktreeRemoved: () => boolean;
  readonly closed: () => boolean;
  readonly working: () => boolean;
  readonly textGeneration: () => Parameters<typeof canGenerateTitle>[1];
  readonly workspace: ThreadWorkspace;
}

/**
 * What can be done with an open thread from its menu, panels and the command palette: branch, fork, schedule,
 * goals, model and permissions, and the dialogs those open. Create once per thread page.
 */
export class ThreadPageActions {
  readonly #host: ThreadPageActionsHost;
  readonly #directory = useThreadDirectory();

  worktreeDialog = $state(false);
  scheduling = $state<{ threadId: string; preset: ThreadSchedulePreset | undefined }>();
  modelOpen = $state(false);
  permissionsOpen = $state(false);
  goalOpen = $state(false);
  searchOpen = $state(false);

  constructor(host: ThreadPageActionsHost) {
    this.#host = host;
    setContext(key, this);
  }

  /** Repeating the original message would miss an owner's later corrections during this turn. */
  canReuseMessage(turnId: string) {
    const view = this.#host.view();

    return (
      view.thread?.id === this.#host.threadId() &&
      view.connection === "live" &&
      !view.pending.length &&
      !view.secrets.some((request) => request.status === "pending") &&
      !view.steers.some((steer) => steer.turnId === turnId && steer.status === "delivered")
    );
  }

  readonly canBranch = $derived.by(() => {
    const { away, worktreeRemoved, tree, thread } = this.#host;

    return !away() && !worktreeRemoved() && Boolean(tree() && thread() && thread()?.status !== "archived");
  });

  // "Fork thread" forks after the latest ended turn; "Fork from here" (TurnDetails) after the one it is under.
  readonly canFork = $derived.by(() => {
    if (this.#host.away() || this.#host.worktreeRemoved()) return false;
    const thread = this.#host.thread();

    return thread?.runtime === "worker" && supportsSessionFork(thread.provider) && thread.status !== "creating";
  });

  readonly forkPoint = $derived.by(() => {
    const view = this.#host.view();

    return this.canFork ? lastForkPoint(view.ownTurns, view.inheritedTurns) : undefined;
  });

  readonly canSchedule = $derived.by(() => {
    const { worktreeRemoved, thread } = this.#host;

    return !worktreeRemoved() && Boolean(thread() && thread()?.status !== "archived" && thread()?.status !== "failed");
  });

  // A gateway thread has no harness goals: no goal controls at all.
  readonly goalsHere = $derived.by(() => {
    const thread = this.#host.thread();

    return Boolean(thread && takesGoals(thread));
  });

  readonly canGoal = $derived.by(() => {
    const thread = this.#host.thread();

    return Boolean(thread && this.goalsHere && !this.#host.closed() && thread.status !== "creating");
  });

  readonly openGoal = $derived.by(() => {
    const { goal } = this.#host.view();

    return goal && !isFinishedGoal(goal.status) ? goal : undefined;
  });

  /** A dialog opened from the narrow overlay panel replaces it. */
  #closeNarrowPanel() {
    if (!this.#host.workspace.wide) this.#host.workspace.panelOpen = false;
  }

  manageWorktree = () => {
    this.#closeNarrowPanel();
    this.worktreeDialog = true;
  };

  openSchedule = () => this.prepareSchedule();

  prepareSchedule(preset?: ThreadSchedulePreset) {
    this.#closeNarrowPanel();
    this.scheduling = { threadId: this.#host.threadId(), preset };
  }

  setGoalLater = () => {
    this.#closeNarrowPanel();
    this.goalOpen = true;
  };

  openSide = () => {
    const tree = this.#host.tree();

    if (!tree) return;
    void goto(`/threads/${encodeURIComponent(tree.main.id)}/new-side-thread`);
  };

  forkThread = () => this.forkPoint && forkFrom(this.#directory, this.forkPoint.id);
  toggleFiles = () => this.#host.workspace.showPanel("files");
  stop = () => requestThreadInterrupt(this.#host.thread()?.id);

  /** The thread's actions in the command palette (the same as its menu, plus Interrupt while it works). */
  commandContext(): ThreadCommandContext {
    return commandContext(this, this.#host);
  }
}

function commandContext(actions: ThreadPageActions, host: ThreadPageActionsHost): ThreadCommandContext {
  return {
    get working() {
      return host.working();
    },
    get canBranch() {
      return actions.canBranch;
    },
    get canFork() {
      return Boolean(actions.forkPoint);
    },
    get canGenerateTitle() {
      const thread = host.thread();

      return !!thread && canGenerateTitle(thread, host.textGeneration());
    },
    get canSchedule() {
      return actions.canSchedule;
    },
    get closed() {
      return host.closed();
    },
    get goalsHere() {
      return actions.goalsHere;
    },
    get canGoal() {
      return actions.canGoal;
    },
    get goalOpen() {
      return Boolean(actions.openGoal);
    },
    stop: actions.stop,
    openSide: actions.openSide,
    fork: actions.forkThread,
    openSchedule: actions.openSchedule,
    openModel: () => (actions.modelOpen = true),
    openPermissions: () => (actions.permissionsOpen = true),
    setGoal: actions.setGoalLater,
    togglePanel: () => host.workspace.toggleSummary(),
    toggleFiles: actions.toggleFiles,
    link: () => page.url.href,
  };
}
