import type { Command } from "#lib/features/commands/registry.ts";
import { taskHref, tasks } from "./catalog.ts";
import { checkHref } from "./message-check.ts";

export function exploreCommands(project: string | undefined, tipsEnabled: boolean): Command[] {
  return [
    {
      id: "view:explore",
      title: "Explore Canopy",
      keywords: "examples tasks walkthrough tutorials templates try sample discover getting started",
      group: "actions",
      icon: "light-bulb",
      rank: 11,
      suggested: tipsEnabled,
      href: project ? `/explore?project=${encodeURIComponent(project)}` : "/explore",
    },
    {
      id: "explore:help",
      title: "Ask about Canopy",
      keywords: "help how do i use can what can you do for me capabilities tools guide show me how",
      icon: "question-mark-circle",
      group: "actions",
      rank: 12,
      suggested: tipsEnabled,
      href: project ? `/explore?help=1&project=${encodeURIComponent(project)}` : "/explore?help=1",
    },
    {
      id: "explore:message-check",
      title: "Plan a message check",
      keywords: "morning daily weekdays messages everyday inbox check",
      icon: "clock",
      group: "actions",
      href: checkHref(project),
      suggested: false,
    },
    ...(tipsEnabled ? tasks : []).map((task): Command => ({
      id: `explore:${task.id}`,
      group: "examples",
      title: task.title,
      icon: task.icon,
      keywords: task.keywords,
      href: taskHref(task.id, project),
      suggested: false,
    })),
  ];
}
