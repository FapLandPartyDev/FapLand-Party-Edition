import { describe, expect, it } from "vitest";
import { ZGraphBoardConfig } from "../../game/playlistSchema";
import { toEditorGraphConfig, toGraphBoardConfig, type EditorNode } from "./EditorState";
import {
  arrangeOutline,
  insertSteps,
  moveStep,
  readOutline,
  removeChoice,
  validDestinations,
  removeStep,
  swapRoutes,
} from "./outline";

function initial() {
  return toEditorGraphConfig(
    ZGraphBoardConfig.parse({
      mode: "graph",
      startNodeId: "start",
      nodes: [
        { id: "end", name: "End", kind: "end" },
        { id: "start", name: "Start", kind: "start" },
      ],
      edges: [
        {
          id: "entry",
          fromNodeId: "start",
          toNodeId: "end",
          label: "Pass",
          gateCost: 50,
          weight: 2,
        },
      ],
    })
  );
}
const path = (id: string): EditorNode => ({ id, name: id, kind: "path" });
const fork = (prefix: string) => ["choice", "camp", "lake", "merge"].map((s) => path(prefix + s));
describe("Build outline", () => {
  it("lays out nested routes in gameplay order and preserves gate identity through export", () => {
    const base = initial();
    const first = insertSteps(base, base.edges[0], fork("outer"), true);
    const inner = insertSteps(first, first.edges[1], fork("inner"), true);
    const graph = arrangeOutline(inner);
    const rows = readOutline(graph)!;
    expect(rows.map((s) => s.node.id)).toEqual(["start", "outerchoice", "outermerge", "end"]);
    expect(rows[1].routes[0][0].routes[1][0].node.id).toBe("innerlake");
    expect(rows[2].node.styleHint!.y).toBeGreaterThan(rows[1].routes[0][2].node.styleHint!.y!);
    expect(new Set(graph.nodes.map((n) => JSON.stringify(n.styleHint))).size).toBe(
      graph.nodes.length
    );
    expect(toGraphBoardConfig(graph).edges[0]).toMatchObject({
      id: "entry",
      label: "Pass",
      gateCost: 50,
      weight: 2,
      toNodeId: "outerchoice",
    });
    expect(base.edges[0].toNodeId).toBe("end");
  });
  it("moves an individual step, swaps whole branches and reconnects a removed step", () => {
    const base = initial();
    const first = insertSteps(base, base.edges[0], fork(""), true);
    const extra = insertSteps(first, first.edges[1], [path("rest")]);
    const [a, b] = readOutline(extra)![1].outgoing;
    const swapped = swapRoutes(extra, a, b);
    const choice = readOutline(swapped)![1];
    expect(choice.routes[1].map((s) => s.node.id)).toEqual(["rest", "camp"]);
    const moved = moveStep(swapped, choice.routes[1][0], choice.outgoing[0]);
    expect(readOutline(moved)![1].routes[0].map((s) => s.node.id)).toEqual(["rest", "lake"]);
    const removed = removeStep(moved, readOutline(moved)![1].routes[0][0]);
    expect(readOutline(removed)![1].routes[0].map((s) => s.node.id)).toEqual(["lake"]);
    expect(removed.edges).toHaveLength(first.edges.length);
  });
  it("moves a choice with both branches and rejects a drop inside itself", () => {
    const base = initial();
    const first = insertSteps(base, base.edges[0], [path("rest")]);
    const graph = insertSteps(first, first.edges[0], fork(""), true);
    const choice = readOutline(graph)![1];
    expect(moveStep(graph, choice, choice.outgoing[0])).toBe(graph);
    const moved = moveStep(graph, choice, readOutline(graph)![3].outgoing[0]);
    expect(readOutline(moved)!.map((s) => s.node.id)).toEqual([
      "start",
      "rest",
      "choice",
      "merge",
      "end",
    ]);
    expect(readOutline(moved)![2].routes).toHaveLength(2);
  });
  it("filters self-drops and protects rules when removing a complete choice", () => {
    const base = initial();
    const first = insertSteps(base, base.edges[0], [path("rest")]);
    const graph = insertSteps(first, first.edges[0], fork(""), true);
    const choice = readOutline(graph)![1];
    expect([...validDestinations(graph, choice)]).toEqual([first.edges[1].id]);
    expect(removeChoice(graph, choice)).toEqual(first);
    const linked = {
      ...graph,
      automations: [{ scope: { kind: "node", nodeId: "camp" } }] as typeof graph.automations,
    };
    expect(removeChoice(linked, choice)).toBe(linked);
  });
  it("leaves cyclic, disconnected and separate-ending maps to Design", () => {
    const base = initial();
    expect(readOutline({ ...base, nodes: [...base.nodes, path("alone")] })).toBeNull();
    expect(
      readOutline({
        ...base,
        edges: [...base.edges, { id: "loop", fromNodeId: "end", toNodeId: "start" }],
      })
    ).toBeNull();
    expect(
      readOutline({
        ...base,
        nodes: [...base.nodes, { ...base.nodes[0], id: "end2" }],
        edges: [...base.edges, { id: "second", fromNodeId: "start", toNodeId: "end2" }],
      })
    ).toBeNull();
  });
  it.each([50, 250, 1000])("keeps all %i steps reachable after arrangement", (count) => {
    const base = initial();
    const graph = insertSteps(
      base,
      base.edges[0],
      Array.from({ length: count }, (_, i) => path(String(i)))
    );
    expect(readOutline(arrangeOutline(graph))).toHaveLength(count + 2);
  });
});
