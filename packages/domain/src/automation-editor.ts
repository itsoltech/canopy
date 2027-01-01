import type { FlowGraph, FlowLink, Step, Trigger } from "./automations.ts";
import type { IconName } from "./design/icon-names.ts";
import { events, fields, operators, trackers, pullEvents, threadEvents } from "./automation-choices.ts";

export type Port = FlowLink["port"];

export type Draft = { name: string; flow: FlowGraph };

export const actions = ["condition", "create", "message", "rename", "archive", "restore"] as const;

export type Kind = (typeof actions)[number];

export const names: Record<Step["kind"], string> = {
  issue: "Issue event",
  pull: "Pull request event",
  thread: "Thread event",
  rename: "Rename thread",
  manual: "Manual trigger",
  cron: "Schedule",
  condition: "Condition",
  create: "Create thread",
  message: "Send message",
  archive: "Archive thread",
  restore: "Restore thread",
};

export const icons: Record<Step["kind"], IconName> = {
  issue: "circle-dot",
  pull: "git-pull-request",
  thread: "chat-bubble-left-right",
  rename: "pencil-square",
  manual: "play",
  cron: "clock",
  condition: "git-fork",
  create: "pencil-square",
  message: "chat-bubble-left",
  archive: "archive-box",
  restore: "arrow-uturn-left",
};

export function describe(step: Step) {
  switch (step.kind) {
    case "issue":
      return (
        trackers.find((t) => t.value === step.provider)?.label +
        " · " +
        events.find((e) => e.value === step.event)?.label
      );
    case "pull":
      return "GitHub · " + pullEvents.find((e) => e.value === step.event)?.label;
    case "thread":
      return "Canopy · " + threadEvents.find((e) => e.value === step.event)?.label;
    case "rename":
      return step.title || "Enter a new title";
    case "cron":
      return step.cron + " · " + step.timezone;
    case "manual":
      return "Run on demand";
    case "condition":
      return [
        fields.find((f) => f.value === step.field)?.label,
        operators.find((o) => o.value === step.operator)?.label.toLowerCase(),
        ["empty", "notEmpty"].includes(step.operator) ? "" : step.value,
      ].join(" ");
    case "message":
      return step.prompt || "Write a message";
    case "create":
      return step.title || step.prompt || "Set up a new thread";
    case "archive":
    case "restore":
      if (step.threadId === "$linked") return "Linked thread";

      if (step.threadId === "$created") return "Newly created thread";

      if (step.threadId === "$source") return "Triggering thread";

      return step.threadId ? "Selected thread" : "Choose a thread";
  }
}

export function newStep(kind: Kind, trigger: Trigger): Step {
  switch (kind) {
    case "condition":
      return { kind, field: "event" in trigger ? "title" : "event", operator: "contains", value: "" };
    case "create":
      return {
        kind,
        projectId: "",
        workspaceId: "",
        provider: 0,
        providerProfileId: "",
        model: "",
        title: "",
        prompt: "",
        worktree: false,
      };
    case "message":
      return { kind, threadId: "", prompt: "" };
    case "rename":
      return { kind, threadId: "", title: "" };
    case "restore":
    case "archive":
      return { kind, threadId: "" };
  }
}

export const starters = [
  {
    id: "github",
    name: "Triage GitHub issues",
    detail: "Start a thread for issues with “bug” in the title.",
    icon: "circle-dot",
  },
  { id: "atlassian", name: "Plan Jira tasks", detail: "Draft a plan for each new issue.", icon: "git-fork" },
  {
    id: "checks",
    name: "Investigate failed checks",
    detail: "Start a thread when CI fails on a pull request.",
    icon: "git-pull-request",
  },
  {
    id: "close",
    name: "Archive resolved Jira work",
    detail: "Archive the linked thread when an issue closes.",
    icon: "archive-box",
  },
  {
    id: "failure",
    name: "Follow up on errors",
    detail: "Ask what went wrong in the same thread.",
    icon: "chat-bubble-left-right",
  },
  { id: "cron", name: "Review daily changes", detail: "Check the project every weekday.", icon: "clock" },
] as const;

export type Starter = (typeof starters)[number]["id"] | "blank";

export function draft(id: Starter): Draft {
  const steps: Step[] = [];

  if (id === "blank") steps.push({ kind: "manual" });
  else if (id === "close")
    steps.push(
      { kind: "issue", provider: "atlassian", projectId: "", event: "closed" },
      { kind: "archive", threadId: "$linked" },
    );
  else if (id === "failure")
    steps.push(
      { kind: "thread", event: "failed", projectId: "" },
      {
        kind: "message",
        threadId: "$source",
        prompt: "Explain what went wrong in the last turn. Suggest a next step without making changes.",
      },
    );
  else {
    let trigger: Trigger;

    if (id === "cron")
      trigger = { kind: "cron", cron: "0 9 * * 1-5", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    else if (id === "checks") trigger = { kind: "pull", projectId: "", event: "checksFailed" };
    else trigger = { kind: "issue", provider: id, event: "created", projectId: "" };

    steps.push(trigger);

    if (id === "github") steps.push({ kind: "condition", field: "title", operator: "contains", value: "bug" });
    const step = newStep("create", trigger);

    if (step.kind === "create")
      steps.push({
        ...step,
        title: id === "cron" ? "Daily review" : "{{key}} · {{title}}",
        prompt: {
          cron: "Review changes from the last day. Summarize risks and suggest follow-up work.",
          github: "Triage {{key}} ({{url}}). Summarize the bug and suggest how to reproduce it.",
          atlassian: "Plan the implementation of {{key}} ({{url}}). Identify open questions and tests.",
          checks:
            "Investigate the failed checks for {{repository}} {{key}} ({{url}}). Identify the cause and propose a fix.",
        }[id],
      });
  }

  return {
    name: starters.find((s) => s.id === id)?.name ?? "",
    flow: {
      version: 1,
      nodes: steps.map((step, i) => ({ id: String(i), x: 0, y: i * 156, step })),
      links: steps
        .slice(0, -1)
        .map((step, i) => ({ from: String(i), to: String(i + 1), port: step.kind === "condition" ? "yes" : "next" })),
    },
  };
}

// Longest path puts a shared step below both branches. Keep Yes to the left of No.
export function arrangeSteps<T extends { id: string }>(
  nodes: readonly T[],
  edges: readonly { source: string; target: string; sourceHandle?: string | null }[],
) {
  const positions = new Map<string, number>();
  const sources = nodes.filter((n) => !edges.some((e) => e.target === n.id));
  const pending = sources.map((n) => n.id);

  for (const key of pending) {
    const parents = edges.filter((e) => e.target === key);
    const depth = parents.reduce((level, e) => Math.max(level, (positions.get(e.source) ?? 0) + 1), 0);
    positions.set(key, depth);

    const outputs = edges
      .filter((e) => e.source === key)
      .sort((a, b) => Number(a.sourceHandle === "no") - Number(b.sourceHandle === "no"));

    for (const { target } of outputs) {
      if (!pending.includes(target) && edges.every((e) => e.target !== target || positions.has(e.source)))
        pending.push(target);
    }
  }

  return nodes.map((n) => {
    const level = positions.get(n.id) ?? 0;
    const row = pending.filter((key) => positions.get(key) === level);

    return { ...n, position: { x: (row.indexOf(n.id) - (row.length - 1) / 2) * 288, y: level * 156 } };
  });
}
