import { bots } from "@canopy/contracts";

export interface BotActivityStep {
  label: string;
  state: "idle" | "working" | "typing" | "waiting";
}

export const waitingForThreadResult: BotActivityStep = { label: "Waiting for a thread result", state: "waiting" };

const steps: Partial<Record<bots.BotChatActivity, BotActivityStep>> = {
  [bots.BotChatActivity.WORKING]: { label: "Working…", state: "working" },
  [bots.BotChatActivity.TYPING]: { label: "Typing…", state: "typing" },
  [bots.BotChatActivity.WAITING_FOR_THREAD_RESULT]: waitingForThreadResult,
  [bots.BotChatActivity.WAITING_FOR_YOU]: { label: "Waiting for you", state: "waiting" },
  [bots.BotChatActivity.WAITING_FOR_WORKER]: { label: "Waiting for a worker", state: "waiting" },
};

export function botChatStep(activity: bots.BotChatActivity | undefined) {
  return activity === undefined ? undefined : steps[activity];
}
