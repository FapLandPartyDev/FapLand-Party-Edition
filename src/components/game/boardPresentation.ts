import type { BoardFieldKind } from "../../game/types";

export type BoardSkin = "astral" | "orbital" | "flat";
export type BoardCamera = "follow" | "steady" | "overview";
export type BoardPoint = { x: number; y: number };
export type BoardModel = {
  tiles: Array<BoardPoint & { size: number; accent: number; kind: BoardFieldKind }>;
  edges: Array<{ from: BoardPoint; to: BoardPoint }>;
  palette: {
    body: number;
    railA: number;
    railB: number;
    center: number;
    glow: number;
    marker: number;
  };
};
export type BoardView = BoardPoint & {
  width: number;
  height: number;
  scale: number;
  media: boolean;
};
export type BoardSurface = { render(view: BoardView): void; destroy(): void };

// Cubic endpoints make a remote update follow the actual two visible locations. A numeric
// interpolation through array indices would visit unrelated siblings on a split route.
export type RemoteMotion = { from: BoardPoint; to: BoardPoint; start: number; duration: number };
export function remotePosition(motion: RemoteMotion, now: number) {
  const u = motion.duration ? Math.min(1, Math.max(0, (now - motion.start) / motion.duration)) : 1;
  const t = u * u * (3 - 2 * u);
  return {
    x: motion.from.x + (motion.to.x - motion.from.x) * t,
    y: motion.from.y + (motion.to.y - motion.from.y) * t,
    hop: Math.sin(Math.PI * u),
  };
}
export function moveRemote(
  previous: RemoteMotion | undefined,
  to: BoardPoint,
  now: number
): RemoteMotion {
  if (!previous) return { from: to, to, start: now, duration: 0 };
  if (previous.to.x === to.x && previous.to.y === to.y) return previous;
  const from = remotePosition(previous, now);
  return {
    from,
    to,
    start: now,
    duration: Math.min(0.95, 0.18 + Math.hypot(to.x - from.x, to.y - from.y) / 750),
  };
}

export function fitBoard(
  points: readonly BoardPoint[],
  padding: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
  maxScale: number
) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  if (!points.length) minX = minY = maxX = maxY = 0;
  const scale = Math.min(
    maxScale,
    Math.max(1, right - left) / (maxX - minX + padding * 2),
    Math.max(1, bottom - top) / (maxY - minY + padding * 2)
  );
  return {
    scale,
    x: (left + right - (minX + maxX) * scale) / 2,
    y: (top + bottom - (minY + maxY) * scale) / 2,
  };
}

// Retract the shutters early enough to clear the token, then seal them on landing.
export function gateOpening(step: number) {
  const u = Math.max(0, Math.min(1, Math.min(step, 1 - step) / 0.32));
  return u * u * (3 - 2 * u);
}
