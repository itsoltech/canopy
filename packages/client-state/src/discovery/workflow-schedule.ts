import { describeCron } from "../schedule-display.ts";
import { describe } from "@canopy/domain/automation-editor";
import type { Step, Trigger } from "@canopy/domain/automations";
import { readPreset } from "./schedule-presets.ts";

export type Schedule = Extract<Trigger, { kind: "cron" }>;

export interface ScheduleDraft {
  previous?: Schedule;
  custom?: string;
}

export function stepSummary(step: Step) {
  if (step.kind !== "cron") return describe(step);

  if (!step.cron.trim()) return "Enter a schedule";

  // Keep advanced expressions exact. Steps such as */35 restart at the top of each hour.
  const summary = readPreset(step.cron) ? describeCron(step.cron) : step.cron;

  return `${summary} (${step.timezone})`;
}
