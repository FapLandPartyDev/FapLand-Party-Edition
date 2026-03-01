import type { BoardField, GameState } from "../../game/types";

export function visibleBoardProgress(index: number, count: number, completed: boolean) {
  return completed ? 1 : Math.max(0, Math.min(1, index / Math.max(1, count - 1)));
}

export function resolveProgressIndex(
  config: GameState["config"],
  progress?: { positionNodeId?: string | null; positionIndex: number }
) {
  const graph = config.runtimeGraph;
  const byId = progress?.positionNodeId ? graph.nodeIndexById[progress.positionNodeId] : undefined;
  if (typeof byId === "number") return byId;
  const index = progress?.positionIndex;
  return typeof index === "number" && Number.isFinite(index)
    ? Math.max(0, Math.min(config.board.length - 1, Math.floor(index)))
    : (graph.nodeIndexById[graph.startNodeId] ?? 0);
}

type BoardRenderProjection = {
  board: BoardField[];
  nodeIndexById: Record<string, number>;
  displayNodeIdByNodeId: Record<string, string>;
  edges: Array<{ edgeId: string; gateCost: number; fromNodeId: string; toNodeId: string }>;
};

export function buildBoardRenderProjection(
  board: ReadonlyArray<BoardField>,
  graph: GameState["config"]["runtimeGraph"]
): BoardRenderProjection {
  const boardById = new Map(board.map((field) => [field.id, field]));
  const visibleBoard = board.filter((field) => !field.hiddenFromMap);

  if (visibleBoard.length === 0) {
    return {
      board: [...board],
      nodeIndexById: board.reduce<Record<string, number>>((acc, field, index) => {
        acc[field.id] = index;
        return acc;
      }, {}),
      displayNodeIdByNodeId: board.reduce<Record<string, string>>((acc, field) => {
        acc[field.id] = field.id;
        return acc;
      }, {}),
      edges: graph.edges.map((edge) => ({
        edgeId: edge.id,
        gateCost: edge.gateCost,
        fromNodeId: edge.fromNodeId,
        toNodeId: edge.toNodeId,
      })),
    };
  }

  const resolveVisibleNodeId = (nodeId: string): string | null => {
    const visited = new Set<string>();
    let currentNodeId: string | null = nodeId;
    while (currentNodeId) {
      if (visited.has(currentNodeId)) return null;
      visited.add(currentNodeId);
      const field = boardById.get(currentNodeId);
      if (!field) return null;
      if (!field.hiddenFromMap) return field.id;
      const outgoingEdgeIds: string[] = graph.outgoingEdgeIdsByNodeId[currentNodeId] ?? [];
      if (outgoingEdgeIds.length !== 1) return null;
      currentNodeId = graph.edgesById[outgoingEdgeIds[0] ?? ""]?.toNodeId ?? null;
    }
    return null;
  };

  const displayNodeIdByNodeId = board.reduce<Record<string, string>>((acc, field) => {
    const resolved = field.hiddenFromMap ? resolveVisibleNodeId(field.id) : field.id;
    if (resolved) {
      acc[field.id] = resolved;
    }
    return acc;
  }, {});

  const projectedEdges = graph.edges.flatMap((edge) => {
    const fromField = boardById.get(edge.fromNodeId);
    if (!fromField || fromField.hiddenFromMap) return [];
    const fromNodeId = displayNodeIdByNodeId[edge.fromNodeId];
    const toNodeId = displayNodeIdByNodeId[edge.toNodeId];
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return [];
    return [{ edgeId: edge.id, gateCost: edge.gateCost, fromNodeId, toNodeId }];
  });

  return {
    board: visibleBoard,
    nodeIndexById: visibleBoard.reduce<Record<string, number>>((acc, field, index) => {
      acc[field.id] = index;
      return acc;
    }, {}),
    displayNodeIdByNodeId,
    edges: projectedEdges,
  };
}
