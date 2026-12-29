import type { IconName } from "../design/icon-names.ts";

export interface Look {
  readonly doing: string;
  readonly done: string;
  /** What it tried, for a refused call ("Tried to close"). */
  readonly tried: string;
  readonly icon: IconName;
}

function previewLook(view: string): Look {
  return { doing: `Requesting a ${view}`, done: `Requested a ${view}`, tried: `request a ${view}`, icon: "eye" };
}

function listing(subject: string, icon: IconName): Look {
  return { doing: `Listing ${subject}`, done: `Listed ${subject}`, tried: `list ${subject}`, icon };
}

export const BUS_TOOL_LOOKS = new Map<string, Look>(
  Object.entries({
    propose_plugin: {
      doing: "Preparing a plugin proposal",
      done: "Proposed a plugin",
      tried: "propose a plugin",
      icon: "archive-box",
    },
    request_secret: {
      doing: "Asking for a secret",
      done: "Asked for a secret",
      tried: "ask for a secret",
      icon: "lock-closed",
    },
    spawn_thread: {
      doing: "Starting a subagent",
      done: "Started a subagent",
      tried: "start a subagent",
      icon: "sparkles",
    },
    start_thread: {
      doing: "Starting a thread",
      done: "Started a thread",
      tried: "start a thread",
      icon: "chat-bubble-left",
    },
    switch_worktree: {
      doing: "Switching worktree",
      done: "Switched worktree",
      tried: "switch worktree",
      icon: "git-branch",
    },
    message_delegating_bot: {
      doing: "Messaging the delegating bot",
      done: "Messaged the delegating bot",
      tried: "message the delegating bot",
      icon: "paper-airplane",
    },
    send_message: {
      doing: "Sending a message to",
      done: "Sent a message to",
      tried: "send a message to",
      icon: "paper-airplane",
    },
    wait_threads: { doing: "Waiting for", done: "Waited for", tried: "wait for", icon: "clock" },
    get_thread: { doing: "Checking", done: "Checked", tried: "check", icon: "signal" },
    read_thread: { doing: "Reading", done: "Read", tried: "read", icon: "document-text" },
    list_threads: listing("subagents", "queue-list"),
    interrupt_thread: { doing: "Interrupting", done: "Interrupted", tried: "interrupt", icon: "stop" },
    close_thread: { doing: "Closing", done: "Closed", tried: "close", icon: "archive-box" },
    list_interactions: {
      doing: "Checking pending questions",
      done: "Checked pending questions",
      tried: "check pending questions",
      icon: "question-mark-circle",
    },
    answer_interaction: {
      doing: "Answering for a side thread",
      done: "Answered for a side thread",
      tried: "answer for a side thread",
      icon: "hand-raised",
    },
    list_agents: listing("agents", "user-group"),
    schedule_wakeup: {
      doing: "Scheduling a wake-up",
      done: "Scheduled a wake-up",
      tried: "schedule a wake-up",
      icon: "clock",
    },
    schedule_recurring: {
      doing: "Scheduling a recurring run",
      done: "Scheduled a recurring run",
      tried: "schedule a recurring run",
      icon: "arrow-path-rounded-square",
    },
    list_schedules: listing("schedules", "calendar-days"),
    cancel_schedule: {
      doing: "Cancelling a schedule",
      done: "Cancelled a schedule",
      tried: "cancel a schedule",
      icon: "calendar-days",
    },
    watch_pr_checks: {
      doing: "Starting to watch CI checks",
      done: "Watching CI checks",
      tried: "watch CI checks",
      icon: "eye",
    },
    link_pull_request: {
      doing: "Linking a pull request",
      done: "Linked a pull request",
      tried: "link a pull request",
      icon: "link",
    },
    list_pr_watches: listing("CI check watches", "eye"),
    update_tasks: {
      doing: "Updating the task list",
      done: "Updated the task list",
      tried: "update the task list",
      icon: "queue-list",
    },
    show_model: previewLook("3D view"),
    show_timeline: previewLook("Creative preview"),
    cancel_pr_watch: {
      doing: "Stopping a CI check watch",
      done: "Stopped a CI check watch",
      tried: "stop a CI check watch",
      icon: "eye-slash",
    },
    create_watchdog: {
      doing: "Starting a process watchdog",
      done: "Started a process watchdog",
      tried: "start a process watchdog",
      icon: "eye",
    },
    list_watchdogs: listing("process watchdogs", "eye"),
    cancel_watchdog: {
      doing: "Stopping a process watchdog",
      done: "Stopped a process watchdog",
      tried: "stop a process watchdog",
      icon: "eye-slash",
    },
  } satisfies Record<string, Look>),
);
