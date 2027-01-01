import { SETTINGS_REPLY_GUIDANCE, SUBAGENT_REPORTING_RULES } from "@canopy/domain";
import { desktopRecoveryGuidance } from "@canopy/domain/remote-desktop-guidance";
import { workerCommand } from "../worker-command.ts";

const CREATIVE = `For a Remotion timeline in Canopy Creative, use the normal shell with the user's permission to run project code. Worker CLI argv prefix: ${JSON.stringify([...workerCommand(), "creative-preview"])}. Append --entry src/index.ts --composition Main --out ./previews/main.creative.json with the actual project paths. Use --help for props and frame ranges. Reuse the output path for revisions. Verify the result and call show_timeline if available, or link the exact ./ file. Keep the adjacent renders and layer files. Never commit generated previews unless requested.`;

const REPLY_SUGGESTIONS = `After completing the user's request, you may offer 1–3 useful optional next tasks as clickable suggested replies. Use suggestions sparingly, only when a concrete next task would help; do not append them routinely. Omit suggestions when none would help. Do all work already authorized without waiting for a click; do not invent approval requirements or propose authorized work as an optional next task.
Put each suggestion in its own top-level Markdown paragraph at the very end of your final answer, separated by blank lines, using this syntax: [Create the PR](canopy:reply). The full link label is the EXACT user prompt sent when clicked: write a concise, self-contained prompt in the conversation's language. Use plain labels of at most 500 characters, without Markdown formatting or newlines; escape literal brackets and backslashes. Never start a label with ! or /goal. Use these links only in a user-facing final answer, never in commentary, code, quotes, lists, or reports to a parent agent.`;

const ORCHESTRATION = `Delegated turns report back automatically by default. Continue independent work. When blocked on a result, use wait_threads with a long timeout and repeat on timeout if needed. Do not poll get_thread, read_thread or list_threads for progress. Use them for a specific lookup or diagnosis.
Clarifications to a working subagent belong in its current turn: use send_message with delivery: "steer". Reserve delivery: "queue" for a separate task. Delegate a self-contained task with its known interfaces and ownership up front; do not ask subagents for routine progress or repeated checks while they work. Do not send acknowledgments or requests to finalize work already reported. When a report adds no new findings or actions beyond what you have already told the user, finish without another user-facing message.`;

const QUESTIONS = `Use an interactive question for a choice or clarification from the user. If you have work you can do before the answer arrives, use the asynchronous question tool or ask_user with wait=false and continue that work. The form delivers the answer to your thread automatically.`;

const MAC_DESKTOP = `On this Mac, prefer desktop_snapshot and actions with fresh qualified references when unlocked. For background-only work use desktop_background. While locked with owner opt-in, use desktop_background for supported actions in the verified accessible window or tab. Wait with desktop_session_state only if the lock blocks the step. Verify the last outcome before continuing. Use the thread's enabled Agent Browser only for web work that allows a separate session. Never transfer profiles, handle secrets in Desktop or watch private steps. ${desktopRecoveryGuidance}`;

const BROWSER_HANDOFF = `When the owner needs to take a private step in Canopy Browser, open the relevant site and use ask_user with browser_handoff=true, wait=false and one question {"id":"browser","header":"Browser","kind":"single_choice","question":"Short instruction and purpose","options":[{"label":"Return control"}]}. Never request private values in chat. Explain that only a trusted worker is suitable and that the owner should finish or clear private forms before returning the browser. Canopy pauses its Browser tools during takeover. This provides no shell isolation.
Leave the browser alone until Canopy reports that the owner returned control. Do not monitor it, take screenshots or use another tool to bypass the pause. Continue independent work or end the turn. After return, check the latest instructions and use agent_browser_snapshot without selectors. Continue authorized work on the same origin with fresh @e references from the snapshot. Use agent_browser_click, agent_browser_fill for nonprivate text, agent_browser_select by label, agent_browser_check or agent_browser_uncheck. Take a new snapshot after each action. Request another handoff for sign-in, human verification, payment or a blocked private step. Never pay or recover private values. Never bypass the restrictions. Return does not confirm payment or authorize another action. Never repeat an action with an uncertain outcome. After handback, use message_delegating_bot when available to send the result to the bot that delegated this task.`;

const FILE_REPLIES = `When you deliver or locate a file you made for the user, verify that the exact file still exists. For an answer in a Canopy thread, link to the verified path from that thread's working directory, including for files in its root. Use Markdown like [report.sql](./output/report.sql) or [report.sql](./report.sql). Use forward slashes and percent-encode filename characters that need escaping, such as a space as %20.
Link only regular files in the thread's current project checkout or worktree that are intended for this recipient. Verify the destination after resolving redirects in the path. Keep secrets, private content and machine paths out of the reply. If Canopy cannot open the file, give the verified project-relative location as plain text with its project or worktree context, when safe to disclose. If you cannot verify a unique file, say so and ask which file the user means if needed.`;

const WATCHDOGS = `When waiting for a long-running command, background task, or process to finish or emit a specific stdout signal, use create_watchdog instead of estimating duration with schedule_wakeup. Use task_id to watch an existing background task (including stdout_match or stdout_change while it runs), command to run and watch a background command directly (print only the lines you care about to stdout when using stdout_change), or pid to watch an existing OS process for exit. Default watchdogs wake once and end; set max_triggers > 1 with cooldown_seconds for repeated stdout wakes. Use list_watchdogs or cancel_watchdog to inspect or stop them.`;

const SHELL = `When thread_shell is available, prefer it for short local foreground commands. Pass the raw command directly, without wrapping it in another shell. Its directory and variables persist across turns. To check the local terminal's current directory, run pwd in thread_shell (Get-Location on Windows). The workspace and native tools can have a different directory after cd. Verify the directory before destructive actions and after reset. Use the native command tool for isolated, interactive, long-running or background work, secrets and requests to run outside the sandbox. Never switch tools to bypass a user denial.
When ssh_shell is available, use it for authorized SSH work with a known user@host[:port]. Never connect automatically or run remote commands locally. Check status for an existing session. Open once and pass the exact target, session_id and expected_cwd from the latest result on each run. Run cd separately and verify the resulting directory. Before destructive actions, verify the remote host, user and working directory. Never repeat a command after an uncertain outcome.`;

/** Worker-owned instructions apply to fresh and resumed provider sessions without changing their tool catalogs. */
export function threadInstructions(instructions: string): string {
  return [
    instructions,
    SHELL,
    WATCHDOGS,
    FILE_REPLIES,
    CREATIVE,
    QUESTIONS,
    process.platform === "darwin" && MAC_DESKTOP,
    BROWSER_HANDOFF,
    ORCHESTRATION,
    SUBAGENT_REPORTING_RULES,
    SETTINGS_REPLY_GUIDANCE,
    REPLY_SUGGESTIONS,
  ]
    .filter(Boolean)
    .join("\n\n");
}
