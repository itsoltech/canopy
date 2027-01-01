import { arrangeSteps, draft, names, newStep, starters, type Port, type Kind } from "@canopy/domain/automation-editor";
import {
  graphIssue,
  isTrigger,
  type FlowGraph,
  type FlowLink,
  type Step,
  type Trigger,
} from "@canopy/domain/automations";
import { stepSummary } from "@canopy/client-state/discovery/workflow-schedule";
import { cronFieldsProblem } from "../settings/schedule-form";

export type WorkflowNode = FlowGraph["nodes"][number];

export function workflowIssue(flow: FlowGraph) {
  const trigger = flow.nodes.find((node) => node.step.kind === "cron");

  if (trigger?.step.kind === "cron") {
    const message = cronFieldsProblem(trigger.step.cron);

    if (message) return { id: trigger.id, message };
  }

  return graphIssue(flow);
}

/** A compact excerpt for both the steps list and the connection picker. Keep the full message in the editor. */
export function stepExcerpt(step: Step) {
  const text = stepSummary(step).trim().replace(/\s+/gu, " ");
  const limit = 120;

  if (text.length <= limit) return text;
  // Inspect only the prefix, keeping UTF-16 surrogate pairs together.
  const chars = Array.from(text.slice(0, 2 * (limit + 1)));

  if (chars.length <= limit) return text;
  const prefix = chars.slice(0, limit - 1).join("");
  const boundary = prefix.lastIndexOf(" ");
  const cut = chars[limit - 1] !== " " && boundary > prefix.length / 2 ? prefix.slice(0, boundary) : prefix;

  return cut.trimEnd() + "…";
}

export interface WorkflowInput {
  template?: string;
  prompt?: string;
  threadId?: string;
}

/** Reusing a turn opens its own paused draft. It never mutates a saved workflow. */
export function workflowDraft({ template, prompt, threadId }: WorkflowInput) {
  const start = draft(starters.find((option) => option.id === template)?.id ?? "blank");
  const first = start.flow.nodes[0];

  if (!prompt || !first || !isTrigger(first.step)) return start;
  const { flow, id } = insert(start.flow, first.step, first, "next", "message");

  const nodes = flow.nodes.map((node) =>
    node.id === id && node.step.kind === "message"
      ? { ...node, step: { ...node.step, prompt, threadId: threadId ?? "" } }
      : node,
  );

  return { ...start, flow: { ...flow, nodes }, openStep: id };
}

export function orderedSteps(flow: FlowGraph) {
  const ordered: WorkflowNode[] = [];

  function visit(node: WorkflowNode) {
    if (ordered.includes(node)) return;
    ordered.push(node);

    for (const port of ["next", "yes", "no"]) {
      const edge = flow.links.find((link) => link.from === node.id && link.port === port);
      const child = edge && flow.nodes.find((n) => n.id === edge.to);

      if (child) visit(child);
    }
  }

  const root = flow.nodes.find((node) => isTrigger(node.step));

  if (root) visit(root);

  for (const node of flow.nodes) visit(node);

  return ordered.map((node, index) => ({ node, label: index + 1 + ". " + names[node.step.kind] }));
}

export function arrange(flow: FlowGraph): FlowGraph {
  const positions = arrangeSteps(
    flow.nodes,
    flow.links.map(({ from, to, port }) => ({ source: from, target: to, sourceHandle: port })),
  );

  return { ...flow, nodes: positions.map(({ position, ...node }) => ({ ...node, ...position })) };
}

export function move(flow: FlowGraph, id: string, x: number, y: number): FlowGraph {
  const bound = (value: number) => Math.min(100000, Math.max(-100000, Math.round(value)));

  return { ...flow, nodes: flow.nodes.map((node) => (node.id === id ? { ...node, x: bound(x), y: bound(y) } : node)) };
}

export function connect(flow: FlowGraph, { from, to, port }: FlowLink): FlowGraph {
  const links = flow.links.filter((edge) => edge.from !== from || edge.port !== port);

  if (to) links.push({ from, to, port });

  return { ...flow, links };
}

function descendants(flow: FlowGraph, id: string) {
  const found = new Set([id]);

  for (const key of found) for (const edge of flow.links) if (edge.from === key) found.add(edge.to);

  return found;
}

export function targets(flow: FlowGraph, from: string) {
  return orderedSteps(flow).filter(({ node }) => !isTrigger(node.step) && !descendants(flow, node.id).has(from));
}

export function insert(flow: FlowGraph, trigger: Trigger, from: WorkflowNode, port: Port, kind: Kind) {
  const next = flow.links.find((link) => link.from === from.id && link.port === port);
  let index = flow.nodes.length;

  while (flow.nodes.some((node) => node.id === String(index))) index++;
  const id = String(index);
  const displaced = next ? descendants(flow, next.to) : new Set<string>();
  const nodes = flow.nodes.map((node) => (displaced.has(node.id) ? { ...node, y: node.y + 156 } : node));
  let x = from.x + { next: 0, yes: -144, no: 144 }[port];
  const y = from.y + 156;

  while (nodes.some((node) => Math.abs(node.x - x) < 260 && Math.abs(node.y - y) < 110))
    x += port === "yes" ? -288 : 288;
  nodes.push({ id, x, y, step: newStep(kind, trigger) });
  let result = connect({ ...flow, nodes }, { from: from.id, port, to: id });

  if (next) result = connect(result, { from: id, port: kind === "condition" ? "yes" : "next", to: next.to });

  if (nodes.some((node) => Math.abs(node.x) > 100000 || Math.abs(node.y) > 100000)) result = arrange(result);

  return { id, flow: result };
}

export function remove(flow: FlowGraph, id: string): FlowGraph {
  const outputs = flow.links.filter((edge) => edge.from === id);
  const next = outputs.length === 1 ? outputs[0] : undefined;
  const links = flow.links.filter((edge) => edge.from !== id && edge.to !== id);

  if (next) for (const edge of flow.links) if (edge.to === id) links.push({ ...edge, to: next.to });

  return { ...flow, links, nodes: flow.nodes.filter((node) => node.id !== id) };
}
