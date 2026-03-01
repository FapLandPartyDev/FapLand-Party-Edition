import { getNodeRenderHeight, getNodeRenderWidth } from "./nodeVisuals";
import {
  createEditorId,
  type EditorEdge,
  type EditorGraphConfig,
  type EditorNode,
} from "./EditorState";

export interface Step {
  node: EditorNode;
  incoming: EditorEdge[];
  outgoing: EditorEdge[];
  routes: Step[][];
  join?: Step;
}

// Read the actual roads. Never infer gameplay order from array order or coordinates.
export function readOutline(graph: Pick<EditorGraphConfig, "nodes" | "edges" | "startNodeId">) {
  const steps = new Map<string, Step>();
  for (const node of graph.nodes)
    steps.set(node.id, { node, incoming: [], outgoing: [], routes: [] });
  for (const edge of graph.edges) {
    const from = steps.get(edge.fromNodeId);
    const to = steps.get(edge.toNodeId);
    if (!from || !to) return null;
    from.outgoing.push(edge);
    to.incoming.push(edge);
  }
  const start = steps.get(graph.startNodeId);
  if (!start || start.node.kind !== "start" || start.incoming.length) return null;
  const seen = new Set<Step>();
  function walk(first: Step, depth: number): { rows: Step[]; join?: Step } | null {
    if (depth > 64) return null;
    const rows: Step[] = [];
    let current = first;
    while (true) {
      if (seen.has(current) || (current !== start && current.node.kind === "start")) return null;
      seen.add(current);
      rows.push(current);
      if (current.node.kind === "end") return current.outgoing.length ? null : { rows };
      if (!current.outgoing.length) return null;
      let next: Step | undefined;
      if (current.outgoing.length === 1) {
        next = steps.get(current.outgoing[0].toNodeId)!;
        if (next.incoming.length > 1) return { rows, join: next };
      } else {
        for (const edge of current.outgoing) {
          const child = steps.get(edge.toNodeId)!;
          const branch =
            child.incoming.length > 1 ? { rows: [], join: child } : walk(child, depth + 1);
          if (!branch?.join || (next && next !== branch.join)) return null;
          current.routes.push(branch.rows);
          next = branch.join;
        }
        if (!next || next.incoming.length !== current.outgoing.length) return null;
        current.join = next;
      }
      current = next;
    }
  }
  const result = walk(start, 0);
  return result && !result.join && seen.size === graph.nodes.length ? result.rows : null;
}

function road(from: EditorNode, to: EditorNode): EditorEdge {
  return {
    id: createEditorId("edge"),
    fromNodeId: from.id,
    toNodeId: to.id,
    gateCost: 0,
    weight: 1,
  };
}

// Keep the original entry road (including its gate, label, weight and automation references).
export function insertSteps(
  graph: EditorGraphConfig,
  edge: EditorEdge,
  nodes: EditorNode[],
  choice = false
): EditorGraphConfig {
  const target = graph.nodes.find((n) => n.id === edge.toNodeId);
  if (!target || !nodes.length || (choice && nodes.length !== 4) || !graph.edges.includes(edge))
    return graph;
  const [fork, left, right, join] = nodes;
  const roads = choice
    ? [road(fork, left), road(fork, right), road(left, join), road(right, join), road(join, target)]
    : nodes.map((node, i) => road(node, nodes[i + 1] ?? target));
  return {
    ...graph,
    nodes: [...graph.nodes, ...nodes],
    edges: [...graph.edges.map((e) => (e === edge ? { ...e, toNodeId: fork.id } : e)), ...roads],
  };
}

export function moveStep(graph: EditorGraphConfig, step: Step, destination: EditorEdge) {
  const [entry] = step.incoming;
  const last = step.join ?? step;
  const [exit] = last.outgoing;
  if (
    step.incoming.length !== 1 ||
    last.outgoing.length !== 1 ||
    destination === entry ||
    destination === exit
  )
    return graph;
  const next = {
    ...graph,
    edges: graph.edges.map((e) => {
      if (e === entry) return { ...e, toNodeId: exit.toNodeId };
      if (e === exit) return { ...e, toNodeId: destination.toNodeId };
      if (e === destination) return { ...e, toNodeId: step.node.id };
      return e;
    }),
  };
  if (
    next.edges.some(
      (e) => e.fromNodeId === entry.fromNodeId && e.id !== entry.id && e.toNodeId === exit.toNodeId
    )
  )
    return graph;
  return readOutline(next) ? next : graph;
}

export function swapRoutes(graph: EditorGraphConfig, a: EditorEdge, b: EditorEdge) {
  if (a === b || a.fromNodeId !== b.fromNodeId) return graph;
  return { ...graph, edges: graph.edges.map((e) => (e === a ? b : e === b ? a : e)) };
}

export function canRemoveStep(graph: EditorGraphConfig, step: Step) {
  if (step.incoming.length !== 1 || step.outgoing.length !== 1) return false;
  const [exit] = step.outgoing;
  if (exit.gateCost || exit.label || (exit.weight ?? 1) !== 1) return false;
  if (
    graph.edges.some(
      (e) => e.fromNodeId === step.incoming[0].fromNodeId && e.toNodeId === exit.toNodeId
    )
  )
    return false;
  const rules = JSON.stringify(graph.automations ?? []);
  return !rules.includes(JSON.stringify(step.node.id)) && !rules.includes(JSON.stringify(exit.id));
}

export function removeStep(graph: EditorGraphConfig, step: Step) {
  if (!canRemoveStep(graph, step)) return graph;
  const [exit] = step.outgoing;
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => n !== step.node),
    edges: graph.edges
      .filter((e) => e !== exit)
      .map((e) => (e === step.incoming[0] ? { ...e, toNodeId: exit.toNodeId } : e)),
  };
}

// Reserve one lane per route, including the full width of any nested choices.
// The next shared step sits below the longest route, independent of edge lengths.
export function arrangeOutline(graph: EditorGraphConfig): EditorGraphConfig {
  const rows = readOutline(graph);
  if (!rows) return graph;
  const widths = new Map<Step[], number>();
  function measure(steps: Step[]): number {
    let width = 240;
    for (const step of steps) {
      const branches = step.routes.reduce((sum, route) => sum + measure(route), 0);
      width = Math.max(width, getNodeRenderWidth(step.node) + 64, branches);
    }
    widths.set(steps, width);
    return width;
  }
  const positions = new Map<string, { x: number; y: number }>();
  function place(steps: Step[], center: number, y: number): number {
    for (const { node, routes } of steps) {
      positions.set(node.id, { x: center - getNodeRenderWidth(node) / 2, y });
      y += getNodeRenderHeight(node) + 88;
      let left = center - routes.reduce((sum, route) => sum + widths.get(route)!, 0) / 2;
      const top = y;
      for (const route of routes) {
        const width = widths.get(route)!;
        y = Math.max(y, place(route, left + width / 2, top));
        left += width;
      }
    }
    return y;
  }
  place(rows, measure(rows) / 2, 64);
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      styleHint: { ...node.styleHint, ...positions.get(node.id) },
    })),
  };
}

// A choice travels with its nested branches and its merge.
export function sectionSteps(step: Step): Step[] {
  const result = [step];
  function visit(route: Step[]) {
    for (const child of route) {
      result.push(child);
      child.routes.forEach(visit);
    }
  }
  step.routes.forEach(visit);
  if (step.join) result.push(step.join);
  return result;
}

export function validDestinations(graph: EditorGraphConfig, step: Step) {
  const block = sectionSteps(step);
  const ids = new Set(block.map((s) => s.node.id));
  const [entry] = step.incoming;
  const last = step.join ?? step;
  const [exit] = last.outgoing;
  if (step.incoming.length !== 1 || last.outgoing.length !== 1) return new Set<string>();
  const parallel = graph.edges.find(
    (e) => e.fromNodeId === entry.fromNodeId && e.toNodeId === exit.toNodeId
  );
  return new Set(
    graph.edges
      .filter(
        (edge) =>
          !ids.has(edge.fromNodeId) && !ids.has(edge.toNodeId) && (!parallel || edge === parallel)
      )
      .map((edge) => edge.id)
  );
}

export function removeChoice(graph: EditorGraphConfig, step: Step) {
  if (!step.join || step.incoming.length !== 1 || step.join.outgoing.length !== 1) return graph;
  const ids = new Set(sectionSteps(step).map((s) => s.node.id));
  const nextId = step.join.outgoing[0].toNodeId;
  const [entry] = step.incoming;
  const removedRoads = graph.edges.filter((e) => ids.has(e.fromNodeId));
  const rules = JSON.stringify(graph.automations ?? []);
  if ([...ids, ...removedRoads.map((e) => e.id)].some((id) => rules.includes(JSON.stringify(id))))
    return graph;
  if (graph.edges.some((e) => e.fromNodeId === entry.fromNodeId && e.toNodeId === nextId))
    return graph;
  const next = {
    ...graph,
    nodes: graph.nodes.filter((n) => !ids.has(n.id)),
    edges: graph.edges
      .filter((e) => !ids.has(e.fromNodeId))
      .map((e) => (e === entry ? { ...e, toNodeId: nextId } : e)),
  };
  return readOutline(next) ? next : graph;
}
