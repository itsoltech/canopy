import { createContext } from "svelte";
import { isTrigger, type FlowGraph, type Step } from "@canopy/domain/automations";
import type { Connection, Edge } from "@xyflow/svelte";
import { canLink, canvasEdge, canvasNode, graph, type CanvasNode } from "./graph.ts";
import type { ScheduleDraft } from "./schedule.ts";
import { names, newStep, type Kind, type Port } from "@canopy/domain/automation-editor";

export const [getEditor, provideEditor] = createContext<{
  canvas: Canvas;
  readonly preview: ReadonlyMap<string, string> | undefined;
  readonly editing: boolean;
  add: (id: string, port: Port, kind: Kind) => void;
}>();

export class Canvas {
  nodes = $state.raw<CanvasNode[]>([]);
  edges = $state.raw<Edge[]>([]);
  selected = $state("");
  current = $derived(this.nodes.find((n) => n.id === this.selected));
  flow = $derived(graph(this.nodes, this.edges));
  trigger = $derived(this.nodes.map((n) => n.data.step).find(isTrigger)!);

  // There is one trigger per workflow. Keep its previous choices across inspector remounts, outside the saved graph.
  readonly schedule: ScheduleDraft = {};

  // Use the connection order in both selectors, including after inserting a step.
  options = $derived.by(() => {
    const ordered: CanvasNode[] = [];

    const visit = (node: CanvasNode) => {
      if (ordered.includes(node)) return;
      ordered.push(node);

      for (const port of ["next", "yes", "no"]) {
        const edge = this.edges.find((e) => e.source === node.id && e.sourceHandle === port);
        const child = edge && this.nodes.find((n) => n.id === edge.target);

        if (child) visit(child);
      }
    };

    const root = this.nodes.find((n) => isTrigger(n.data.step));

    if (root) visit(root);

    for (const node of this.nodes) visit(node);

    return ordered.map((node, i) => ({ label: i + 1 + ". " + names[node.data.step.kind], value: node.id }));
  });

  constructor(flow: FlowGraph) {
    this.nodes = flow.nodes.map(canvasNode);
    this.edges = flow.links.map(canvasEdge);
    this.select(this.nodes.find((n) => isTrigger(n.data.step))!.id);
  }

  select(id: string) {
    this.selected = id;
    this.nodes = this.nodes.map((node) => ({ ...node, selected: node.id === id }));
  }

  change(step: Step) {
    this.nodes = this.nodes.map((n) =>
      n.id === this.selected ? { ...n, ariaLabel: names[step.kind], data: { step } } : n,
    );
  }

  connect(from: string, port: Port, to: string) {
    if (!canLink(this.edges, from, to)) return;
    const keep = this.edges.filter((e) => e.source !== from || e.sourceHandle !== port);
    this.edges = to ? [...keep, canvasEdge({ from, port, to })] : keep;
  }

  wire = ({ source, sourceHandle, target }: Connection): false => {
    const port = sourceHandle === "yes" || sourceHandle === "no" ? sourceHandle : "next";
    this.connect(source, port, target);

    return false;
  };

  add(port: Port, kind: Kind) {
    const from = this.current;

    if (!from || this.nodes.length >= 40) return;
    const next = this.edges.find((e) => e.source === from.id && e.sourceHandle === port);
    const id = crypto.randomUUID();
    let x = from.position.x + { next: 0, yes: -144, no: 144 }[port];
    const y = from.position.y + 156;
    const moving = new Set<string>();
    const queue = next ? [next.target] : [];

    for (const key of queue) {
      if (moving.has(key)) continue;
      moving.add(key);

      for (const edge of this.edges) if (edge.source === key) queue.push(edge.target);
    }

    const nodes = this.nodes.map((n) =>
      moving.has(n.id) ? { ...n, position: { ...n.position, y: n.position.y + 156 } } : n,
    );

    // A template can have a single centred child. Split it evenly when adding the other branch.
    if (!next && port !== "next") {
      const sibling = this.edges.find((edge) => edge.source === from.id);
      const child = nodes.find((node) => node.id === sibling?.target);
      const otherX = from.position.x * 2 - x;

      if (
        child &&
        child.position.x === from.position.x &&
        child.position.y === y &&
        !this.edges.some((edge) => edge.source === child.id || (edge.target === child.id && edge !== sibling)) &&
        !nodes.some((n) => n !== child && Math.abs(n.position.x - otherX) < 260 && Math.abs(n.position.y - y) < 110)
      )
        nodes[nodes.indexOf(child)] = { ...child, position: { x: otherX, y } };
    }

    while (nodes.some((n) => Math.abs(n.position.x - x) < 260 && Math.abs(n.position.y - y) < 110))
      x += port === "yes" ? -280 : 280;
    this.nodes = [...nodes, canvasNode({ id, x, y, step: newStep(kind, this.trigger) })];
    this.connect(from.id, port, id);

    if (next) this.connect(id, kind === "condition" ? "yes" : "next", next.target);
    this.select(id);
  }

  remove() {
    const node = this.current;

    if (!node || isTrigger(node.data.step)) return;
    const previous = this.edges.filter((e) => e.target === node.id);
    const outgoing = this.edges.filter((e) => e.source === node.id);
    this.nodes = this.nodes.filter((n) => n.id !== node.id);
    this.edges = this.edges.filter((e) => e.source !== node.id && e.target !== node.id);

    if (outgoing.length === 1)
      for (const e of previous)
        this.connect(
          e.source,
          e.sourceHandle === "yes" || e.sourceHandle === "no" ? e.sourceHandle : "next",
          outgoing[0]!.target,
        );
    this.select(previous[0]?.source ?? this.nodes[0]!.id);
  }
}
