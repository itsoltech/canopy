import { starters, type Starter } from "@canopy/domain/automation-editor";
import type { DestinationExample } from "./catalog.ts";

const details: Record<Exclude<Starter, "blank">, Pick<DestinationExample, "id" | "keywords" | "result" | "needs">> = {
  checks: {
    id: "investigate-checks",
    keywords: "github pr failed checks failing tests ci build pipeline error investigate failures automatically",
    result: "A test expected the old invoice label. The new thread lists the failing test and a possible fix.",
    needs: "Choose a project with GitHub checks and an agent to investigate failures.",
  },
  github: {
    id: "triage-issues",
    keywords: "github issue bug report ticket automatically filter problems",
    result: "A new issue titled “Search bug” starts a thread with steps to reproduce it.",
    needs: "Choose a project with GitHub issues. Review the title filter before enabling the workflow.",
  },
  atlassian: {
    id: "plan-jira",
    keywords: "jira ticket atlassian issue planning",
    result: "A new ticket gets an implementation plan, questions and a list of tests in its own thread.",
    needs: "Connect Jira and choose the project that should handle the tickets.",
  },
  close: {
    id: "archive-jira",
    keywords: "archive resolved closed issue jira atlassian tickets",
    result: "When the issue closes, its linked thread moves to the archive.",
    needs: "Connect Jira and review which project’s threads to archive.",
  },
  failure: {
    id: "follow-up-errors",
    keywords: "agent failure errors thread retry explain",
    result: "After a failed task, the agent explains the missing dependency in the original thread.",
    needs: "Choose a project and review the follow-up message.",
  },
  cron: {
    id: "daily-review",
    keywords: "review daily changes every weekday morning project status cron schedule",
    result: "Every weekday at 9 AM, a new thread lists changes from the previous day and risks to check.",
    needs: "Choose a project, an agent and the time for each review.",
  },
};

/** Native navigation can open a template by its ID without parsing the web link. */
export function workflowTemplate(taskId: string) {
  return starters.find((starter) => details[starter.id].id === taskId)?.id;
}

export const workflowExamples: DestinationExample[] = starters.map((starter) => ({
  ...details[starter.id],
  title: starter.name,
  group: "Automations",
  icon: starter.icon,
  message: starter.detail,
  tip: "The workflow opens paused. Preview it before you enable it.",
  destination: { href: `/automations?template=${starter.id}`, label: "Open workflow template", module: "threads" },
}));
