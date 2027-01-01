/** Increase only for a breaking WorkerLink contract; additive fields do not need a bump. */
export const WORKER_LINK_PROTOCOL = 1;

/**
 * EventAck credit of one WorkerLink: unacknowledged transcript events the worker may have in flight. An event is
 * charged its encoded length, at most the per-thread byte credit. Gateways size their inbox for the whole credit, so
 * raise a value only after gateways that admit it; an older gateway falls back to backpressure.
 */
export const EVENT_CREDIT = { events: 1000, bytes: 16 * 1024 * 1024 } as const;
export const THREAD_EVENT_CREDIT = { events: 250, bytes: 4 * 1024 * 1024 } as const;

/** Native Antigravity ACP threads and skill destinations. */
export const ANTIGRAVITY_ACP_CAPABILITY = "antigravity_acp_v1";

/** Per-instance ACP commands and owner-operated registry installation. */
export const ACP_THREADS_CAPABILITY = "generic_acp_v1";

/** Mid-turn steering for Antigravity and steering-capable ACP agents. */
export const ACP_STEER_CAPABILITY = "acp_steer_v1";

/** Exact-version updates for Canopy-managed automation tools. */
export const AGENT_TOOL_UPDATES_CAPABILITY = "agent_tool_updates_v1";

/** Worker-scoped updates for configured ACP tools and the native Antigravity CLI. */
export const ACP_CLI_UPDATES_CAPABILITY = "cli_acp_updates_v1";

/** Read the files of a selected device skill for library review. */
export const AGENT_LOCAL_SKILL_IMPORT_CAPABILITY = "agent_local_skill_import_v1";

/** Explicitly preview a device folder blocking an existing library assignment. */
export const AGENT_CONFLICT_SKILL_IMPORT_CAPABILITY = "agent_conflict_skill_import_v1";

/** Owner-operated skill installer PTY and artifact collection. */
export const SKILL_INSTALLER_CAPABILITY = "skill_installer_pty_v1";

/** Owner-requested, durable conversation replacement with a preserved source session. */
export const THREAD_REWIND_CAPABILITY = "thread_rewind_v1";
export const THREAD_REWIND_BEFORE_CAPABILITY = "thread_rewind_before_v1";

/** Owner-requested permission and sandbox changes on the exact running Claude turn. */
export const CLAUDE_LIVE_PERMISSIONS_CAPABILITY = "claude_live_permissions_v1";

/** Claude configuration policy and independent login, configuration, session, and private homes. */
export const CLAUDE_USER_CONFIGURATION_CAPABILITY = "claude_user_configuration_v1";

/** Native Codex instances can run in the device's existing CLI home. */
export const CODEX_CLI_HOME_CAPABILITY = "codex_cli_home_v1";
export const PROVIDER_SETTINGS_CAPABILITY = "provider_settings_v1";

/** Harness commands honor execution speed, including an explicit reset to Standard. */
export const SERVICE_TIERS_CAPABILITY = "service_tiers_v1";

/** Recheck the installed CLI before a queued update and skip equal or newer versions. */
export const CLI_INSTALL_UPGRADE_ONLY_CAPABILITY = "cli_install_upgrade_only";

/** Protocol 0 (before negotiation) is deliberately incompatible. Recovery uses UpdateService. */
export const MIN_WORKER_LINK_PROTOCOL = 1;

/** Additive WorkerLink capability: write and verify attachments before invoking a running turn's steer. */
export const STEER_ATTACHMENTS_CAPABILITY = "steer_attachments_v1";

/** Fetch files accompanying native questions and ask_user/get_answers before returning an answer. */
export const QUESTION_ATTACHMENTS_CAPABILITY = "question_attachments_v1";

/** Receive automatic advisor findings separately from the turn request. */
export const ADVISOR_REVIEW_DELIVERY_CAPABILITY = "advisor_review_delivery_v1";

/** Connector tool results can carry scoped attachment references. */
export const AGENT_TOOL_ATTACHMENTS_CAPABILITY = "agent_tool_attachments_v1";

/** Recover older bot context with source-scoped attachment reads and native session invalidation. */
export const BOT_CONVERSATION_RECOVERY_CAPABILITY = "bot_conversation_recovery_v1";

/** Run project room assignments with an isolated home, history and tool catalog. */
export const BOT_PROJECT_ROOMS_CAPABILITY = "bot_project_rooms_v1";

/** Run an isolated group assignment without a project binding. */
export const BOT_ROOMS_CAPABILITY = "bot_rooms_v2";

/** Accept the owner-directed add_group_members tool in an isolated group assignment. */
export const BOT_ROOM_MEMBERS_CAPABILITY = "bot_room_members_v1";

/** Accept the request_room_reply tool for bounded bot-to-bot replies in a group discussion. */
export const BOT_ROOM_REPLIES_CAPABILITY = "bot_room_replies_v1";

/** Resume a private vault decision without replacing the provider session or exposing withheld tools. */
export const BOT_VAULT_RESUME_CAPABILITY = "bot_vault_resume_v1";

/** Invalidate native bot sessions after reading scoped operation receipts. */
export const BOT_OPERATION_RECOVERY_CAPABILITY = "bot_operation_recovery_v1";

/** Automatic Desktop Preview captures the window targeted by the thread. */
export const AGENT_PREVIEW_FOLLOW_CAPABILITY = "agent_preview_follow_window_v1";

/** Preview images and the watch's ACK/input use a separate HTTP/2 session. */
export const AGENT_PREVIEW_STREAM_CAPABILITY = "agent_preview_stream_v1";

/** Exclusive browser control via the owner’s live Preview. */
export const AGENT_BROWSER_HANDOFF_CAPABILITY = "agent_browser_handoff_v3";

/** Worker-managed command and PID process watchdogs with stdout/exit wake-ups. */
export const PROCESS_WATCHDOGS_CAPABILITY = "process_watchdogs_v1";

/** Deliver the mask key to an authorized browser takeover. */
export const AGENT_BROWSER_MASKS_CAPABILITY = "agent_browser_masks_v1";

/** Admitted snapshots can resume a previously returned browser on the same document. */
export const AGENT_BROWSER_RESUME_CAPABILITY = "agent_browser_resume_v1";

/** Owner-confirmed replacement of a blocked private browser without archiving its thread. */
export const AGENT_BROWSER_RESET_CAPABILITY = "agent_browser_reset_v1";

/** The worker reports when an admitted local automation MCP call settles on its original link. */
export const LOCAL_AUTOMATION_COMPLETION_CAPABILITY = "local_automation_completion_v1";

/** Desktop authorizations bind background operations to the observed macOS lock state. */
export const DESKTOP_LOCKED_USE_CAPABILITY = "desktop_locked_use_v1";

/** Private bot replies can reserve and release isolated Browser and Device sessions. */
export const BOT_AUTOMATION_CAPABILITY = "bot_automation_v1";

/** Owner-approved Desktop calls from a thread on another worker. */
export const REMOTE_DESKTOP_CAPABILITY = "remote_desktop_v1";

/** A worker supports the extended Desktop MCP both as a thread host and as the target. */
export const REMOTE_DESKTOP_MCP_CAPABILITY = "remote_desktop_mcp_v1";

/** Project-scoped device sharing, remote reservations and bounded app artifact transfers. */
export const REMOTE_DEVICE_CAPABILITY = "remote_device_v1";

/** On-demand checkout summary and owner-requested safe origin fast-forward. */
export const GIT_STATUS_CAPABILITY = "git_status_v1";

/** Explicit owner action in an idle thread's checkout; no automatic stash or force. */
export const GIT_BRANCH_SWITCH_CAPABILITY = "git_branch_switch_v1";

/** Explicit consent to save and restore dirty checkout contents. */
export const GIT_BRANCH_STASH_CAPABILITY = "git_branch_stash_v1";
export const WORKSPACE_BRANCH_SWITCH_CAPABILITY = "workspace_branch_switch_v1";

/** Rebind a thread to a worktree and resume its next provider turn in the new directory. */
export const THREAD_WORKTREE_SWITCH_CAPABILITY = "thread_worktree_switch_v1";

/** Explicit owner action: open a thread's directory in the worker computer's file manager. */
export const REVEAL_PATH_CAPABILITY = "reveal_path";

/** Bounded transient workspace file transfers, negotiated without breaking protocol 1. Batched, resumable frames. */
export const WORKSPACE_COPY_CAPABILITY = "workspace_copy_batch_v3";

/** Moving a thread with its harness session and working tree changes to another worker (docs/thread-transfers.md). */
export const THREAD_TRANSFER_CAPABILITY = "thread_transfer_v1";

/** Change an individual thread's executor on the same worker, between turns. */
export const THREAD_PROVIDER_SWITCH_CAPABILITY = "thread_provider_switch_v1";

export const PROJECT_AGENT_TOOL_POLICY_CAPABILITY = "project_agent_tool_policy_v1";

/** The single-chunk transfer that older gateways still drive; workers keep announcing it. */
export const WORKSPACE_COPY_LEGACY_CAPABILITY = "workspace_copy_scope_v2";

/** Explicit owner actions on a thread's files: read, write, delete, open in the default app. */
export const THREAD_FILES_CAPABILITY = "thread_files_v1";

/** Project-checkout agent definitions and owner-scoped editing on an online computer. */
export const PROJECT_AGENT_ROLES_CAPABILITY = "project_agent_roles_v1";

/** Paged original Markdown for adopting pre-upgrade project roles. */
export const PROJECT_AGENT_ROLE_DOCUMENTS_CAPABILITY = "project_agent_role_documents_v1";

/** Explicit local desktop action: select a thread file in the native file manager. */
export const THREAD_FILE_REVEAL_CAPABILITY = "thread_file_reveal_v1";

/** Home-workspace name resolution and bounded binary bytes for file previews. */
export const THREAD_FILE_PREVIEW_CAPABILITY = "thread_file_preview_v1";

export const THREAD_EXACT_FILE_PATH_CAPABILITY = "thread_exact_file_path_v1";

/** Explicit Creative edits on the live link, separate from preview reads. */
export const CREATIVE_EDIT_CAPABILITY = "creative_edit_v1";

export const THREAD_FILE_DOWNLOAD_CAPABILITY = "thread_file_download_v1";

/** Bounded, nonrecursive cwd/worktree enumeration; additive to WorkerLink protocol 1. */
export const THREAD_DIFF_CAPABILITY = "thread_diff_v1";

export const THREAD_DIRECTORY_CAPABILITY = "thread_directory_v1";
export const THREAD_FILE_HIGHLIGHT_CAPABILITY = "thread_file_highlight_v1";
export const THREAD_FILES_WATCH_CAPABILITY = "thread_files_watch_v1";

/** Durable image replies, with bounded thread-scoped exports; additive to protocol 1. */
export const THREAD_IMAGE_REPLIES_CAPABILITY = "thread_image_replies_v1";

/** The existing workspace export command accepts the full configurable attachment size. */
export const THREAD_FILE_EXPORT_CAPABILITY = "thread_file_export_v1";

/** Interactive visuals: render_visual on the worker, GetVisual and the visual item on gateways and clients. */
export const THREAD_VISUALS_CAPABILITY = "thread_visuals_v1";
export const THREAD_HTML_CAPABILITY = "thread_html_v1";

/** Transient Git clone progress and cancellation; additive to WorkerLink protocol 1. */
export const CLONE_PROGRESS_CAPABILITY = "git_clone_progress_v1";

/** Ephemeral checkout/ref/remote identities and bounded local ancestry checks. */
export const GIT_PR_CONTEXT_CAPABILITY = "git_pr_context_v1";

/** Frozen canopy.update.v1; never bump this for WorkerLink or application releases. */
export const UPDATE_PROTOCOL = 1;

/** Independent, additive-only canopy.link.v1 computer control channel. */
export const COMPUTER_LINK_PROTOCOL = 1;
export const MIN_COMPUTER_LINK_PROTOCOL = 1;

/** Bundled desktop BFF ↔ remote UI API. Build versions do not affect compatibility. */
export const DESKTOP_CLIENT_PROTOCOL = 1;
export const MIN_DESKTOP_CLIENT_PROTOCOL = 1;

export function workerLinkCompatible(min: number, max: number): boolean {
  return (
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min > 0 &&
    max >= min &&
    max >= MIN_WORKER_LINK_PROTOCOL &&
    min <= WORKER_LINK_PROTOCOL
  );
}

/** Tool-free, journaled finish checks under a source-specific visibility and time fence. */
export const FINISH_CHECK_CAPABILITY = "finish_check_v1";

/** Ephemeral WebRTC signaling with Codex app-server. */
export const CODEX_VOICE_CAPABILITY = "codex_voice_v1";

export const DISCORD_VOICE_CAPABILITY = "discord_voice_v1";

/** First connection after journal recovery, before this worker process has accepted commands. */
export const WORKER_COLD_START = "worker_cold_start_v1";

export const DOCKER_POOL_CAPABILITY = "docker_pool_host_v1";
export const DOCKER_POOL_TAILSCALE_CAPABILITY = "docker_pool_tailscale_v1";

/** Restricted runtime for browser tasks delegated by a bot. */
export const BROWSER_ONLY_CAPABILITY = "browser_only_v3";
