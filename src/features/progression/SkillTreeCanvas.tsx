import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type Ref,
} from "react";
import { useLingui } from "@lingui/react/macro";
import type { SkillBranchId } from "../../game/progression";
import {
  BRANCH_VISUALS,
  CORE_RADIUS,
  NODE_RADIUS,
  TIER_RADII,
  TREE_VIEWBOX,
  getRequirementProgress,
  getSkillNodeState,
  hexagonPoints,
  wrapSkillName,
  type SkillNodeLayout,
  type SkillNodeState,
  type SkillTreeLayout,
} from "./skillTree";
import {
  clampSkillTreeScale,
  createLatestFrameScheduler,
  getReadableSkillTreeScale,
  getSkillTreeCameraCssTransform,
  measureSkillTreeViewport,
  skillTreeScreenDeltaToWorld,
  skillTreeScreenToWorld,
  zoomSkillTreeAt,
  type SkillTreeCamera,
  type SkillTreeViewport,
} from "./skillTreeCamera";

export type CameraRequest = {
  x: number;
  y: number;
  scale: number;
  /** Bump to re-trigger a camera move to the same spot. */
  nonce: number;
};

export type SkillTreeCanvasProps = {
  layout: SkillTreeLayout;
  skillRanks: Readonly<Record<string, number>>;
  disabledSkillIds: ReadonlySet<string>;
  branchRanks: Record<SkillBranchId, number>;
  spentSkillPoints: number;
  unspentSkillPoints: number;
  branchNames: Record<SkillBranchId, string>;
  level: number;
  levelRatio: number;
  selectedSkillId: string | null;
  hoveredBranch: SkillBranchId | null;
  burstSkillId: string | null;
  cameraRequest: CameraRequest;
  onSelectSkill: (skillId: string) => void;
  onPurchaseSkill: (skillId: string) => void;
  onRecenter: () => void;
};

type NodeInfo = { rank: number; state: SkillNodeState; unlocked: boolean; canBuy: boolean };

const NODE_STATE_OPACITY: Record<SkillNodeState, number> = {
  locked: 0.4,
  available: 1,
  ranked: 1,
  maxed: 1,
  muted: 0.65,
};

const HEX_OUTER = hexagonPoints(NODE_RADIUS);
const HEX_INNER = hexagonPoints(NODE_RADIUS - 7);
const VIEWBOX = `${TREE_VIEWBOX.minX} ${TREE_VIEWBOX.minY} ${TREE_VIEWBOX.size} ${TREE_VIEWBOX.size}`;
const RANK_ARC_CIRCUMFERENCE = 2 * Math.PI * (NODE_RADIUS + 5);

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

function getRimColor(state: SkillNodeState, accent: string): string {
  if (state === "muted") return "#fb7185";
  if (state === "maxed") return "#fde68a";
  if (state === "locked") return "rgba(148,163,184,0.55)";
  return accent;
}

/**
 * The tree is drawn in stacked layers inside one GPU-composited camera layer:
 * SVG for shapes, HTML for every text, and HTML elements that only animate
 * `transform`/`opacity` for the looping effects.
 *
 * - Pan and zoom only change the camera layer's CSS transform, so the compositor
 *   moves the tree without React, layout or repaint work.
 * - SVG text is re-laid out whenever an ancestor's scale changes, so text lives in
 *   HTML, whose layout is independent of transforms.
 * - The effects never invalidate paint, so idle animations cost no rasterization.
 * - No SVG filters are used: a filter on dozens of nodes made every repaint
 *   expensive enough to drop frames.
 */
export function SkillTreeCanvas({
  layout,
  skillRanks,
  disabledSkillIds,
  branchRanks,
  spentSkillPoints,
  unspentSkillPoints,
  branchNames,
  level,
  levelRatio,
  selectedSkillId,
  hoveredBranch,
  burstSkillId,
  cameraRequest,
  onSelectSkill,
  onPurchaseSkill,
  onRecenter,
}: SkillTreeCanvasProps) {
  const { t } = useLingui();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const viewportElementRef = useRef<HTMLDivElement | null>(null);
  const cameraLayerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<SkillTreeCamera>({ x: 0, y: 0, scale: 1 });
  const queuedCameraRef = useRef<SkillTreeCamera | null>(null);
  const viewportRef = useRef<SkillTreeViewport | null>(null);
  const initialCameraAppliedRef = useRef(false);
  const cameraSchedulerRef = useRef<ReturnType<
    typeof createLatestFrameScheduler<SkillTreeCamera>
  > | null>(null);
  const cameraAnimationFrameRef = useRef(0);
  const wheelSettledTimeoutRef = useRef(0);
  const movementReasonsRef = useRef(new Set<"drag" | "wheel" | "animation">());
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef({ x: 0, y: 0, flip: false });
  const dragRef = useRef<{ pointerId: number; clientX: number; clientY: number; moved: boolean }>({
    pointerId: -1,
    clientX: 0,
    clientY: 0,
    moved: false,
  });
  const [isPanning, setIsPanning] = useState(false);
  const [hoveredSkillId, setHoveredSkillId] = useState<string | null>(null);

  const progressContext = useMemo(
    () => ({ branchRanks, spentSkillPoints }),
    [branchRanks, spentSkillPoints]
  );

  const nodeStates = useMemo(() => {
    const states = new Map<string, NodeInfo>();
    for (const node of layout.nodes) {
      const rank = Math.max(0, Math.floor(skillRanks[node.id] ?? 0));
      const { unlocked } = getRequirementProgress(node.skill, progressContext);
      const state = getSkillNodeState(node.skill, {
        rank,
        isDisabled: disabledSkillIds.has(node.id),
        unlocked,
      });
      states.set(node.id, {
        rank,
        state,
        unlocked,
        canBuy: unlocked && rank < node.skill.maxRank && unspentSkillPoints > 0,
      });
    }
    return states;
  }, [layout.nodes, skillRanks, disabledSkillIds, progressContext, unspentSkillPoints]);

  /* ─── Camera ─────────────────────────────────────────────── */

  const applyCameraTransform = useCallback((): void => {
    const layer = cameraLayerRef.current;
    const viewport = viewportRef.current;
    if (!layer || !viewport) return;
    layer.style.setProperty("--skill-tree-unit", String(1 / viewport.worldUnitsPerPixel));
    layer.style.transform = getSkillTreeCameraCssTransform(cameraRef.current, viewport);
  }, []);

  /**
   * A whole-tree fit is unreadable on short screens, so the first framing zooms
   * to a fixed on-screen node size instead. `scale: 0` asks for that framing.
   */
  const updateViewportMeasurement = useCallback((): SkillTreeViewport | null => {
    const element = viewportElementRef.current;
    if (!element) return null;
    const viewport = measureSkillTreeViewport(element.getBoundingClientRect());
    viewportRef.current = viewport;
    return viewport;
  }, []);

  const setCameraMoving = useCallback(
    (reason: "drag" | "wheel" | "animation", moving: boolean): void => {
      if (moving) movementReasonsRef.current.add(reason);
      else movementReasonsRef.current.delete(reason);
      canvasRef.current?.classList.toggle(
        "skill-tree-camera-moving",
        movementReasonsRef.current.size > 0
      );
    },
    []
  );

  // Camera movement stays outside React state and only touches a composited CSS
  // transform, so neither React nor the paint pipeline runs at pointer frequency.
  const commitCamera = useCallback(
    (next: SkillTreeCamera): void => {
      queuedCameraRef.current = null;
      cameraRef.current = next;
      applyCameraTransform();
    },
    [applyCameraTransform]
  );

  useLayoutEffect(() => {
    const scheduler = createLatestFrameScheduler<SkillTreeCamera>(
      requestAnimationFrame,
      cancelAnimationFrame,
      commitCamera
    );
    cameraSchedulerRef.current = scheduler;
    return () => {
      scheduler.cancel();
      cameraSchedulerRef.current = null;
    };
  }, [commitCamera]);

  const scheduleCamera = useCallback((next: SkillTreeCamera): void => {
    queuedCameraRef.current = next;
    cameraSchedulerRef.current?.schedule(next);
  }, []);

  const flushScheduledCamera = useCallback((): void => {
    cameraSchedulerRef.current?.flush();
  }, []);

  useLayoutEffect(() => {
    updateViewportMeasurement();
    applyCameraTransform();
    const element = viewportElementRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      updateViewportMeasurement();
      applyCameraTransform();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [applyCameraTransform, updateViewportMeasurement]);

  useLayoutEffect(() => {
    flushScheduledCamera();
    if (cameraAnimationFrameRef.current !== 0) {
      cancelAnimationFrame(cameraAnimationFrameRef.current);
      cameraAnimationFrameRef.current = 0;
    }
    const viewport = viewportRef.current ?? updateViewportMeasurement();
    const target = {
      x: cameraRequest.x,
      y: cameraRequest.y,
      scale:
        cameraRequest.scale <= 0
          ? getReadableSkillTreeScale(viewport?.rendered ?? 0)
          : clampSkillTreeScale(cameraRequest.scale),
    };
    // The initial frame must be immediately usable. Later navigation requests retain
    // their glide animation unless the user requested reduced motion.
    if (!initialCameraAppliedRef.current || !viewport || prefersReducedMotion()) {
      initialCameraAppliedRef.current = true;
      commitCamera(target);
      setCameraMoving("animation", false);
      return;
    }
    setCameraMoving("animation", true);
    // Time-based easing keeps the glide duration identical on 60 Hz and 165 Hz displays.
    let previousTime: number | null = null;
    const step = (time: number): void => {
      const elapsed = previousTime === null ? 1000 / 60 : Math.min(64, time - previousTime);
      previousTime = time;
      const blend = 1 - Math.pow(1 - 0.18, elapsed / (1000 / 60));
      const current = queuedCameraRef.current ?? cameraRef.current;
      const next = {
        x: current.x + (target.x - current.x) * blend,
        y: current.y + (target.y - current.y) * blend,
        scale: current.scale + (target.scale - current.scale) * blend,
      };
      const settled =
        Math.abs(target.x - next.x) < 0.5 &&
        Math.abs(target.y - next.y) < 0.5 &&
        Math.abs(target.scale - next.scale) < 0.002;
      commitCamera(settled ? target : next);
      if (settled) {
        cameraAnimationFrameRef.current = 0;
        setCameraMoving("animation", false);
      } else {
        cameraAnimationFrameRef.current = requestAnimationFrame(step);
      }
    };
    cameraAnimationFrameRef.current = requestAnimationFrame(step);
    return () => {
      if (cameraAnimationFrameRef.current !== 0) {
        cancelAnimationFrame(cameraAnimationFrameRef.current);
        cameraAnimationFrameRef.current = 0;
      }
      setCameraMoving("animation", false);
    };
  }, [
    cameraRequest,
    commitCamera,
    flushScheduledCamera,
    setCameraMoving,
    updateViewportMeasurement,
  ]);

  useEffect(
    () => () => {
      if (cameraAnimationFrameRef.current !== 0) {
        cancelAnimationFrame(cameraAnimationFrameRef.current);
      }
      if (wheelSettledTimeoutRef.current !== 0) {
        window.clearTimeout(wheelSettledTimeoutRef.current);
      }
    },
    []
  );

  const screenToWorld = useCallback(
    (
      clientX: number,
      clientY: number,
      camera: SkillTreeCamera = cameraRef.current
    ): { x: number; y: number } | null => {
      const viewport = viewportRef.current;
      return viewport ? skillTreeScreenToWorld(clientX, clientY, viewport, camera) : null;
    },
    []
  );

  const screenDeltaToWorld = useCallback(
    (deltaX: number, deltaY: number, camera: SkillTreeCamera) => {
      const viewport = viewportRef.current;
      return viewport
        ? skillTreeScreenDeltaToWorld(deltaX, deltaY, viewport, camera)
        : { x: deltaX, y: deltaY };
    },
    []
  );

  useEffect(() => {
    const element = viewportElementRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const current = queuedCameraRef.current ?? cameraRef.current;
      const nextScale = clampSkillTreeScale(current.scale * (event.deltaY > 0 ? 0.88 : 1.14));
      if (nextScale === current.scale) return;
      const anchor = screenToWorld(event.clientX, event.clientY, current);
      setCameraMoving("wheel", true);
      if (wheelSettledTimeoutRef.current !== 0) {
        window.clearTimeout(wheelSettledTimeoutRef.current);
      }
      wheelSettledTimeoutRef.current = window.setTimeout(() => {
        wheelSettledTimeoutRef.current = 0;
        setCameraMoving("wheel", false);
      }, 120);
      if (!anchor) {
        scheduleCamera({ ...current, scale: nextScale });
        return;
      }
      scheduleCamera(zoomSkillTreeAt(current, anchor, nextScale));
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [scheduleCamera, screenToWorld, setCameraMoving]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    flushScheduledCamera();
    updateViewportMeasurement();
    dragRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      moved: false,
    };
    setIsPanning(true);
    setCameraMoving("drag", true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.clientX;
    const deltaY = event.clientY - drag.clientY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 4) return;
    drag.moved = true;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    const previous = queuedCameraRef.current ?? cameraRef.current;
    const worldDelta = screenDeltaToWorld(deltaX, deltaY, previous);
    scheduleCamera({
      x: previous.x - worldDelta.x,
      y: previous.y - worldDelta.y,
      scale: previous.scale,
    });
  };

  const endPointer = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragRef.current.pointerId !== event.pointerId) return;
    dragRef.current.pointerId = -1;
    flushScheduledCamera();
    setIsPanning(false);
    setCameraMoving("drag", false);
  };

  const zoomBy = (factor: number): void => {
    flushScheduledCamera();
    const previous = cameraRef.current;
    commitCamera({ ...previous, scale: clampSkillTreeScale(previous.scale * factor) });
  };

  const moveTooltip = (x: number, y: number, flip: boolean): void => {
    cursorRef.current = { x, y, flip };
    const tooltip = tooltipRef.current;
    if (!tooltip) return;
    tooltip.style.transform = getTooltipTransform(x, y, flip);
  };

  const setTooltipElement = useCallback((tooltip: HTMLDivElement | null): void => {
    tooltipRef.current = tooltip;
    if (!tooltip) return;
    const { x, y, flip } = cursorRef.current;
    tooltip.style.transform = getTooltipTransform(x, y, flip);
  }, []);

  // Stable node callbacks keep memoized nodes from re-rendering on unrelated updates.
  const handlersRef = useRef({ onSelectSkill, onPurchaseSkill });
  useLayoutEffect(() => {
    handlersRef.current = { onSelectSkill, onPurchaseSkill };
  }, [onSelectSkill, onPurchaseSkill]);
  const nodeHandlers = useMemo<NodeHandlers>(
    () => ({
      select: (skillId) => {
        if (dragRef.current.moved) return;
        handlersRef.current.onSelectSkill(skillId);
      },
      selectAndBuy: (skillId, canBuy) => {
        handlersRef.current.onSelectSkill(skillId);
        if (canBuy) handlersRef.current.onPurchaseSkill(skillId);
      },
      buy: (skillId) => handlersRef.current.onPurchaseSkill(skillId),
      hover: (skillId) => setHoveredSkillId(skillId),
      unhover: (skillId) => setHoveredSkillId((current) => (current === skillId ? null : current)),
      focus: (worldX, worldY, element) => {
        // Only keyboard focus pans; a mouse click must not move the node under the cursor.
        if (dragRef.current.pointerId !== -1) return;
        let keyboardFocus = true;
        try {
          keyboardFocus = element.matches(":focus-visible");
        } catch {
          // Older engines without :focus-visible: treat every focus as keyboard focus.
        }
        if (!keyboardFocus) return;
        const viewportElement = viewportElementRef.current;
        if (!viewportElement) return;
        const bounds = viewportElement.getBoundingClientRect();
        const nodeRect = element.getBoundingClientRect();
        const margin = 24;
        const fullyVisible =
          nodeRect.left >= bounds.left + margin &&
          nodeRect.right <= bounds.right - margin &&
          nodeRect.top >= bounds.top + margin &&
          nodeRect.bottom <= bounds.bottom - margin;
        // Undo any native focus scroll of the overflow-hidden canvas; the camera owns panning.
        if (canvasRef.current) {
          canvasRef.current.scrollTop = 0;
          canvasRef.current.scrollLeft = 0;
        }
        if (fullyVisible) return;
        flushScheduledCamera();
        // The tree view box is centred on the origin, so camera x/y is the world point
        // shown at the centre of the viewport.
        commitCamera({ x: worldX, y: worldY, scale: cameraRef.current.scale });
      },
    }),
    [commitCamera, flushScheduledCamera]
  );

  /* ─── Rendering ──────────────────────────────────────────── */

  const hoveredNode = hoveredSkillId ? layout.nodeById.get(hoveredSkillId) : null;
  const selectedNode = selectedSkillId ? layout.nodeById.get(selectedSkillId) : null;
  const burstNode = burstSkillId ? layout.nodeById.get(burstSkillId) : null;

  return (
    <div
      ref={canvasRef}
      className="skill-tree-canvas relative h-full w-full overflow-hidden rounded-3xl border border-white/10 bg-[radial-gradient(circle_at_center,rgba(76,29,149,0.28),rgba(3,2,12,0.94)_70%)]"
    >
      <div
        ref={viewportElementRef}
        className={`absolute inset-0 touch-none select-none ${isPanning ? "cursor-grabbing" : "cursor-grab"}`}
        onPointerDown={handlePointerDown}
        onPointerMove={(event) => {
          handlePointerMove(event);
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left;
          moveTooltip(x, event.clientY - rect.top, x > rect.width * 0.6);
        }}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={endPointer}
      >
        <div ref={cameraLayerRef} className="skill-tree-camera absolute inset-0">
          <div className="skill-tree-world" style={WORLD_STYLE} aria-hidden="true">
            <div className="skill-fx-core-glow" style={centeredAt(0, 0, CORE_GLOW_SIZE)} />
          </div>
          <svg
            viewBox={VIEWBOX}
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <SkillTreeBackLayer
              layout={layout}
              nodeStates={nodeStates}
              branchRanks={branchRanks}
              spentSkillPoints={spentSkillPoints}
              hoveredBranch={hoveredBranch}
            />
          </svg>
          <div className="skill-tree-world" style={WORLD_STYLE} aria-hidden="true">
            <SkillTreeAmbientEffects
              layout={layout}
              nodeStates={nodeStates}
              hoveredBranch={hoveredBranch}
            />
          </div>
          <svg
            viewBox={VIEWBOX}
            className="absolute inset-0 h-full w-full"
            role="application"
            aria-label={t`Skill tree canvas`}
          >
            {layout.nodes.map((node) => (
              <SkillNode
                key={node.id}
                node={node}
                info={nodeStates.get(node.id)!}
                isSelected={selectedSkillId === node.id}
                isHovered={hoveredSkillId === node.id}
                isDimmed={hoveredBranch !== null && hoveredBranch !== node.branch}
                handlers={nodeHandlers}
              />
            ))}
            <SkillTreeCore levelRatio={levelRatio} />
          </svg>
          <div className="skill-tree-world" style={WORLD_STYLE} aria-hidden="true">
            <SkillTreeLabels
              layout={layout}
              nodeStates={nodeStates}
              branchRanks={branchRanks}
              spentSkillPoints={spentSkillPoints}
              branchNames={branchNames}
              hoveredBranch={hoveredBranch}
              level={level}
              levelLabel={t`LEVEL`}
              ranksLabel={t`ranks`}
            />
            {unspentSkillPoints > 0 && (
              <div
                className="skill-fx-core-points"
                style={centeredAt(0, CORE_RADIUS + 26, 144, 32)}
              >
                {unspentSkillPoints} {t`points`}
              </div>
            )}
            {selectedNode && (
              <svg
                className="skill-fx-selection"
                style={centeredAt(selectedNode.x, selectedNode.y, SELECTION_SIZE)}
                viewBox={`${-SELECTION_SIZE / 2} ${-SELECTION_SIZE / 2} ${SELECTION_SIZE} ${SELECTION_SIZE}`}
              >
                <circle
                  r={NODE_RADIUS + 14}
                  fill="none"
                  stroke="rgba(255,255,255,0.75)"
                  strokeWidth={1.5}
                  strokeDasharray="6 8"
                />
              </svg>
            )}
            {burstNode && (
              <div
                key={`${burstNode.id}-burst`}
                className="skill-fx-burst"
                style={{
                  ...centeredAt(burstNode.x, burstNode.y, NODE_RADIUS * 2),
                  borderColor: BRANCH_VISUALS[burstNode.branch].accent,
                }}
              />
            )}
          </div>
        </div>
      </div>

      {hoveredNode && !isPanning && (
        <SkillTooltip node={hoveredNode} nodeStates={nodeStates} tooltipRef={setTooltipElement} />
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-3">
        <p className="rounded-xl border border-white/10 bg-black/75 px-3 py-1.5 text-[11px] text-zinc-400">
          {t`Drag to pan · Scroll to zoom · Click a node to inspect · Double-click to spend a point`}
        </p>
        <div className="pointer-events-auto flex gap-2">
          <CanvasButton label="−" title={t`Zoom out`} onClick={() => zoomBy(0.85)} />
          <CanvasButton label="+" title={t`Zoom in`} onClick={() => zoomBy(1.18)} />
          <CanvasButton label="⌖" title={t`Recenter the tree`} onClick={onRecenter} />
        </div>
      </div>
    </div>
  );
}

/** A layer whose CSS pixels are world units, scaled to the measured viewport. */
const WORLD_STYLE: CSSProperties = {
  width: TREE_VIEWBOX.size,
  height: TREE_VIEWBOX.size,
  marginLeft: -TREE_VIEWBOX.size / 2,
  marginTop: -TREE_VIEWBOX.size / 2,
};

const CORE_GLOW_SIZE = CORE_RADIUS * 4.4;
const READY_RING_SIZE = (NODE_RADIUS + 10) * 2;
const SELECTION_SIZE = (NODE_RADIUS + 14) * 2 + 4;

/**
 * Absolute position for an element of a `.skill-tree-world` layer, whose pixels are
 * world units. Centering uses margins so `transform` stays free for animations.
 */
function centeredAt(x: number, y: number, width: number, height = width): CSSProperties {
  return centeredLocal(x - TREE_VIEWBOX.minX, y - TREE_VIEWBOX.minY, width, height);
}

/** Like `centeredAt`, for children of an element that is already placed in the world. */
function centeredLocal(x: number, y: number, width: number, height = width): CSSProperties {
  return {
    left: x,
    top: y,
    width,
    height,
    marginLeft: -width / 2,
    marginTop: -height / 2,
  };
}

function getTooltipTransform(x: number, y: number, flip: boolean): string {
  return `translate(${x}px, ${y}px) translate(${flip ? "calc(-100% - 22px)" : "22px"}, -50%)`;
}

function isEnergized(
  edge: SkillTreeLayout["edges"][number],
  nodeStates: Map<string, NodeInfo>
): boolean {
  const sourceRanked = edge.fromId === null || (nodeStates.get(edge.fromId)?.rank ?? 0) > 0;
  return sourceRanked && (nodeStates.get(edge.toId)?.rank ?? 0) > 0;
}

type NodeHandlers = {
  select: (skillId: string) => void;
  selectAndBuy: (skillId: string, canBuy: boolean) => void;
  buy: (skillId: string) => void;
  hover: (skillId: string) => void;
  unhover: (skillId: string) => void;
  /** Keyboard focus landed on a node: pan so it is fully visible. */
  focus: (worldX: number, worldY: number, element: Element) => void;
};

/** Orbit rings, edges and gate plates: everything painted below the nodes. */
const SkillTreeBackLayer = memo(function SkillTreeBackLayer({
  layout,
  nodeStates,
  branchRanks,
  spentSkillPoints,
  hoveredBranch,
}: {
  layout: SkillTreeLayout;
  nodeStates: Map<string, NodeInfo>;
  branchRanks: Record<SkillBranchId, number>;
  spentSkillPoints: number;
  hoveredBranch: SkillBranchId | null;
}) {
  return (
    <>
      {/* Orbit rings give the tree a readable tier structure */}
      {TIER_RADII.map((radius) => (
        <circle
          key={radius}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.05)"
          strokeDasharray="3 12"
        />
      ))}

      {layout.edges.map((edge) => {
        const visual = BRANCH_VISUALS[edge.branch];
        const dimmed = hoveredBranch !== null && hoveredBranch !== edge.branch;
        if (isEnergized(edge, nodeStates)) {
          // A filter-free glow; the flowing dashes are composited on top of it.
          return (
            <line
              key={edge.id}
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              stroke={visual.accent}
              strokeWidth={10}
              strokeLinecap="round"
              opacity={dimmed ? 0.04 : 0.22}
            />
          );
        }
        return (
          <line
            key={edge.id}
            x1={edge.x1}
            y1={edge.y1}
            x2={edge.x2}
            y2={edge.y2}
            stroke="rgba(148,163,184,0.35)"
            strokeWidth={1.4}
            strokeLinecap="round"
            opacity={dimmed ? 0.12 : nodeStates.get(edge.toId)!.unlocked ? 0.5 : 0.22}
          />
        );
      })}

      {layout.gates.map((gate) => {
        const current =
          gate.requirement.kind === "total" ? spentSkillPoints : branchRanks[gate.branch];
        // Satisfied gates disappear so only the walls you still have to break show up.
        if (current >= gate.requirement.ranks) return null;
        const dimmed = hoveredBranch !== null && hoveredBranch !== gate.branch;
        return (
          <rect
            key={gate.id}
            x={gate.x - 30}
            y={gate.y - 13}
            width={60}
            height={26}
            rx={13}
            fill="rgba(4,3,12,0.92)"
            stroke="rgba(251,191,36,0.6)"
            opacity={dimmed ? 0.15 : 0.95}
          />
        );
      })}
    </>
  );
});

/**
 * Looping effects between the edges and the nodes. They only animate `transform` and
 * `opacity` of HTML elements, so the compositor runs them without repainting.
 */
const SkillTreeAmbientEffects = memo(function SkillTreeAmbientEffects({
  layout,
  nodeStates,
  hoveredBranch,
}: {
  layout: SkillTreeLayout;
  nodeStates: Map<string, NodeInfo>;
  hoveredBranch: SkillBranchId | null;
}) {
  return (
    <>
      {layout.edges.map((edge) => {
        if (!isEnergized(edge, nodeStates)) return null;
        const length = Math.hypot(edge.x2 - edge.x1, edge.y2 - edge.y1);
        const angle = Math.atan2(edge.y2 - edge.y1, edge.x2 - edge.x1);
        const dimmed = hoveredBranch !== null && hoveredBranch !== edge.branch;
        return (
          <div
            key={edge.id}
            className="skill-fx-edge"
            style={{
              left: edge.x1 - TREE_VIEWBOX.minX,
              top: edge.y1 - TREE_VIEWBOX.minY,
              width: length,
              transform: `rotate(${angle}rad)`,
              opacity: dimmed ? 0.12 : 0.85,
              color: BRANCH_VISUALS[edge.branch].accent,
            }}
          >
            <div className="skill-fx-edge-flow" />
          </div>
        );
      })}
      {layout.nodes.map((node) => {
        if (!nodeStates.get(node.id)!.canBuy) return null;
        const dimmed = hoveredBranch !== null && hoveredBranch !== node.branch;
        return (
          <div
            key={node.id}
            className="absolute"
            style={{ ...centeredAt(node.x, node.y, READY_RING_SIZE), opacity: dimmed ? 0.25 : 1 }}
          >
            <div
              className="skill-fx-ready"
              style={{ borderColor: BRANCH_VISUALS[node.branch].accent }}
            />
          </div>
        );
      })}
    </>
  );
});

const SkillTreeCore = memo(function SkillTreeCore({ levelRatio }: { levelRatio: number }) {
  const circumference = 2 * Math.PI * (CORE_RADIUS - 10);
  return (
    <g style={{ pointerEvents: "none" }}>
      <circle
        r={CORE_RADIUS}
        fill="rgba(8,6,20,0.95)"
        stroke="rgba(167,139,250,0.6)"
        strokeWidth={2}
      />
      <circle r={CORE_RADIUS - 10} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={8} />
      <circle
        r={CORE_RADIUS - 10}
        fill="none"
        stroke="#a78bfa"
        strokeWidth={8}
        strokeLinecap="round"
        transform="rotate(-90)"
        strokeDasharray={`${Math.max(0, Math.min(1, levelRatio)) * circumference} ${circumference}`}
      />
    </g>
  );
});

/**
 * Every text of the tree. HTML text keeps its layout when the camera scale changes,
 * while SVG text is re-laid out and re-shaped for every new scale.
 */
const SkillTreeLabels = memo(function SkillTreeLabels({
  layout,
  nodeStates,
  branchRanks,
  spentSkillPoints,
  branchNames,
  hoveredBranch,
  level,
  levelLabel,
  ranksLabel,
}: {
  layout: SkillTreeLayout;
  nodeStates: Map<string, NodeInfo>;
  branchRanks: Record<SkillBranchId, number>;
  spentSkillPoints: number;
  branchNames: Record<SkillBranchId, string>;
  hoveredBranch: SkillBranchId | null;
  level: number;
  levelLabel: string;
  ranksLabel: string;
}) {
  return (
    <>
      {layout.gates.map((gate) => {
        const current =
          gate.requirement.kind === "total" ? spentSkillPoints : branchRanks[gate.branch];
        if (current >= gate.requirement.ranks) return null;
        const dimmed = hoveredBranch !== null && hoveredBranch !== gate.branch;
        return (
          <span
            key={gate.id}
            className="skill-label text-[13px] font-bold text-amber-200"
            style={{ ...centeredAt(gate.x, gate.y, 60, 26), opacity: dimmed ? 0.15 : 0.95 }}
          >
            🔒 {current}/{gate.requirement.ranks}
          </span>
        );
      })}

      {layout.nodes.map((node) => {
        const info = nodeStates.get(node.id)!;
        const dimmed = hoveredBranch !== null && hoveredBranch !== node.branch;
        return (
          <div
            key={node.id}
            className="absolute"
            style={{
              left: node.x - TREE_VIEWBOX.minX,
              top: node.y - TREE_VIEWBOX.minY,
              opacity: (dimmed ? 0.25 : 1) * NODE_STATE_OPACITY[info.state],
            }}
          >
            <span
              className="skill-label text-[26px]"
              style={{ ...centeredLocal(0, 0, 60, 34), opacity: info.state === "locked" ? 0.5 : 1 }}
            >
              {node.icon}
            </span>
            {(info.state === "locked" || info.state === "muted") && (
              <span
                className="skill-label text-[15px]"
                style={centeredLocal(NODE_RADIUS - 6, -NODE_RADIUS + 7, 24, 20)}
              >
                {info.state === "locked" ? "🔒" : "🚫"}
              </span>
            )}
            {node.skill.maxRank > 1 && info.rank > 0 && (
              <span
                className="skill-label text-[13.5px] font-bold text-zinc-100"
                style={centeredLocal(0, NODE_RADIUS + 1.5, 42, 21)}
              >
                {info.rank}/{node.skill.maxRank}
              </span>
            )}
            <span
              className={`skill-label skill-label-outlined flex-col text-[14px] font-semibold leading-4 ${
                info.state === "locked" ? "text-slate-400" : "text-zinc-200"
              }`}
              style={{
                left: 0,
                top: NODE_RADIUS + 18,
                width: 160,
                marginLeft: -80,
                justifyContent: "flex-start",
              }}
            >
              {wrapSkillName(node.skill.name).map((line) => (
                <span key={line}>{line}</span>
              ))}
            </span>
          </div>
        );
      })}

      {layout.branches.map((branch) => {
        const visual = BRANCH_VISUALS[branch.id];
        const dimmed = hoveredBranch !== null && hoveredBranch !== branch.id;
        return (
          <div
            key={branch.id}
            className="absolute"
            style={{
              left: branch.labelX - TREE_VIEWBOX.minX,
              top: branch.labelY - TREE_VIEWBOX.minY,
              opacity: dimmed ? 0.2 : 1,
            }}
          >
            <span
              className="skill-label skill-label-outlined-heavy text-[22px] font-black"
              style={{ ...centeredLocal(0, -8, 480, 28), color: visual.accent }}
            >
              {visual.icon} {branchNames[branch.id].toUpperCase()}
            </span>
            <span
              className="skill-label skill-label-outlined-heavy text-[13px] text-slate-200/70"
              style={centeredLocal(0, 15.5, 240, 18)}
            >
              {branchRanks[branch.id]} {ranksLabel}
            </span>
          </div>
        );
      })}

      <span
        className="skill-label text-[16px] font-bold text-violet-300/90"
        style={centeredAt(0, -14, 160, 22)}
      >
        {levelLabel}
      </span>
      <span
        className="skill-label text-[46px] font-black text-violet-50"
        style={centeredAt(0, 14, 200, 52)}
      >
        {level}
      </span>
    </>
  );
});

const SkillNode = memo(function SkillNode({
  node,
  info,
  isSelected,
  isHovered,
  isDimmed,
  handlers,
}: {
  node: SkillNodeLayout;
  info: NodeInfo;
  isSelected: boolean;
  isHovered: boolean;
  isDimmed: boolean;
  handlers: NodeHandlers;
}) {
  const { t } = useLingui();
  const visual = BRANCH_VISUALS[node.branch];
  const fillRatio = info.rank / node.skill.maxRank;
  const rimColor = getRimColor(info.state, visual.accent);
  const showGlow = info.rank > 0 || isHovered;
  const ariaLabel =
    info.state === "locked"
      ? t`${node.skill.name}. Locked. Requires more ranks.`
      : t`${node.skill.name}. Rank ${info.rank} of ${node.skill.maxRank}.`;

  return (
    <g
      transform={`translate(${node.x} ${node.y})`}
      opacity={(isDimmed ? 0.25 : 1) * NODE_STATE_OPACITY[info.state]}
      className="skill-node"
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-pressed={isSelected}
      onClick={() => handlers.select(node.id)}
      onDoubleClick={() => info.canBuy && handlers.buy(node.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.selectAndBuy(node.id, info.canBuy);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        handlers.select(node.id);
      }}
      onFocus={(event) => handlers.focus(node.x, node.y, event.currentTarget)}
      onPointerEnter={() => handlers.hover(node.id)}
      onPointerLeave={() => handlers.unhover(node.id)}
    >
      <g
        className="skill-node-hex"
        style={{ transform: isHovered || isSelected ? "scale(1.08)" : undefined }}
      >
        {showGlow && (
          // A filter-free glow: two translucent strokes approximate a drop-shadow.
          <>
            <polygon
              points={HEX_OUTER}
              fill="none"
              stroke={rimColor}
              strokeWidth={14}
              strokeLinejoin="round"
              opacity={0.12}
            />
            <polygon
              points={HEX_OUTER}
              fill="none"
              stroke={rimColor}
              strokeWidth={7}
              strokeLinejoin="round"
              opacity={0.22}
            />
          </>
        )}
        <polygon
          points={HEX_OUTER}
          fill="rgba(8,7,18,0.92)"
          stroke={rimColor}
          strokeWidth={isSelected ? 3.5 : info.rank > 0 ? 2.6 : 1.6}
          className="skill-node-rim"
        />
      </g>
      <polygon
        points={HEX_INNER}
        fill={info.rank > 0 ? `${visual.accent}22` : "transparent"}
        stroke="rgba(255,255,255,0.06)"
      />
      {/* Rank fill arc */}
      {info.rank > 0 && (
        <circle
          r={NODE_RADIUS + 5}
          fill="none"
          stroke={info.state === "maxed" ? "#fde68a" : visual.accent}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={`${fillRatio * RANK_ARC_CIRCUMFERENCE} ${RANK_ARC_CIRCUMFERENCE}`}
          transform="rotate(-90)"
          opacity={0.9}
        />
      )}
      {node.skill.maxRank > 1 && info.rank > 0 && (
        <rect
          x={-21}
          y={NODE_RADIUS - 9}
          width={42}
          height={21}
          rx={10.5}
          fill="rgba(6,5,14,0.95)"
          stroke={rimColor}
          strokeWidth={1.2}
        />
      )}
    </g>
  );
});

function CanvasButton({
  label,
  title,
  onClick,
}: {
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="h-9 w-9 rounded-xl border border-white/15 bg-black/75 text-lg font-bold text-zinc-200 transition hover:border-violet-300/50 hover:bg-violet-500/20"
    >
      {label}
    </button>
  );
}

function SkillTooltip({
  node,
  nodeStates,
  tooltipRef,
}: {
  node: SkillNodeLayout;
  nodeStates: Map<string, NodeInfo>;
  tooltipRef: Ref<HTMLDivElement>;
}) {
  const { t } = useLingui();
  const info = nodeStates.get(node.id);
  if (!info) return null;
  const visual = BRANCH_VISUALS[node.branch];
  return (
    <div
      ref={tooltipRef}
      className="pointer-events-none absolute left-0 top-0 z-10 w-64 rounded-2xl border border-white/15 bg-black/90 p-3 will-change-transform"
    >
      <p className="flex items-center gap-2 text-sm font-black" style={{ color: visual.accent }}>
        <span>{node.icon}</span>
        {node.skill.name}
      </p>
      <p className="mt-1 text-xs text-zinc-300">{node.skill.description}</p>
      <p className="mt-2 font-mono text-[11px] uppercase tracking-widest text-zinc-500">
        {t`Tier ${node.tier}`} · {t`Rank`} {info.rank}/{node.skill.maxRank}
      </p>
    </div>
  );
}
