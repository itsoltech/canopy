import type { ui } from "@canopy/contracts";

// Earlier gateways called a successful handoff "Completed" and recorded only the action names.
export function runStatus(run: Pick<ui.AutomationRun, "steps" | "detail" | "status">) {
  if (
    run.status === "Completed" &&
    !run.steps.length &&
    run.detail.split(" · ").some((label) => label === "Create thread" || label === "Send message")
  )
    return "Sent";

  return run.status;
}

export function runOutcome(statuses: string[]) {
  if (statuses.includes("Needs approval")) return "Needs approval";

  if (statuses.includes("Needs input")) return "Needs input";

  if (statuses.includes("Running")) return "Running";

  if (statuses.includes("Queued")) return "Queued";

  const problem = ["Failed", "Interrupted", "Cancelled"].find((s) => statuses.includes(s));

  if (problem) return statuses.includes("Completed") ? "Partially completed" : problem;

  return statuses.includes("Result unavailable") ? "Result unavailable" : "Completed";
}

export function stepTitle(step: ui.AutomationRunStep, single: boolean) {
  const turn = step.turnOrdinal ? "Turn " + step.turnOrdinal : "";

  return [step.label, turn, single ? "" : step.status].filter(Boolean).join(" · ");
}

export function stepTarget(step: ui.AutomationRunStep) {
  const { threadId, turnId, itemId, status } = step;

  if (!turnId || !step.turnOrdinal || !["Completed", "Interrupted", "Failed"].includes(status)) return;

  return { threadId, sourceThreadId: threadId, turnId, itemId };
}

export function linkLabel(step: ui.AutomationRunStep, title: string) {
  const verb = step.itemId ? "Open answer" : stepTarget(step) ? "Open turn" : "Open thread";

  return title ? verb + " · " + title : verb;
}

export function runNote(run: ui.AutomationRun) {
  if (runStatus(run) === "Sent") return "Canopy only recorded delivery. Check the thread for the result.";

  if (run.status === "Interrupted" && !run.steps.length)
    return "Some steps may have finished. Check your threads before running again.";

  return "";
}
