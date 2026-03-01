import { cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorCanvas } from "./EditorCanvas";
import type { EditorGraphConfig, EditorSelectionState, ViewportState } from "./EditorState";
import { MAP_EDITOR_DRAG_TYPE, serializeMapEditorDragItem } from "./mapEditorDrag";

const baseConfig: EditorGraphConfig = {
  mode: "graph",
  startNodeId: "start",
  nodes: [
    {
      id: "start",
      name: "Start",
      kind: "start",
      styleHint: { x: 100, y: 100, width: 200, height: 80 },
    },
    {
      id: "end",
      name: "End",
      kind: "end",
      styleHint: { x: 400, y: 100, width: 200, height: 80 },
    },
  ],
  edges: [
    {
      id: "edge-1",
      fromNodeId: "start",
      toNodeId: "end",
      gateCost: 0,
      weight: 1,
    },
  ],
  textAnnotations: [],
  randomRoundPools: [],
  cumRoundRefs: [],
  pathChoiceTimeoutMs: 6000,
  perkSelection: { optionsPerPick: 3, triggerChancePerCompletedRound: 0.35 },
  perkPool: { enabledPerkIds: [], enabledAntiPerkIds: [] },
  intermediarySelection: { minPerTriggeredRound: 1, maxPerTriggeredRound: 1 },
  probabilityScaling: {
    initialIntermediaryProbability: 0,
    initialAntiPerkProbability: 0,
    intermediaryIncreasePerRound: 0.02,
    antiPerkIncreasePerRound: 0.015,
    maxIntermediaryProbability: 1,
    maxAntiPerkProbability: 0.75,
  },
  resetIntermediaryProbabilityAfterTrigger: false,
  resetAntiPerkProbabilityAfterTrigger: false,
  economy: { startingMoney: 120, scorePerCumRoundSuccess: 420 },
  dice: { min: 1, max: 6 },
  allowPausingDuringFinalCumRound: false,
  disableDiceAnimation: false,
  saveMode: "none",
  style: {},
  music: { tracks: [], loop: true },
};

const selection: EditorSelectionState = {
  selectedNodeIds: [],
  primaryNodeId: null,
  selectedEdgeId: null,
  selectedTextAnnotationId: null,
};

const viewport: ViewportState = {
  x: 0,
  y: 0,
  zoom: 1,
};

describe("EditorCanvas", () => {
  afterEach(() => {
    cleanup();
  });

  it("commits a drag once using displacement from the initial press", () => {
    const move = vi.fn();
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={move}
        snapToGrid
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const node = container.querySelector('[data-node-id="start"]')!;
    fireEvent.mouseDown(node, { button: 0, clientX: 140, clientY: 120 });
    for (let i = 1; i <= 12; i++)
      fireEvent.mouseMove(window, { clientX: 140 + i * 4, clientY: 120 });
    expect(move).not.toHaveBeenCalled();
    fireEvent.mouseUp(window, { button: 0, clientX: 188, clientY: 120 });
    expect(move).toHaveBeenCalledExactlyOnceWith(["start"], 48, 0);
  });

  it("renders directional edges trimmed to node borders", () => {
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const edgeLine = container.querySelector<SVGLineElement>(
      '[data-edge-id="edge-1"] .editor-edge-line'
    );
    expect(edgeLine).not.toBeNull();
    expect(edgeLine?.getAttribute("x1")).toBe("300");
    expect(edgeLine?.getAttribute("y1")).toBe("140");
    expect(edgeLine?.getAttribute("x2")).toBe("400");
    expect(edgeLine?.getAttribute("y2")).toBe("140");
    expect(edgeLine?.getAttribute("marker-end")).toMatch(/^url\(#.+-editor-edge-arrow\)$/);
  });

  it("applies custom node color overrides", () => {
    const config: EditorGraphConfig = {
      ...baseConfig,
      nodes: baseConfig.nodes.map((node) =>
        node.id === "start" ? { ...node, styleHint: { ...node.styleHint, color: "#10b981" } } : node
      ),
    };

    const { container } = render(
      <EditorCanvas
        config={config}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const borderRect = container.querySelector<SVGRectElement>(
      '[data-node-id="start"] .editor-node-border'
    );
    const secondaryLabel = container.querySelectorAll<SVGTextElement>(
      '[data-node-id="start"] text'
    )[1];
    expect(borderRect?.getAttribute("stroke")).toBe("#10b981");
    expect(secondaryLabel?.getAttribute("fill")).toBe("#10b981");
  });

  it("scales node geometry and edge trimming from styleHint.size", () => {
    const config: EditorGraphConfig = {
      ...baseConfig,
      nodes: [
        {
          ...baseConfig.nodes[0]!,
          styleHint: { ...baseConfig.nodes[0]!.styleHint, size: 1.5 },
        },
        {
          ...baseConfig.nodes[1]!,
          styleHint: { ...baseConfig.nodes[1]!.styleHint, x: 520 },
        },
      ],
    };

    const { container } = render(
      <EditorCanvas
        config={config}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const borderRect = container.querySelector<SVGRectElement>(
      '[data-node-id="start"] .editor-node-border'
    );
    const edgeLine = container.querySelector<SVGLineElement>(
      '[data-edge-id="edge-1"] .editor-edge-line'
    );

    expect(borderRect?.getAttribute("width")).toBe("300");
    expect(borderRect?.getAttribute("height")).toBe("120");
    expect(edgeLine).not.toBeNull();
    expect(Number(edgeLine?.getAttribute("x1"))).toBe(400);
    expect(Number(edgeLine?.getAttribute("x2"))).toBe(520);
    expect(Number(edgeLine?.getAttribute("y1"))).toBeGreaterThan(140);
    expect(Number(edgeLine?.getAttribute("y2"))).toBeGreaterThan(140);
  });

  it("renders text annotations with custom color and size", () => {
    const config: EditorGraphConfig = {
      ...baseConfig,
      textAnnotations: [
        {
          id: "text-1",
          text: "Take the safe path",
          styleHint: { x: 240, y: 260, color: "#10b981", size: 22 },
        },
      ],
    };

    const { getByTestId } = render(
      <EditorCanvas
        config={config}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const text = getByTestId("editor-map-text-annotation");
    expect(text.textContent).toBe("Take the safe path");
    expect(text.getAttribute("fill")).toBe("#10b981");
    expect(text.getAttribute("font-size")).toBe("22");
  });

  it("applies parallax offset to background media while panning", () => {
    const config: EditorGraphConfig = {
      ...baseConfig,
      style: {
        background: {
          kind: "image",
          uri: "app://media/%2Ftmp%2Fmap.png",
          fit: "cover",
          position: "center",
          opacity: 0.55,
          blur: 0,
          dim: 0.35,
          scale: 1,
          offsetX: 5,
          offsetY: -5,
          motion: "parallax",
          parallaxStrength: 0.2,
        },
      },
    };

    const { getByTestId } = render(
      <EditorCanvas
        config={config}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={{ x: 100, y: -50, zoom: 1 }}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const image = getByTestId("map-background-media").querySelector("img");
    expect(image?.style.transform).toContain(
      "translate(calc(-15px + var(--map-parallax-x, 0px)), calc(5px + var(--map-parallax-y, 0px)))"
    );
  });

  it("places text annotations with the text tool", () => {
    const onPlaceTextAtWorld = vi.fn();
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="text"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={onPlaceTextAtWorld}
      />
    );

    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    fireEvent.mouseDown(svg!, { button: 0, clientX: 300, clientY: 180 });
    expect(onPlaceTextAtWorld).toHaveBeenCalledWith(300, 180);
  });

  it("selects text annotations on click", () => {
    const onSelectionChange = vi.fn();
    const config: EditorGraphConfig = {
      ...baseConfig,
      textAnnotations: [
        {
          id: "text-1",
          text: "Take the safe path",
          styleHint: { x: 240, y: 260, color: "#10b981", size: 22 },
        },
      ],
    };

    const { getByTestId } = render(
      <EditorCanvas
        config={config}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={onSelectionChange}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    fireEvent.mouseDown(getByTestId("editor-map-text-annotation"), {
      button: 0,
      clientX: 240,
      clientY: 260,
    });
    expect(onSelectionChange).toHaveBeenCalledWith({
      selectedNodeIds: [],
      primaryNodeId: null,
      selectedEdgeId: null,
      selectedTextAnnotationId: "text-1",
    });
  });

  it("opens the quick-add node menu from a node plus handle", () => {
    const { container, getByRole } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        snapToGrid={true}
        spacePanActive={false}
        quickAddTileOptions={[
          {
            kind: "path",
            label: "Path",
            color: "#94a3b8",
          },
        ]}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
        onQuickAddConnectedNode={vi.fn()}
      />
    );

    const handle = container.querySelector(".editor-node-add-handle-circle");
    expect(handle).not.toBeNull();
    fireEvent.mouseDown(handle!, { button: 0, clientX: 304, clientY: 140 });
    fireEvent.mouseUp(window, { button: 0, clientX: 305, clientY: 141 });

    expect(getByRole("menu", { name: "Quick add node" })).not.toBeNull();
    expect(getByRole("menuitem", { name: /Path/i })).not.toBeNull();
  });

  it("drags from a node plus handle to add a connected snapped path node", () => {
    const onQuickAddConnectedNode = vi.fn();
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        snapToGrid={true}
        spacePanActive={false}
        quickAddTileOptions={[
          {
            kind: "path",
            label: "Path",
            color: "#94a3b8",
          },
        ]}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
        onQuickAddConnectedNode={onQuickAddConnectedNode}
      />
    );

    const handle = container.querySelector(".editor-node-add-handle-circle");
    expect(handle).not.toBeNull();
    fireEvent.mouseDown(handle!, { button: 0, clientX: 304, clientY: 140 });
    fireEvent.mouseMove(window, { clientX: 390, clientY: 230 });
    fireEvent.mouseUp(window, { button: 0, clientX: 390, clientY: 230 });

    expect(onQuickAddConnectedNode).toHaveBeenCalledWith("start", "path", 384, 240);
  });

  it("keeps the visible grid aligned to world coordinates while panning and zooming", () => {
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={{ x: 13, y: -11, zoom: 1.5 }}
        showGrid={true}
        snapToGrid={true}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const pattern = container.querySelector<SVGPatternElement>("#editor-grid-pattern");
    expect(pattern?.getAttribute("width")).toBe("72");
    expect(pattern?.getAttribute("height")).toBe("72");
    expect(pattern?.getAttribute("x")).toBe("13");
    expect(pattern?.getAttribute("y")).toBe("61");
  });

  it("drops sidebar nodes, rounds, and heroes at viewport-correct world coordinates", () => {
    const onPlaceNodeAtWorld = vi.fn();
    const onDropRoundAtWorld = vi.fn();
    const onDropHeroAtWorld = vi.fn();
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={{ x: 20, y: 40, zoom: 2 }}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={onPlaceNodeAtWorld}
        onPlaceHeroChainAtWorld={vi.fn()}
        onDropHeroAtWorld={onDropHeroAtWorld}
        isHeroPlacementActive={false}
        onDropRoundAtWorld={onDropRoundAtWorld}
        onPlaceTextAtWorld={vi.fn()}
      />
    );

    const canvas = container.firstElementChild!;
    const drop = (payload: string) => {
      const dataTransfer = {
        types: [MAP_EDITOR_DRAG_TYPE],
        dropEffect: "none",
        getData: (type: string) => (type === MAP_EDITOR_DRAG_TYPE ? payload : ""),
      };
      fireEvent.dragOver(canvas, { clientX: 220, clientY: 240, dataTransfer });
      const dropEvent = createEvent.drop(canvas, { dataTransfer });
      Object.defineProperties(dropEvent, {
        clientX: { value: 220 },
        clientY: { value: 240 },
      });
      fireEvent(canvas, dropEvent);
    };

    drop(serializeMapEditorDragItem({ type: "node", nodeKind: "safePoint" }));
    drop(serializeMapEditorDragItem({ type: "round", roundId: "round-12" }));
    drop(serializeMapEditorDragItem({ type: "hero", heroId: "hero-4" }));

    expect(onPlaceNodeAtWorld).toHaveBeenCalledWith("safePoint", 100, 100);
    expect(onDropRoundAtWorld).toHaveBeenCalledWith("round-12", 100, 100);
    expect(onDropHeroAtWorld).toHaveBeenCalledWith("hero-4", 100, 100);
  });

  it("opens node actions only from a right click", () => {
    const onContextMenu = vi.fn();
    const { container } = render(
      <EditorCanvas
        config={baseConfig}
        selection={selection}
        connectFromNodeId={null}
        tool="select"
        activePlacementKind={null}
        viewport={viewport}
        showGrid={false}
        spacePanActive={false}
        onViewportChange={vi.fn()}
        onSelectionChange={vi.fn()}
        onSetConnectFrom={vi.fn()}
        onMoveNodes={vi.fn()}
        onMoveTextAnnotation={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdgeBetween={vi.fn()}
        onDeleteSelection={vi.fn()}
        onPlaceNodeAtWorld={vi.fn()}
        onPlaceHeroChainAtWorld={vi.fn()}
        isHeroPlacementActive={false}
        onPlaceTextAtWorld={vi.fn()}
        onContextMenu={onContextMenu}
      />
    );

    const startNode = container.querySelector('[data-node-id="start"]')!;
    fireEvent.mouseDown(startNode, { button: 0, clientX: 140, clientY: 120 });
    fireEvent.mouseUp(window, { button: 0, clientX: 140, clientY: 120 });
    expect(onContextMenu).not.toHaveBeenCalled();

    fireEvent.contextMenu(startNode, { clientX: 140, clientY: 120 });
    expect(onContextMenu).toHaveBeenCalledWith({
      kind: "node",
      nodeId: "start",
      screenX: 140,
      screenY: 120,
    });
  });
});
