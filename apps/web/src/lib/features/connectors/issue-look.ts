import type { IconName } from "#lib/shared/ui/icons.ts";
import type { Tone } from "#lib/shared/ui/tone.ts";

export interface IssueLook {
  label: string;
  icon: IconName;
  tone: Tone;
  /** The icon's colour (`text-*`). */
  iconClass: string;
}

const looks = new Map<string, IssueLook>([
  ["open", { label: "Open", icon: "circle-dot", tone: "emerald", iconClass: "text-emerald-600 dark:text-emerald-400" }],
  [
    "closed",
    { label: "Closed", icon: "check-circle", tone: "violet", iconClass: "text-violet-600 dark:text-violet-400" },
  ],
]);

const unknown: IssueLook = {
  label: "Unknown state",
  icon: "question-mark-circle",
  tone: "neutral",
  iconClass: "text-zinc-500 dark:text-zinc-400",
};

/** How an issue's state looks; its source's workflow status (`In progress`) names it in words. */
export const issueLook = (state: string): IssueLook => looks.get(state) ?? unknown;

/** The words for an issue's status: its workflow label, else its state. */
export const issueStatus = (row: { status: string; state: string }): string =>
  row.status.trim() || issueLook(row.state).label;
