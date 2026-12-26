import type { ui } from "@canopy/contracts";
import { discardAgentWorktree, prepareAgentWorkspace } from "./agent-start-worktree.ts";
import {
  inheritedWorkspace,
  nameAutomationBranch,
  prepareScheduledWorkspace,
  prepareSpawnWorkspace,
} from "./automation.ts";
import { nameBranchFromConversation, nameBranchLater } from "./branch-naming.ts";
import { reconcileCheckout } from "./checkout-result.ts";
import { WorktreeCleanupSchedule } from "./cleanup-schedule.ts";
import { continueThreadInWorktree } from "./continue-thread.ts";
import { adoptWorktree, queryWorktrees } from "./discovery.ts";
import { cleanUpFailedWorktree } from "./failed-cleanup.ts";
import { saveGitHeads } from "./heads.ts";
import { cleanupWorktrees, listWorktrees, removeWorktree, revealWorktree } from "./inventory.ts";
import { removeEntry, scanEntry } from "./lifecycle.ts";
import type { WorktreeHost } from "./ports.ts";
import { cleanResearchTrees } from "./research-cleanup.ts";
import { getWorktreeSettings, updateWorktreeSettings } from "./settings-scope.ts";
import { switchAgentWorktree } from "./switch-agent-worktree.ts";
import { ThreadBranches } from "./thread-branches.ts";
import { WorkspaceBranches } from "./workspace-branches.ts";
import { createWorktree, listGitRefs, ownWorkspace, prepareWorkspace, resolveWorkspaceMode } from "./workspace.ts";

/** The arguments of a worktree operation after its host. */
type Args<F> = F extends (host: WorktreeHost, ...args: infer A) => infer _Result ? A : never;

/**
 * Git worktrees of the owner's workspaces (docs/worktrees.md) behind one narrow host port. The gateway core and the
 * API reach worktrees only through this service and the pure helpers exported from index.ts.
 */
export class WorktreeService {
  /** Hourly policy cleanup; started and stopped with the gateway's work loop. */
  readonly cleanup: WorktreeCleanupSchedule;
  readonly threadBranches: ThreadBranches;
  readonly workspaceBranches: WorkspaceBranches;

  constructor(private readonly host: WorktreeHost) {
    this.cleanup = new WorktreeCleanupSchedule(host);
    this.threadBranches = new ThreadBranches(host);
    this.workspaceBranches = new WorkspaceBranches(host);
  }

  // ------------------------------------------------------------------ UI operations

  getWorktreeSettings(request: ui.GetWorktreeSettingsRequest) {
    return getWorktreeSettings(this.host, request);
  }

  updateWorktreeSettings(request: ui.UpdateWorktreeSettingsRequest) {
    return updateWorktreeSettings(this.host, request);
  }

  listGitRefs(request: ui.ListGitRefsRequest) {
    return listGitRefs(this.host, request);
  }

  listWorktrees(request: ui.ListWorktreesRequest) {
    return listWorktrees(this.host, request);
  }

  cleanupWorktrees(request: ui.CleanupWorktreesRequest) {
    return cleanupWorktrees(this.host, request);
  }

  cleanResearchWorktrees(signal: AbortSignal) {
    return cleanResearchTrees(this.host, signal);
  }

  removeWorktree(request: ui.RemoveWorktreeRequest) {
    return removeWorktree(this.host, request);
  }

  revealWorktree(request: ui.RemoveWorktreeRequest) {
    return revealWorktree(this.host, request);
  }

  cleanUpFailedWorktree(request: ui.CleanUpFailedWorktreeRequest, signal: AbortSignal) {
    return cleanUpFailedWorktree(this.host, request, signal);
  }

  continueThread(request: ui.ContinueThreadInWorktreeRequest) {
    return continueThreadInWorktree(this.host, request);
  }

  // ------------------------------------------------------------------ thread placement

  ownWorkspace(...args: Args<typeof ownWorkspace>) {
    return ownWorkspace(this.host, ...args);
  }

  resolveWorkspaceMode(...args: Args<typeof resolveWorkspaceMode>) {
    return resolveWorkspaceMode(this.host, ...args);
  }

  prepareWorkspace(...args: Args<typeof prepareWorkspace>) {
    return prepareWorkspace(this.host, ...args);
  }

  createWorktree(...args: Args<typeof createWorktree>) {
    return createWorktree(this.host, ...args);
  }

  prepareAgentWorkspace(...args: Args<typeof prepareAgentWorkspace>) {
    return prepareAgentWorkspace(this.host, ...args);
  }

  discardAgentWorktree(...args: Args<typeof discardAgentWorktree>) {
    return discardAgentWorktree(this.host, ...args);
  }

  prepareSpawnWorkspace(...args: Args<typeof prepareSpawnWorkspace>) {
    return prepareSpawnWorkspace(this.host, ...args);
  }

  prepareScheduledWorkspace(...args: Args<typeof prepareScheduledWorkspace>) {
    return prepareScheduledWorkspace(this.host, ...args);
  }

  inheritedWorkspace(...args: Args<typeof inheritedWorkspace>) {
    return inheritedWorkspace(this.host, ...args);
  }

  switchAgentWorktree(...args: Args<typeof switchAgentWorktree>) {
    return switchAgentWorktree(this.host, ...args);
  }

  // ------------------------------------------------------------------ branches and checkouts

  nameBranchLater(...args: Args<typeof nameBranchLater>) {
    nameBranchLater(this.host, ...args);
  }

  nameBranchFromConversation(threadId: string) {
    nameBranchFromConversation(this.host, threadId);
  }

  nameAutomationBranch(...args: Args<typeof nameAutomationBranch>) {
    return nameAutomationBranch(this.host, ...args);
  }

  reconcileCheckout(...args: Args<typeof reconcileCheckout>) {
    return reconcileCheckout(this.host, ...args);
  }

  saveGitHeads(...args: Args<typeof saveGitHeads>) {
    return saveGitHeads(this.host, ...args);
  }

  // ------------------------------------------------------------------ imports and thread moves

  queryWorktrees(...args: Args<typeof queryWorktrees>) {
    return queryWorktrees(this.host, ...args);
  }

  adoptWorktree(...args: Args<typeof adoptWorktree>) {
    return adoptWorktree(this.host, ...args);
  }

  scanEntry(...args: Args<typeof scanEntry>) {
    return scanEntry(this.host, ...args);
  }

  removeEntry(...args: Args<typeof removeEntry>) {
    return removeEntry(this.host, ...args);
  }
}
