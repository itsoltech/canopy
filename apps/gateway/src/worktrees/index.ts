/**
 * The worktrees module's public entry point (docs/architecture.md, "Usługi domenowe"). Other gateway modules
 * import worktrees only from here: the service, its host port and the pure helpers that need no host.
 */

export { WorktreeService } from "./service.ts";

export type { WorktreeCleanupSchedule } from "./cleanup-schedule.ts";

export type {
  WorkerQueryOptions,
  WorktreeActions,
  WorktreeHost,
  WorktreeModelScope,
  WorktreeProgress,
  WorktreeServices,
} from "./ports.ts";

export type { PreparedWorkspace } from "./workspace.ts";

export { automationMode, createWorktreeRefusal } from "./automation.ts";

export { refuseRemoteAutomation, refuseRemoteBranchSwitch, refuseRemoteWorktree } from "./remote.ts";

export { settingsProblem, storedSettings } from "./settings.ts";

export { mergeWorktrees } from "./discovery.ts";

export { handoffTurns } from "./continuation-handoff.ts";
