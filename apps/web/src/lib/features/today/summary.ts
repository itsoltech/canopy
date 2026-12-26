import { summarizeToday as summarize, type TodayItem as Activity } from "@canopy/client-state/discovery/today";
import { sourceName, sourcePath } from "#lib/features/decisions/decision.ts";
import { resumeNewThread } from "#lib/features/projects/placement.ts";

export { draftTimes } from "@canopy/client-state/discovery/today";

export type TodayItem = Activity & { href: string; title: string };

function link(item: Activity): TodayItem {
  const { source } = item;

  return {
    ...item,
    href: source ? sourcePath(source) : resumeNewThread,
    title: source ? sourceName(source) : "New thread",
  };
}

export function summarizeToday(...args: Parameters<typeof summarize>) {
  const { attention, working, completed, unfinished } = summarize(...args);

  return {
    attention: attention.map(link),
    working: working.map(link),
    completed: completed.map(link),
    unfinished: unfinished.map(link),
  };
}
