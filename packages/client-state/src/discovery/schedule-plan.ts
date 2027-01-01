import type { ui } from "@canopy/contracts";

export const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type PlanTiming = { time: string } & (
  | { frequency: "daily" | "weekdays"; weekday?: never }
  | { frequency: "weekly"; weekday: string }
);

/** A reviewed destination in this client. The editor owns the timing and the final message. */
export interface SchedulePlan {
  readonly timing: PlanTiming;
  readonly newThread: ui.NewThreadSchedule;
  readonly name: string;
  readonly prompt: string;
  readonly description: string;
  readonly check: () => Promise<string | undefined>;
}
