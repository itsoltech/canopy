import { Schema } from "effect";

export const eventFields = [
  "event",
  "provider",
  "key",
  "title",
  "url",
  "status",
  "state",
  "author",
  "assignee",
  "repository",
  "description",
  "branch",
  "threadId",
  "reviewers",
  "review",
  "checks",
  "priority",
] as const;

export type FlowEvent = Record<(typeof eventFields)[number], string> & {
  // Source identity for gateway-side thread links. Never exposed to conditions or templates.
  sourceKey?: string;
};

export function emptyEvent(event: string): FlowEvent {
  return {
    event,
    provider: "",
    key: "",
    title: "",
    url: "",
    status: "",
    state: "",
    author: "",
    assignee: "",
    repository: "",
    description: "",
    branch: "",
    threadId: "",
    reviewers: "",
    review: "",
    checks: "",
    priority: "",
  };
}

const short = Schema.String.check(Schema.isMaxLength(256));
const prompt = Schema.String.check(Schema.isMaxLength(16_000));

const issue = Schema.Struct({
  kind: Schema.Literal("issue"),
  projectId: short,
  provider: Schema.Literals(["github", "atlassian", "linear"]),
  event: Schema.Literals([
    "created",
    "updated",
    "closed",
    "reopened",
    "assigned",
    "unassigned",
    "statusChanged",
    "titleChanged",
    "priorityChanged",
  ]),
});

const pull = Schema.Struct({
  kind: Schema.Literal("pull"),
  projectId: short,
  event: Schema.Literals([
    "opened",
    "merged",
    "closed",
    "reopened",
    "ready",
    "checksFailed",
    "checksPassed",
    "reviewRequested",
    "approved",
    "changesRequested",
  ]),
});

const thread = Schema.Struct({
  kind: Schema.Literal("thread"),
  projectId: short,
  event: Schema.Literals(["completed", "failed", "interrupted", "approvalRequested"]),
});

const trigger = Schema.Union([
  pull,
  thread,
  issue,
  Schema.Struct({ kind: Schema.Literal("manual") }),
  Schema.Struct({ kind: Schema.Literal("cron"), cron: short, timezone: short }),
]);

const condition = Schema.Struct({
  kind: Schema.Literal("condition"),
  field: Schema.Literals(eventFields),
  operator: Schema.Literals([
    "equals",
    "notEquals",
    "contains",
    "notContains",
    "startsWith",
    "endsWith",
    "oneOf",
    "notOneOf",
    "empty",
    "notEmpty",
  ]),
  value: short,
});

const action = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("create"),
    projectId: short,
    workspaceId: short,
    provider: Schema.Int,
    providerProfileId: short,
    model: short,
    title: short,
    prompt,
    worktree: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("rename"), threadId: short, title: short }),
  Schema.Struct({ kind: Schema.Literal("message"), threadId: short, prompt }),
  Schema.Struct({ kind: Schema.Literals(["archive", "restore"]), threadId: short }),
]);

const point = Schema.Number.check(Schema.isBetween({ minimum: -100000, maximum: 100000 }));
const nodeId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,64}$/));
const node = Schema.Struct({ id: nodeId, x: point, y: point, step: Schema.Union([trigger, condition, action]) });
const link = Schema.Struct({ from: nodeId, to: nodeId, port: Schema.Literals(["next", "yes", "no"]) });

const graph = Schema.Struct({
  version: Schema.Literal(1),
  nodes: Schema.Array(node).check(Schema.isMaxLength(40)),
  links: Schema.Array(link).check(Schema.isMaxLength(80)),
});

export type IssueTrigger = typeof issue.Type;

export type PullTrigger = typeof pull.Type;

export type ThreadTrigger = typeof thread.Type;

export type Trigger = typeof trigger.Type;

export type Condition = typeof condition.Type;

export type Action = typeof action.Type;

export type Step = typeof node.Type.step;

export type FlowGraph = typeof graph.Type;

export type FlowLink = typeof link.Type;

export const decodeTrigger = Schema.decodeUnknownSync(Schema.fromJsonString(trigger), { onExcessProperty: "error" });

export const decodeGraph = Schema.decodeUnknownSync(Schema.fromJsonString(graph), { onExcessProperty: "error" });

export function isTrigger(step: Step): step is Trigger {
  return step.kind === "manual" || step.kind === "cron" || "event" in step;
}

function stepProblem(step: Step) {
  if ("event" in step && !step.projectId) return "Choose a project for the trigger.";

  if (step.kind === "issue" && step.provider === "github" && step.event === "priorityChanged")
    return "Choose Jira or Linear to track priority changes.";

  if (step.kind === "rename" && !step.title.trim()) return "Enter a new thread title.";

  if (
    step.kind === "condition" &&
    ["oneOf", "notOneOf"].includes(step.operator) &&
    !step.value.split(",").some((v) => v.trim())
  )
    return "Enter at least one value.";

  if (step.kind === "cron" && (!step.cron.trim() || !step.timezone.trim())) return "Enter a schedule and time zone.";

  if (step.kind === "condition" && !["empty", "notEmpty"].includes(step.operator) && !step.value.trim())
    return "Enter a value for the condition.";

  if (step.kind === "create" && (!step.projectId || !step.workspaceId || !step.provider))
    return "Choose a workspace and agent for the new thread.";

  if ("threadId" in step && !step.threadId) return "Choose a thread for each action.";

  if ("prompt" in step && !step.prompt.trim()) return "Write a message for each thread.";

  return undefined;
}

export function graphProblem(flow: FlowGraph): string | undefined {
  return graphIssue(flow)?.message;
}

// The editor can take the user to the same step the gateway rejects.
export function graphIssue(flow: FlowGraph): { message: string; id?: string } | undefined {
  const roots = flow.nodes.filter((n) => isTrigger(n.step));
  const root = roots[0];

  if (!root || roots.length !== 1) return { message: "Choose one trigger." };

  if (flow.nodes.length > 40) return { message: "Use up to 40 steps." };
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));

  if (nodes.size !== flow.nodes.length) return { message: "Each step needs a unique ID." };
  const outputs = new Set<string>();

  for (const { from, to, port } of flow.links) {
    const source = nodes.get(from);

    if (!source || !nodes.has(to) || to === root.id || (source.step.kind === "condition") !== (port !== "next"))
      return { message: "Check the connections between steps." };
    const key = from + "/" + port;

    if (outputs.has(key)) return { message: "Connect each output to one step." };
    outputs.add(key);
  }

  const visited = new Set<string>();
  const path = new Set<string>();

  function cycle(id: string): boolean {
    if (path.has(id)) return true;

    if (visited.has(id)) return false;
    visited.add(id);
    path.add(id);

    if (flow.links.some((edge) => edge.from === id && cycle(edge.to))) return true;
    path.delete(id);

    return false;
  }

  if (cycle(root.id)) return { message: "Remove the loop between steps." };

  const isolated = flow.nodes.find((n) => !visited.has(n.id));

  if (isolated) return { id: isolated.id, message: "Connect this step to the workflow or remove it." };

  for (const { step, id } of flow.nodes) {
    const problem = stepProblem(step);

    if (problem) return { id, message: problem };

    if ("threadId" in step) {
      if (step.threadId === "$source" && root.step.kind !== "thread")
        return { id, message: "Choose a thread trigger to use the triggering thread." };

      if (step.threadId === "$linked" && root.step.kind !== "issue" && root.step.kind !== "pull")
        return { id, message: "Choose an issue or pull request trigger to use a linked thread." };

      if (step.threadId === "$created" && reachableWithoutCreate(flow, root.id, id))
        return { id, message: "Create a thread on every path leading to this action." };
    }

    if ((isTrigger(step) || step.kind === "condition") && !flow.links.some((edge) => edge.from === id))
      return { id, message: "Add an action after the trigger or condition." };
  }

  return undefined;
}

function reachableWithoutCreate(flow: FlowGraph, start: string, target: string) {
  const seen = new Set<string>();
  const queue = [start];

  while (queue.length) {
    const id = queue.pop()!;

    if (id === target) return true;

    if (seen.has(id) || flow.nodes.find((n) => n.id === id)?.step.kind === "create") continue;
    seen.add(id);

    for (const edge of flow.links) if (edge.from === id) queue.push(edge.to);
  }

  return false;
}

export function matches(step: Condition, event: FlowEvent) {
  const field = event[step.field].trim().toLowerCase();
  const value = step.value.trim().toLowerCase();

  switch (step.operator) {
    case "equals":
      return field === value;
    case "notEquals":
      return field !== value;
    case "contains":
      return field.includes(value);
    case "notContains":
      return !field.includes(value);
    case "startsWith":
      return field.startsWith(value);
    case "endsWith":
      return field.endsWith(value);
    case "oneOf":
    case "notOneOf": {
      const included = value.split(",").some((item) => !!item.trim() && item.trim() === field);

      return step.operator === "oneOf" ? included : !included;
    }

    case "empty":
      return !field;
    case "notEmpty":
      return !!field;
  }
}

export function flowPath(flow: FlowGraph, event: FlowEvent) {
  const path = [];
  let current = flow.nodes.find((n) => isTrigger(n.step));

  while (current && path.length < flow.nodes.length) {
    const { id, step } = current;
    const port = step.kind === "condition" ? (matches(step, event) ? "yes" : "no") : "next";
    path.push({ id, step, port });
    const edge = flow.links.find((link) => link.from === id && link.port === port);
    current = flow.nodes.find((n) => n.id === edge?.to);
  }

  return path;
}

export function expandTemplate(template: string, event: FlowEvent) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (token: string, key: string) => {
    const field = eventFields.find((name) => name === key);

    return field ? event[field] : token;
  });
}
