import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
import type { DraftExample } from "./catalog.ts";
import type { GuideHint } from "./guide-steps.ts";
import { shownSuggestion } from "./guide-suggestion.svelte.ts";
import type { Controls } from "./guide-targets.ts";

/** The blank line after the instruction reserves space for the user's material. Only that suffix is optional. */
export function matchesGuideDraft(task: DraftExample, text: string) {
  return task.message === text || (task.message.endsWith("\n\n") && task.message.trimEnd() === text.trimEnd());
}

export function draftHint(task: DraftExample, ready = false) {
  const sample = task.message.trim().includes("\n\n");

  if (ready && task.message.endsWith("\n\n")) return "Review your message, then choose Send to agent.";

  switch (task.id) {
    case "slack-summary":
      return "Replace #launch with your channel. Choose Send to agent for a single summary.";
    case "weekly-summary":
      return "Add a file path if needed. Choose Send to agent to run the report once.";
    case "email":
    case "prepare-meeting":
      return sample
        ? "Keep the sample notes or paste your own. Choose Send to agent."
        : "Add your notes or a file, then choose Send to agent.";
    case "compare-documents":
      return sample
        ? "Replace both offers or try the sample. Choose Send to agent."
        : "Paste both offers or attach your documents, then choose Send to agent.";
    case "bug-report":
      return sample
        ? "Review the sample bug report, then choose Send to agent."
        : "Paste your bug report or attach a file, then choose Send to agent.";
    case "browser":
      return task.message.endsWith("\n\n")
        ? "Add the website address, then choose Send to agent."
        : "Check the website address before you choose Send to agent.";
    case "research":
      return "Name the products you want to compare, then choose Send to agent.";
    case "desktop":
      return "Close private windows on the selected computer before you choose Send to agent.";
    case "other-computer":
      return "Check which computer runs this task before you choose Send to agent.";
    default:
      return task.project
        ? "Check the project and files you want the agent to read. Then choose Send to agent."
        : "Review the example or edit it, then choose Send to agent.";
  }
}

export function resultHint(view: ThreadState | undefined, controls: Controls): GuideHint {
  const turn = view?.ownTurns[0];
  const thread = view?.thread;
  const hint = (text: string, target?: HTMLElement): GuideHint => ({ step: 3, text, target });

  if (view?.pending.length) return hint("Review the agent’s request in this thread before you respond.");

  if (!view || !thread || turn?.status !== "completed")
    return hint("Watch for the reply here. Review any requests for access.");

  if (view.upcomingSchedules.some((schedule) => schedule.status === "active"))
    return hint("Results appear here. Pause the task in Thread details → Scheduled tasks.");

  if (view.upcomingSchedules.some((schedule) => schedule.status === "paused"))
    return hint("Resume the task in Thread details → Scheduled tasks.");

  const next = controls.get("draft-next");
  const suggestion = next && shownSuggestion(thread.id, turn.id);

  if (!suggestion) {
    // On a long answer the last row, including its action, may not be mounted yet.
    const jump = controls.get("feed-latest");

    return jump
      ? hint("Check the end of the reply before you continue.", jump)
      : hint("Check the reply. Ask a follow-up question in this thread if anything is missing.");
  }

  switch (suggestion.kind) {
    case "weekly":
    case "daily":
      return hint(`Choose ${suggestion.label} under the reply. Check the time before choosing Schedule.`, next);
    case "skill":
      return hint(`Choose ${suggestion.label} under the reply to draft instructions for a skill.`, next);
    default:
      return hint(`Review the reply. To continue, choose ${suggestion.label}.`, next);
  }
}
