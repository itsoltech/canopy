import type { ui } from "@canopy/contracts";

const delivered = { icon: "arrow-turn-down-right", text: "Steered into this turn" } as const;
const ownAnswer = { answer: true, icon: "chat-bubble-left-right", text: "Your answer" } as const;
const agentAnswer = { answer: true, icon: "chat-bubble-left-right", text: "Answer from" } as const;

/** These steers appear as system rows once the corresponding transcript item arrives. */
export function isPlatformNote(steer: ui.Steer): boolean {
  return steer.backgroundItemIds.length > 0 || steer.prChecks.length > 0 || steer.watchdogs.length > 0;
}

/** The transcript item can arrive before its steer record. Only the gateway identifies an answer. */
export function deliveredSteerNote(steer: ui.Steer | undefined) {
  if (steer?.sourceKind !== "answer") return delivered;

  return steer.sender || steer.sourceThreadId ? agentAnswer : ownAnswer;
}

/** Keep the delivery state visible until the transcript item arrives. */
export function steeringNote(steer: ui.Steer) {
  const accepted = steer.status === "accepted";

  if (steer.sourceKind === "answer" && !steer.sender && !steer.sourceThreadId)
    return {
      answer: true,
      icon: accepted ? "chat-bubble-left-right" : "spinner",
      text: accepted ? "Answer accepted for the next step" : "Sending your answer…",
    } as const;

  return accepted
    ? ({ icon: "arrow-turn-down-right", text: "Accepted, joins at the agent's next step" } as const)
    : ({ icon: "spinner", text: "Steering into the running turn…" } as const);
}
