import { IMPORT_DIRECTORIES_CAPABILITY } from "@canopy/domain/import-look";
import { GENERATE_TEXT_IMAGE } from "@canopy/domain/bot-mascot";
import {
  ACP_CLI_UPDATES_CAPABILITY,
  ACP_STEER_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  ADVISOR_REVIEW_DELIVERY_CAPABILITY,
  FINISH_CHECK_CAPABILITY,
  AGENT_CONFLICT_SKILL_IMPORT_CAPABILITY,
  AGENT_LOCAL_SKILL_IMPORT_CAPABILITY,
  AGENT_BROWSER_HANDOFF_CAPABILITY,
  AGENT_BROWSER_MASKS_CAPABILITY,
  AGENT_BROWSER_RESET_CAPABILITY,
  AGENT_BROWSER_RESUME_CAPABILITY,
  BROWSER_ONLY_CAPABILITY,
  AGENT_PREVIEW_FOLLOW_CAPABILITY,
  AGENT_PREVIEW_STREAM_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  DESKTOP_LOCKED_USE_CAPABILITY,
  BOT_AUTOMATION_CAPABILITY,
  REMOTE_DESKTOP_CAPABILITY,
  REMOTE_DESKTOP_MCP_CAPABILITY,
  REMOTE_DEVICE_CAPABILITY,
  AGENT_TOOL_ATTACHMENTS_CAPABILITY,
  QUESTION_ATTACHMENTS_CAPABILITY,
  AGENT_TOOL_UPDATES_CAPABILITY,
  BOT_CONVERSATION_RECOVERY_CAPABILITY,
  BOT_OPERATION_RECOVERY_CAPABILITY,
  BOT_PROJECT_ROOMS_CAPABILITY,
  BOT_ROOMS_CAPABILITY,
  BOT_ROOM_MEMBERS_CAPABILITY,
  BOT_ROOM_REPLIES_CAPABILITY,
  BOT_VAULT_RESUME_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
  SERVICE_TIERS_CAPABILITY,
  CLAUDE_LIVE_PERMISSIONS_CAPABILITY,
  CLAUDE_USER_CONFIGURATION_CAPABILITY,
  CODEX_CLI_HOME_CAPABILITY,
  CODEX_VOICE_CAPABILITY,
  DISCORD_VOICE_CAPABILITY,
  DOCKER_POOL_CAPABILITY,
  DOCKER_POOL_TAILSCALE_CAPABILITY,
  CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
  PROVIDER_SETTINGS_CAPABILITY,
  STEER_ATTACHMENTS_CAPABILITY,
  THREAD_REWIND_BEFORE_CAPABILITY,
  THREAD_WORKTREE_SWITCH_CAPABILITY,
  THREAD_VISUALS_CAPABILITY,
  THREAD_HTML_CAPABILITY,
  THREAD_EXACT_FILE_PATH_CAPABILITY,
  CREATIVE_EDIT_CAPABILITY,
  THREAD_FILE_EXPORT_CAPABILITY,
  THREAD_FILE_DOWNLOAD_CAPABILITY,
  THREAD_FILE_REVEAL_CAPABILITY,
  WORKSPACE_COPY_CAPABILITY,
  THREAD_TRANSFER_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
  PROJECT_AGENT_TOOL_POLICY_CAPABILITY,
  WORKSPACE_COPY_LEGACY_CAPABILITY,
  SKILL_INSTALLER_CAPABILITY,
  PROJECT_AGENT_ROLES_CAPABILITY,
  PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY,
  PROCESS_WATCHDOGS_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { PROJECT_SECRET_LEASES } from "@canopy/domain";
import { PROJECT_LOGINS } from "@canopy/domain/project-logins";
import { WORKTREE_CHECKOUT_DEADLINE } from "@canopy/domain/worktree-timing";
import { SANDBOX_PROFILES_CAPABILITY } from "@canopy/domain/sandbox-profiles";

export const supportsSkillInstaller = (): boolean =>
  (process.platform === "linux" || process.platform === "darwin") &&
  (process.arch === "x64" || process.arch === "arm64");

const automationCapabilities = [
  // agent_tools_v1: owner-scoped Canopy control of the three local automation binaries.
  "agent_tools_v1",
  AGENT_TOOL_UPDATES_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  ...(process.platform === "darwin" ? [DESKTOP_LOCKED_USE_CAPABILITY] : []),
  BOT_AUTOMATION_CAPABILITY,
  REMOTE_DESKTOP_CAPABILITY,
  REMOTE_DESKTOP_MCP_CAPABILITY,
  REMOTE_DEVICE_CAPABILITY,
];

const previewCapabilities = [
  "agent_preview_v1",
  AGENT_BROWSER_HANDOFF_CAPABILITY,
  AGENT_BROWSER_MASKS_CAPABILITY,
  AGENT_BROWSER_RESET_CAPABILITY,
  AGENT_BROWSER_RESUME_CAPABILITY,
  BROWSER_ONLY_CAPABILITY,
  AGENT_PREVIEW_FOLLOW_CAPABILITY,
  AGENT_PREVIEW_STREAM_CAPABILITY,
];

const diagnosticsCapabilities = [
  "diagnostics_logs_v1",
  "diagnostics_trace_v1",
  "diagnostics_v1",
  "worker_diagnostics_v1",
];

interface WorkerCapabilitiesOptions {
  localWorker: boolean;
  fixedRoute?: boolean;
  fullAccess: boolean;
}

/** What this worker announces in Hello. The gateway sends commands only to workers that announce them. */
export function workerCapabilities(options: WorkerCapabilitiesOptions): string[] {
  return [
    // running_turns: the list below is complete, the gateway ends its other running turns of this worker.
    // probe_providers, codex_device_login: provider instances are checked again and sign in from the app;
    // codex_device_login_linked: also an instance that uses the device login (the device's Codex signs in again).
    // attachments: turns may carry files (fetched with FetchBlob into attachments_root).
    // cli_install: provider CLIs are reported (CliToolsReport) and installed on demand (InstallCli).
    // worktrees: git refs and worktrees of workspaces (docs/worktrees.md), under worktrees_root by default.
    // project_sources: new project directories (git init) and clones (InitRepository, CloneRepository).
    ...diagnosticsCapabilities,
    "shell_input_v1",
    PROCESS_WATCHDOGS_CAPABILITY,
    "memory_habits_v1",
    "provider_account_status",
    CLAUDE_USER_CONFIGURATION_CAPABILITY,
    CODEX_CLI_HOME_CAPABILITY,
    CODEX_VOICE_CAPABILITY,
    DISCORD_VOICE_CAPABILITY,
    PROVIDER_SETTINGS_CAPABILITY,
    ANTIGRAVITY_ACP_CAPABILITY,
    ACP_THREADS_CAPABILITY,
    ACP_STEER_CAPABILITY,
    ACP_CLI_UPDATES_CAPABILITY,
    SANDBOX_PROFILES_CAPABILITY,
    "running_turns",
    "thread_lifecycle_v1",
    "thread_storage_cleanup_v1",
    "thread_resource_cleanup_v1",
    "thread_rewind_v1",
    THREAD_REWIND_BEFORE_CAPABILITY,
    CLAUDE_LIVE_PERMISSIONS_CAPABILITY,
    "attachments",
    STEER_ATTACHMENTS_CAPABILITY,
    ADVISOR_REVIEW_DELIVERY_CAPABILITY,
    FINISH_CHECK_CAPABILITY,
    AGENT_TOOL_ATTACHMENTS_CAPABILITY,
    QUESTION_ATTACHMENTS_CAPABILITY,
    BOT_CONVERSATION_RECOVERY_CAPABILITY,
    BOT_OPERATION_RECOVERY_CAPABILITY,
    BOT_PROJECT_ROOMS_CAPABILITY,
    BOT_ROOMS_CAPABILITY,
    BOT_ROOM_MEMBERS_CAPABILITY,
    BOT_ROOM_REPLIES_CAPABILITY,
    BOT_VAULT_RESUME_CAPABILITY,
    "probe_providers",
    "codex_device_login",
    "codex_device_login_linked",
    "provider_cli_auth_v1",
    "generate_text",
    GENERATE_TEXT_IMAGE,
    "cancel_text_generation_v1",
    "bot_harness_v1",
    SERVICE_TIERS_CAPABILITY,
    "bot_conversations_v1",
    "bot_steer_v1",
    "bot_web_v1",
    "bot_workspace_v1",
    "bot_outgoing_files_v1",
    "bot_images_v1",
    "bot_files_v1",
    "thread_secrets",
    PROJECT_SECRET_LEASES,
    PROJECT_LOGINS,
    "cli_install",
    CLI_INSTALL_UPGRADE_ONLY_CAPABILITY,
    ...automationCapabilities,
    ...previewCapabilities,
    // desktop_bundled: the desktop app's own local-mode worker, updated with the app (docs/updates.md).
    ...(options.localWorker ? ["desktop_bundled"] : []),
    // A managed pool relay already restricts this worker to a single pinned TLS route.
    ...(!options.localWorker && !options.fixedRoute ? ["network_route_migration"] : []),
    "agent_environment_v1",
    "agent_skills_v1",
    AGENT_CONFLICT_SKILL_IMPORT_CAPABILITY,
    AGENT_LOCAL_SKILL_IMPORT_CAPABILITY,
    ...(supportsSkillInstaller() ? [SKILL_INSTALLER_CAPABILITY] : []),
    "agent_plugins_v1",
    "worktrees",
    "workspace_origin",
    "workspace_clone_source",
    "worktree_lifecycle",
    "archived_branch_cleanup",
    "git_worktree_discovery",
    "failed_worktree_cleanup_v1",
    // git_heads: the live branch of thread checkouts (GitHeads).
    "git_heads",
    "git_pr_context_v1",
    "git_branch_switch_v1",
    THREAD_WORKTREE_SWITCH_CAPABILITY,
    THREAD_PROVIDER_SWITCH_CAPABILITY,
    PROJECT_AGENT_TOOL_POLICY_CAPABILITY,
    "git_status_v1",
    "git_branch_stash_v1",
    "workspace_branch_switch_v1",
    // reveal_path: RevealPath opens a thread's directory in this computer's file manager.
    "reveal_path",
    // thread_files_v1: read, write, delete and open a thread's files (ReadFile and the others).
    "thread_files_v1",
    PROJECT_AGENT_ROLES_CAPABILITY,
    PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY,
    THREAD_FILE_REVEAL_CAPABILITY,
    "thread_image_replies_v1",
    THREAD_FILE_EXPORT_CAPABILITY,
    "thread_file_preview_v1",
    THREAD_EXACT_FILE_PATH_CAPABILITY,
    CREATIVE_EDIT_CAPABILITY,
    THREAD_FILE_DOWNLOAD_CAPABILITY,
    "thread_directory_v1",
    "thread_diff_v1",
    "thread_file_highlight_v1",
    "thread_files_watch_v1",
    // thread_visuals_v1: render_visual is offered to every harness; the gateway validates and stores it.
    THREAD_VISUALS_CAPABILITY,
    THREAD_HTML_CAPABILITY,
    // provisional_branches: RenameWorktreeBranch.provisional keeps pushed or switched branches.
    "provisional_branches",
    "project_sources",
    "git_clone_progress_v1",
    "worktree_progress_v1",
    WORKTREE_CHECKOUT_DEADLINE,
    "workspace_copy_v1",
    WORKSPACE_COPY_LEGACY_CAPABILITY,
    // workspace_copy_batch_v3: batched frames side by side, resumable staging (docs/workspace-copy.md).
    WORKSPACE_COPY_CAPABILITY,
    // The host speaks the pool protocol. Probe checks the engine and local image separately.
    DOCKER_POOL_CAPABILITY,
    DOCKER_POOL_TAILSCALE_CAPABILITY,
    // thread_transfer_v1: export a thread's session and working tree changes, or adopt them (docs/thread-transfers.md).
    THREAD_TRANSFER_CAPABILITY,
    // cli_import_v1: Settings → Import reads the device's CLI homes on request (docs/import.md).
    "cli_import_v1",
    // cli_import_library_v1: the scan also lists settings and library items, and reads them on request.
    "cli_import_library_v1",
    IMPORT_DIRECTORIES_CAPABILITY,
    // full_access: PERMISSION_MODE_FULL_ACCESS runs unsandboxed; not announced when worker.json turns it off.
    // Both trusted host evaluators and isolated experiments require owner-enabled full access.
    ...(options.fullAccess
      ? ["full_access", "autoresearch_v1", "autoresearch_v2", "autoresearch_files_v1", "autoresearch_cleanup_v1"]
      : []),
  ];
}
