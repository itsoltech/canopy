import { isTrigger, type FlowGraph, type FlowLink, type Step } from "@canopy/domain/automations";
import type { Edge, Node } from "@xyflow/svelte";
import { names } from "@canopy/domain/automation-editor";

export type CanvasNode = Node<{ step: Step }, "step">;

export function canvasNode({ id, x, y, step }: FlowGraph["nodes"][number]): CanvasNode {
  return {
    id,
    type: "step",
    position: { x, y },
    data: { step },
    deletable: !isTrigger(step),
    ariaLabel: names[step.kind],
  };
}

export function canvasEdge({ from, to, port }: FlowLink): Edge {
  return { id: from + "-" + port, source: from, target: to, sourceHandle: port };
}

export function graph(nodes: CanvasNode[], edges: Edge[]): FlowGraph {
  return {
    version: 1,
    nodes: nodes.map((n) => ({ id: n.id, ...n.position, step: n.data.step })),
    links: edges.map((e) => ({
      from: e.source,
      to: e.target,
      port: e.sourceHandle === "yes" || e.sourceHandle === "no" ? e.sourceHandle : "next",
    })),
  };
}

export function canLink(edges: Edge[], from: string, to: string) {
  const seen = new Set<string>();
  const stack = [to];

  while (stack.length) {
    const id = stack.pop()!;

    if (id === from) return false;

    if (seen.has(id)) continue;
    seen.add(id);

    for (const edge of edges) if (edge.source === id) stack.push(edge.target);
  }

  return true;
}
