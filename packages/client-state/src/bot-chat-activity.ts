import { bots } from "@canopy/contracts";

export interface BotActivityStep {
  label: string;
  state: "idle" | "working" | "typing" | "waiting";
  active: boolean;
}

export const waitingForThreadResult: BotActivityStep = {
  label: "Waiting for a thread result",
  state: "waiting",
  active: true,
};

const steps: Partial<Record<bots.BotChatActivity, BotActivityStep>> = {
  [bots.BotChatActivity.WORKING]: { label: "Working…", state: "working", active: true },
  [bots.BotChatActivity.TYPING]: { label: "Typing…", state: "typing", active: true },
  [bots.BotChatActivity.WAITING_FOR_THREAD_RESULT]: waitingForThreadResult,
  [bots.BotChatActivity.WAITING_FOR_YOU]: { label: "Waiting for you", state: "waiting", active: false },
  [bots.BotChatActivity.WAITING_FOR_WORKER]: { label: "Waiting for a worker", state: "waiting", active: false },
};

export function botChatStep(activity: bots.BotChatActivity | undefined) {
  return activity === undefined ? undefined : steps[activity];
}
