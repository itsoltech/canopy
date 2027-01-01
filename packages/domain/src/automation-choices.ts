import {
  eventFields,
  emptyEvent,
  type FlowEvent,
  type FlowGraph,
  type Condition,
  type IssueTrigger,
  type PullTrigger,
  type ThreadTrigger,
  type Trigger,
} from "./automations.ts";

type Options<T extends string> = readonly { value: T; label: string }[];

export const triggers: Options<Trigger["kind"]> = [
  { value: "manual", label: "Manual" },
  { value: "cron", label: "Schedule" },
  { value: "issue", label: "Issue event" },
  { value: "pull", label: "Pull request event" },
  { value: "thread", label: "Thread event" },
];

export const trackers: Options<IssueTrigger["provider"]> = [
  { value: "github", label: "GitHub" },
  { value: "atlassian", label: "Jira" },
  { value: "linear", label: "Linear" },
];

export const events: Options<IssueTrigger["event"]> = [
  { value: "created", label: "Created" },
  { value: "updated", label: "Updated" },
  { value: "closed", label: "Closed" },
  { value: "reopened", label: "Reopened" },
  { value: "assigned", label: "Assigned" },
  { value: "unassigned", label: "Unassigned" },
  { value: "statusChanged", label: "Status changed" },
  { value: "titleChanged", label: "Title changed" },
  { value: "priorityChanged", label: "Priority changed" },
];

export const pullEvents: Options<PullTrigger["event"]> = [
  { value: "opened", label: "Opened" },
  { value: "merged", label: "Merged" },
  { value: "closed", label: "Closed" },
  { value: "reopened", label: "Reopened" },
  { value: "ready", label: "Ready for review" },
  { value: "checksFailed", label: "Checks failed" },
  { value: "checksPassed", label: "Checks passed" },
  { value: "reviewRequested", label: "Review requested" },
  { value: "approved", label: "Approved" },
  { value: "changesRequested", label: "Changes requested" },
];

export const threadEvents: Options<ThreadTrigger["event"]> = [
  { value: "completed", label: "Turn completed" },
  { value: "failed", label: "Turn failed" },
  { value: "interrupted", label: "Turn interrupted" },
  { value: "approvalRequested", label: "Approval requested" },
];

export const operators: Options<Condition["operator"]> = [
  { value: "equals", label: "Equals" },
  { value: "notEquals", label: "Does not equal" },
  { value: "contains", label: "Contains" },
  { value: "notContains", label: "Does not contain" },
  { value: "startsWith", label: "Starts with" },
  { value: "endsWith", label: "Ends with" },
  { value: "oneOf", label: "Is one of" },
  { value: "notOneOf", label: "Is not one of" },
  { value: "empty", label: "Is empty" },
  { value: "notEmpty", label: "Is not empty" },
];

const fieldLabels: Record<(typeof eventFields)[number], string> = {
  event: "Event",
  provider: "Service",
  key: "Key",
  title: "Title",
  url: "URL",
  status: "Status",
  state: "State",
  author: "Author",
  assignee: "Assignee",
  repository: "Repository",
  description: "Description",
  priority: "Priority",
  checks: "Checks",
  review: "Review",
  reviewers: "Reviewers",
  branch: "Branch",
  threadId: "Thread ID",
};

export const fields = eventFields.map((value) => ({ value, label: fieldLabels[value] }));

function available(trigger: Trigger, field: Condition["field"]) {
  switch (field) {
    case "event":
      return true;
    case "provider":
    case "key":
    case "title":
    case "status":
    case "state":
      return "projectId" in trigger;
    case "url":
    case "author":
    case "assignee":
      return trigger.kind === "issue" || trigger.kind === "pull";
    case "repository":
      return trigger.kind === "pull" || (trigger.kind === "issue" && trigger.provider === "github");
    case "description":
      return trigger.kind === "issue";
    case "priority":
      return trigger.kind === "issue" && trigger.provider !== "github";
    case "checks":
    case "review":
    case "reviewers":
      return trigger.kind === "pull";
    case "branch":
      return trigger.kind === "thread" || trigger.kind === "pull";
    case "threadId":
      return trigger.kind === "thread";
  }
}

export function fieldsFor(trigger: Trigger) {
  return fields
    .filter(({ value }) => available(trigger, value))
    .map((field) => {
      if (field.value === "provider" && trigger.kind === "issue") return { ...field, label: "Tracker" };

      if (field.value === "state" && trigger.kind === "thread") return { ...field, label: "Thread state" };

      if (field.value === "key" && trigger.kind === "issue") return { ...field, label: "Issue key" };

      if (field.value === "key" && trigger.kind === "pull") return { ...field, label: "Number" };

      return field;
    });
}

export function templateVariables(template: string) {
  return Array.from(template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)).flatMap(([token, key]) => {
    const field = eventFields.find((name) => name === key);

    return field ? [{ token, field }] : [];
  });
}

export function threadTargets(trigger: Trigger) {
  const options = [
    { value: "", label: "Specific thread" },
    { value: "$created", label: "Last thread created in this run" },
  ];

  if (trigger.kind === "thread") options.push({ value: "$source", label: "Triggering thread" });

  if (trigger.kind === "issue" || trigger.kind === "pull")
    options.push({
      value: "$linked",
      label: trigger.kind === "issue" ? "Thread linked to the issue" : "Thread linked to the pull request",
    });

  return options;
}

export function sample(trigger: Trigger): FlowEvent {
  if (!("event" in trigger)) return emptyEvent(trigger.kind);
  const { event } = trigger;
  const base = emptyEvent(event);

  if (trigger.kind === "thread") {
    const state = event === "completed" ? "idle" : event;

    return {
      ...base,
      provider: "canopy",
      threadId: "thread-42",
      title: "Fix the sign-in form",
      branch: "fix/sign-in",
      status: event === "approvalRequested" ? "pending" : event,
      state: event === "approvalRequested" ? "waiting_input" : state,
    };
  }

  const people = { author: "Alex", assignee: event === "unassigned" ? "" : "Sam" };

  if (trigger.kind === "pull") {
    const review = event === "changesRequested" ? "changes_requested" : "review_required";

    return {
      ...base,
      ...people,
      provider: "github",
      key: "#42",
      repository: "studio/app",
      title: "Fix sign-in validation",
      branch: "fix/sign-in",
      state: event === "merged" || event === "closed" ? event : "open",
      url: "https://github.com/studio/app/pull/42",
      checks: event === "checksFailed" ? "failure" : "success",
      review: event === "approved" ? "approved" : review,
      reviewers: event === "reviewRequested" ? "Sam" : "",
    };
  }

  const github = trigger.provider === "github";
  const closed = event === "closed";

  return {
    ...base,
    ...people,
    provider: trigger.provider,
    key: github ? "studio/app#42" : "APP-42",
    repository: github ? "studio/app" : "",
    title: "Bug in sign-in form",
    description: "The sign-in form accepts an empty email address.",
    state: closed ? "closed" : "open",
    status: closed ? "Closed" : "Open",
    priority: github ? "" : "High",
    url: github ? "https://github.com/studio/app/issues/42" : "https://example.com/APP-42",
  };
}

export function previewInputs(flow: FlowGraph, trigger: Trigger) {
  const required = new Set(["title", trigger.kind === "thread" ? "branch" : "key"]);

  for (const { step } of flow.nodes) {
    if (step.kind === "condition") required.add(step.field);

    if ("prompt" in step) for (const { field } of templateVariables(step.prompt)) required.add(field);

    if ("title" in step) for (const { field } of templateVariables(step.title)) required.add(field);
  }

  if (trigger.kind === "pull" && required.delete("status")) required.add("state");

  if (trigger.kind === "thread" && required.delete("key")) required.add("threadId");

  return fieldsFor(trigger).filter(({ value }) => value !== "event" && value !== "provider" && required.has(value));
}
