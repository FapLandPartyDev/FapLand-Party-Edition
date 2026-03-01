import { Container, Graphics } from "pixi.js";

/**
 * Retained-mode Pixi layers for the game board.
 *
 * The board used to clear() and re-draw these every frame, which made Pixi re-tessellate
 * the geometry and re-upload it to the GPU on each frame. Here every shape is built once and
 * the animation only moves / rotates / scales / fades the display objects, which is a cheap
 * transform or alpha update. The frames they produce match the old immediate-mode drawing.
 */

function blendColor(a: number, b: number, t: number): number {
  const lerp = (c1: number, c2: number) => Math.round(c1 + (c2 - c1) * t);
  const r = lerp((a >> 16) & 0xff, (b >> 16) & 0xff);
  const g = lerp((a >> 8) & 0xff, (b >> 8) & 0xff);
  const bl = lerp(a & 0xff, b & 0xff);
  return (r << 16) | (g << 8) | bl;
}

/**
 * Remembers the inputs a Graphics was last drawn from, so it is only rebuilt when they change.
 * `run` returns true when it redrew.
 */
export class RedrawGate {
  private key: string | null = null;

  run(key: string, draw: () => void): boolean {
    if (key === this.key) return false;
    this.key = key;
    draw();
    return true;
  }

  invalidate(): void {
    this.key = null;
  }
}

/**
 * A tiny render group for content that changes often (immediate-mode effects, counting
 * texts). Any Graphics redraw or text change makes Pixi rebuild the instruction list of the
 * render group it sits in; isolated here, that rebuild covers only these few objects instead
 * of the whole board or screen.
 */
export function createIsolatedLayer(...children: Container[]): Container {
  const layer = new Container();
  layer.isRenderGroup = true;
  if (children.length > 0) layer.addChild(...children);
  return layer;
}

/**
 * Immediate-mode Graphics for short-lived effects: clear() only when something was drawn into
 * it since the last clear (clearing an empty Graphics still invalidates it and makes Pixi
 * rebuild its render group).
 */
export class ClearableGraphics {
  private drawn = false;

  constructor(readonly graphics: Graphics) {}

  /** Call before drawing into the graphics. */
  begin(): Graphics {
    this.drawn = true;
    return this.graphics;
  }

  clear(): void {
    if (!this.drawn) return;
    this.drawn = false;
    this.graphics.clear();
  }
}

// ─── Animated constellation background ─────────────────────────────────────

const BG_NODE_COUNT = 75;
const BG_MAX_LINK_DIST = 200;
const BG_SHAPE_COUNT = 12;

export type ConstellationNode = { x: number; y: number; r: number; c: number };

/** Node positions of the constellation background at time `t` (same maths as before). */
export function computeConstellationNodes(
  w: number,
  h: number,
  t: number,
  out: ConstellationNode[] = []
): ConstellationNode[] {
  for (let i = 0; i < BG_NODE_COUNT; i++) {
    const sx = Math.sin(i * 12.5) * 10000;
    const sy = Math.cos(i * 4.3) * 10000;
    const startX = (sx - Math.floor(sx)) * w;
    const startY = (sy - Math.floor(sy)) * h;

    // Complex movement: drifting and swirling
    const speed = 15 + (i % 10);
    const moveX = Math.sin(t * 0.4 + i) * speed;
    const moveY = Math.cos(t * 0.3 + i * 1.2) * speed;

    // Wrap around logic
    let nx = startX + moveX + ((t * 8) % w);
    if (nx > w + 50) nx = (nx % w) - 50;
    else if (nx < -50) nx = w + 50 - (-nx % w);

    let ny = startY + moveY + ((t * (4 + (i % 4))) % h);
    if (ny > h + 50) ny = (ny % h) - 50;
    else if (ny < -50) ny = h + 50 - (-ny % h);

    const node = out[i];
    if (node) {
      node.x = nx;
      node.y = ny;
    } else {
      out[i] = { x: nx, y: ny, r: 2.0 + (i % 4), c: i % 2 === 0 ? 0x00f3ff : 0xff3b99 };
    }
  }
  out.length = BG_NODE_COUNT;
  return out;
}

export type ConstellationLink = { from: number; to: number; dist: number };

const linkCellX = new Int32Array(BG_NODE_COUNT);
const linkCellY = new Int32Array(BG_NODE_COUNT);
const linkCandidateKeys: number[] = [];
const linkCandidateDist: number[] = [];

/**
 * Pairs of nodes closer than the link distance, in the order they were drawn before: for each
 * node, its 3 x 3 neighbour cells in (x, y) offset order, then the other node's index.
 * Allocation-free (it runs on every background update).
 */
export function computeConstellationLinks(
  nodes: ConstellationNode[],
  out: ConstellationLink[] = []
): ConstellationLink[] {
  const cellSize = BG_MAX_LINK_DIST;
  const n = Math.min(nodes.length, BG_NODE_COUNT);
  for (let i = 0; i < n; i++) {
    linkCellX[i] = Math.floor(nodes[i]!.x / cellSize);
    linkCellY[i] = Math.floor(nodes[i]!.y / cellSize);
  }
  const maxDistSquared = BG_MAX_LINK_DIST * BG_MAX_LINK_DIST;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const n1 = nodes[i]!;
    linkCandidateKeys.length = 0;
    for (let j = i + 1; j < n; j++) {
      const offsetX = linkCellX[j]! - linkCellX[i]!;
      const offsetY = linkCellY[j]! - linkCellY[i]!;
      if (offsetX < -1 || offsetX > 1 || offsetY < -1 || offsetY > 1) continue;
      const n2 = nodes[j]!;
      const dx = n2.x - n1.x;
      const dy = n2.y - n1.y;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared >= maxDistSquared) continue;
      // Sort key: neighbour-cell order first, then node index (as the old grid walk).
      const key = ((offsetX + 1) * 3 + (offsetY + 1)) * BG_NODE_COUNT + j;
      linkCandidateKeys.push(key);
      linkCandidateDist[key] = Math.sqrt(distanceSquared);
    }
    if (linkCandidateKeys.length > 1) linkCandidateKeys.sort((a, b) => a - b);
    for (const key of linkCandidateKeys) {
      const j = key % BG_NODE_COUNT;
      const dist = linkCandidateDist[key]!;
      const link = out[count];
      if (link) {
        link.from = i;
        link.to = j;
        link.dist = dist;
      } else {
        out[count] = { from: i, to: j, dist };
      }
      count += 1;
    }
  }
  out.length = count;
  return out;
}

export type ConstellationBackground = {
  container: Container;
  /** Rebuild the gradient for a new viewport size. */
  resize: (w: number, h: number) => void;
  /** Move the nodes, links and shapes to time `t`. */
  update: (t: number) => void;
};

/**
 * "Constellation network + floating triangles and hexagons" background. The gradient is built
 * on resize; nodes, links and shapes are built once and only moved/faded per update.
 */
export function createConstellationBackground(w: number, h: number): ConstellationBackground {
  const container = new Container();
  container.interactiveChildren = false;
  // Its own render group: the many moving parts never invalidate the rest of the stage.
  container.isRenderGroup = true;

  const gradient = new Graphics();
  container.addChild(gradient);
  const linkLayer = new Container();
  container.addChild(linkLayer);
  const nodeLayer = new Container();
  container.addChild(nodeLayer);
  const shapeLayer = new Container();
  container.addChild(shapeLayer);

  let width = w;
  let height = h;

  const drawGradient = () => {
    gradient.clear();
    // 1. Deep space base backdrop: smooth vertical gradient.
    const baseTop = 0x060714;
    const baseBottom = 0x1d0a2b;
    const bands = Math.max(12, Math.floor(height / 30));
    const bandH = height / bands;
    for (let i = 0; i < bands; i++) {
      const p = i / (bands - 1);
      gradient.rect(0, i * bandH, width, bandH + 1);
      gradient.fill({ color: blendColor(baseTop, baseBottom, p), alpha: 1 });
    }
  };
  drawGradient();

  // 2. Constellation nodes: a solid core with a soft halo, drawn at the origin and moved.
  const nodes = computeConstellationNodes(width, height, 0);
  const nodeGraphics = nodes.map((node) => {
    const g = new Graphics();
    g.circle(0, 0, node.r);
    g.fill({ color: node.c, alpha: 0.95 });
    g.circle(0, 0, node.r * 2.5);
    g.fill({ color: node.c, alpha: 0.25 });
    nodeLayer.addChild(g);
    return g;
  });

  // Links: a 1 x 2 px bar (a butt-capped 2 px stroke) stretched, rotated, tinted and faded.
  const linkGraphics: Graphics[] = [];
  const linkTints: number[] = [];
  const links: ConstellationLink[] = [];
  const ensureLinkGraphics = (count: number) => {
    while (linkGraphics.length < count) {
      const g = new Graphics();
      g.rect(0, -1, 1, 2);
      g.fill({ color: 0xffffff, alpha: 1 });
      linkLayer.addChild(g);
      linkGraphics.push(g);
    }
  };

  // 3. Floating geometric polygons: built unrotated at the origin.
  const shapeGraphics = Array.from({ length: BG_SHAPE_COUNT }, (_, i) => {
    const size = 20 + (i % 4) * 15;
    const col = i % 3 === 0 ? 0xff00b3 : i % 3 === 1 ? 0x00f3ff : 0x7b2cbf;
    const corners = i % 2 === 0 ? 6 : 3;
    const pts: number[] = [];
    for (let a = 0; a < corners; a++) {
      const ang = a * ((Math.PI * 2) / corners);
      pts.push(Math.cos(ang) * size);
      pts.push(Math.sin(ang) * size);
    }
    const g = new Graphics();
    g.poly(pts);
    // Stroke at full alpha and fill at 20 %: the per-frame alpha scales both, as before.
    g.stroke({ color: col, alpha: 1, width: 2.5 });
    g.fill({ color: col, alpha: 0.2 });
    shapeLayer.addChild(g);
    return g;
  });

  let lastUpdateT = Number.NaN;
  const update = (t: number) => {
    if (t === lastUpdateT) return;
    lastUpdateT = t;
    computeConstellationNodes(width, height, t, nodes);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      nodeGraphics[i]!.position.set(node.x, node.y);
    }

    computeConstellationLinks(nodes, links);
    ensureLinkGraphics(links.length);
    for (let index = 0; index < linkGraphics.length; index++) {
      const g = linkGraphics[index]!;
      const link = links[index];
      if (!link) {
        // Spare bars are faded out rather than hidden: a visibility change makes Pixi
        // rebuild the render group's batches, an alpha change does not.
        g.alpha = 0;
        continue;
      }
      const n1 = nodes[link.from]!;
      const n2 = nodes[link.to]!;
      g.position.set(n1.x, n1.y);
      g.rotation = Math.atan2(n2.y - n1.y, n2.x - n1.x);
      g.scale.set(link.dist, 1);
      // The tint setter parses the colour: only call it when the colour changes.
      const tint = blendColor(n1.c, n2.c, 0.5);
      if (linkTints[index] !== tint) {
        linkTints[index] = tint;
        g.tint = tint;
      }
      g.alpha = Math.pow(1 - link.dist / BG_MAX_LINK_DIST, 2) * 0.55;
    }

    for (let i = 0; i < BG_SHAPE_COUNT; i++) {
      const sx = Math.sin(i * 33.1) * 10000;
      const startX = (sx - Math.floor(sx)) * width;
      // Float upwards while rotating
      const floatSpeed = 12 + (i % 8);
      const my = height + 150 - ((t * floatSpeed + i * 200) % (height + 300));
      const mx = startX + Math.sin(t * 0.5 + i) * 60;
      const shapePulse = 0.5 + 0.5 * Math.sin(t * 1.5 + i);
      const g = shapeGraphics[i]!;
      g.position.set(mx, my);
      g.rotation = t * (0.3 + (i % 2) * 0.2) + i;
      g.alpha = 0.12 + shapePulse * 0.08;
    }
  };

  return {
    container,
    resize: (nextW: number, nextH: number) => {
      if (nextW === width && nextH === height) return;
      width = nextW;
      height = nextH;
      drawGradient();
      lastUpdateT = Number.NaN;
    },
    update,
  };
}

// ─── Twinkling star field ──────────────────────────────────────────────────

export type StarSpec = { x: number; y: number; r: number; twinkle: number };

export function createTwinklingStars(stars: StarSpec[]): {
  container: Container;
  update: (t: number) => void;
} {
  const container = new Container();
  container.interactiveChildren = false;
  const graphics = stars.map((star, idx) => {
    const g = new Graphics();
    g.circle(star.x, star.y, star.r);
    g.fill({ color: idx % 2 === 0 ? 0x8fc3ff : 0xff86d6, alpha: 1 });
    container.addChild(g);
    return g;
  });
  return {
    container,
    update: (t: number) => {
      for (let i = 0; i < stars.length; i++) {
        graphics[i]!.alpha = 0.16 + 0.5 * Math.abs(Math.sin(t * stars[i]!.twinkle));
      }
    },
  };
}

// ─── Road connector flow ───────────────────────────────────────────────────

export type FlowEdge = { from: { x: number; y: number }; to: { x: number; y: number } };

/** Position (0..1 along the edge) of flow dot `dotIndex` at time `t`. */
export function connectorFlowProgress(t: number, dotIndex: number): number {
  return (t * 0.22 + dotIndex * 0.31) % 1;
}

/**
 * The faint guide line plus three travelling light dots on every road. Lines are one static
 * Graphics; each dot is a tiny Graphics that is only moved.
 */
export function createConnectorFlow(
  edges: FlowEdge[],
  colorForEdge: (index: number) => number,
  alpha: number
): { container: Container; update: (t: number) => void } {
  const container = new Container();
  container.interactiveChildren = false;
  const lines = new Graphics();
  container.addChild(lines);
  const dotLayer = new Container();
  container.addChild(dotLayer);

  const flows: Array<{ edge: FlowEdge; phase: number; dots: Graphics[] }> = [];
  edges.forEach((edge, index) => {
    const dx = edge.to.x - edge.from.x;
    const dy = edge.to.y - edge.from.y;
    if (Math.hypot(dx, dy) < 1) return;
    const color = colorForEdge(index);
    lines.moveTo(edge.from.x, edge.from.y);
    lines.lineTo(edge.to.x, edge.to.y);
    lines.stroke({ color, alpha: 0.1 * alpha, width: 2 });
    const dots = [0, 1, 2].map((i) => {
      const r = 3.5 - i * 0.6;
      const g = new Graphics();
      g.circle(0, 0, r * 1.9);
      g.fill({ color, alpha: (0.08 - i * 0.015) * alpha });
      g.circle(0, 0, r);
      g.fill({ color: 0xf6fbff, alpha: (0.7 - i * 0.16) * alpha });
      dotLayer.addChild(g);
      return g;
    });
    flows.push({ edge, phase: index * 0.17, dots });
  });

  return {
    container,
    update: (t: number) => {
      for (const flow of flows) {
        const { from, to } = flow.edge;
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        for (let i = 0; i < flow.dots.length; i++) {
          const progress = connectorFlowProgress(t + flow.phase, i);
          flow.dots[i]!.position.set(from.x + dx * progress, from.y + dy * progress);
        }
      }
    },
  };
}

// ─── Board sweep ───────────────────────────────────────────────────────────

/** The faint diagonal light band that sweeps across the board. */
export function createBoardSweep(
  width: number,
  height: number
): { graphics: Graphics; update: (t: number, alpha?: number) => void } {
  const graphics = new Graphics();
  graphics.interactiveChildren = false;
  graphics.poly([-90, -30, 70, -30, 180, height + 30, 20, height + 30]);
  graphics.fill({ color: 0x8ad6ff, alpha: 0.05 });
  return {
    graphics,
    update: (t: number, alpha = 1) => {
      graphics.x = ((t * 180) % (width + 260)) - 130;
      graphics.alpha = alpha;
    },
  };
}

// ─── Player avatar token ───────────────────────────────────────────────────

const AURA_OUTER_BASE_R = 32;
const AURA_INNER_BASE_R = 24;

export type AvatarToken = {
  container: Container;
  update: (cx: number, cy: number, bob: number, stretchScale: number, t: number) => void;
  destroy: () => void;
};

/**
 * The crystal player token. Shadow and aura circles are static shapes that are moved, scaled
 * and faded; the crystal is rebuilt only while its stretch changes (during a hop).
 */
export function createAvatarToken(color: number): AvatarToken {
  const container = new Container();
  container.interactiveChildren = false;

  const shadow = new Graphics();
  shadow.ellipse(0, 34, 20, 6);
  shadow.fill({ color: 0x000000, alpha: 0.33 });
  const auraOuter = new Graphics();
  auraOuter.circle(0, 0, AURA_OUTER_BASE_R);
  auraOuter.fill({ color, alpha: 1 });
  const auraInner = new Graphics();
  auraInner.circle(0, 0, AURA_INNER_BASE_R);
  auraInner.fill({ color, alpha: 1 });
  // Rebuilt every frame while hopping (callers keep tokens in a small render group).
  const crystal = new Graphics();
  container.addChild(shadow, auraOuter, auraInner, crystal);

  let crystalStretch = Number.NaN;
  const drawCrystal = (stretchScale: number) => {
    crystal.clear();
    const crystalH = 46 * stretchScale;
    const crystalW = 26 * (1 / stretchScale);
    crystal.poly([
      0,
      -crystalH * 0.58,
      crystalW * 0.5,
      -2,
      0,
      crystalH * 0.48,
      -crystalW * 0.5,
      -2,
    ]);
    crystal.fill({ color: blendColor(color, 0xffffff, 0.24), alpha: 0.95 });
    crystal.stroke({ color: 0xe6f7ff, alpha: 0.85, width: 1.5 });
    crystal.poly([
      -crystalW * 0.12,
      -crystalH * 0.3,
      crystalW * 0.28,
      -2,
      -crystalW * 0.06,
      crystalH * 0.28,
      -crystalW * 0.26,
      -2,
    ]);
    crystal.fill({ color: 0xffffff, alpha: 0.24 });
    crystal.circle(0, crystalH * 0.52, 11);
    crystal.fill({ color: blendColor(color, 0x000000, 0.24), alpha: 1 });
    crystal.stroke({ color: 0xffffff, alpha: 0.52, width: 1.1 });
  };

  return {
    container,
    update: (cx, cy, bob, stretchScale, t) => {
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.1);
      const centerY = cy - bob - 8;
      const auraR = 24 + 4 * pulse;
      container.position.set(cx, centerY);
      auraOuter.scale.set((auraR + 8) / AURA_OUTER_BASE_R);
      auraOuter.alpha = 0.09 + pulse * 0.08;
      auraInner.scale.set(auraR / AURA_INNER_BASE_R);
      auraInner.alpha = 0.17 + pulse * 0.09;
      if (stretchScale !== crystalStretch) {
        crystalStretch = stretchScale;
        drawCrystal(stretchScale);
      }
    },
    destroy: () => {
      container.destroy({ children: true });
    },
  };
}
