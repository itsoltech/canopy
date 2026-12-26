import type { IconName } from "@canopy/domain/design/icon-names";
import type { Tone } from "@canopy/domain/status-look";

export const todaySections = {
  attention: { title: "Needs your attention", icon: "bell", tone: "amber" },
  working: { title: "In progress", icon: "bolt", tone: "sky" },
  completed: { title: "Completed", icon: "check-circle", tone: "emerald" },
  plan: { title: "Priorities", icon: "flag", tone: "violet" },
  upcoming: { title: "Coming up", icon: "calendar-days", tone: "sky" },
  unfinished: { title: "Continue working", icon: "arrow-uturn-left", tone: "orange" },
} as const satisfies Record<string, { title: string; icon: IconName; tone: Tone }>;

export type TodaySection = keyof typeof todaySections;

export const todayListLimit = 4;

export function todayToggleLabel(section: TodaySection, total: number, expanded: boolean) {
  const { title } = todaySections[section];

  return expanded ? `Show fewer, ${title}` : `Show all ${total}, ${title}`;
}
