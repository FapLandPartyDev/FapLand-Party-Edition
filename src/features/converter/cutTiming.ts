import type { FunscriptAction } from "../../game/media/playback";
export function timecode(ms: number) {
  const n = Math.max(0, Math.round(ms));
  return (
    [Math.floor(n / 60000), Math.floor(n / 1000) % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":") +
    "." +
    String(n % 1000).padStart(3, "0")
  );
}
export function lowerBound(actions: FunscriptAction[], time: number) {
  let l = 0,
    r = actions.length;
  while (l < r) {
    const mid = (l + r) >>> 1;
    if (actions[mid].at < time) l = mid + 1;
    else r = mid;
  }
  return l;
}
export function snapTime(actions: FunscriptAction[], time: number, maxDistance: number) {
  const i = lowerBound(actions, time);
  const best = [actions[i - 1], actions[i]]
    .filter(Boolean)
    .sort((a, b) => Math.abs(a.at - time) - Math.abs(b.at - time))[0];
  return best && Math.abs(best.at - time) <= maxDistance ? best.at : Math.round(time);
}
export function acceptsDuration(known: number, next: number) {
  return Number.isFinite(next) && next > 0 && (!known || next >= known - 250);
}

export function draggedEdge(
  origin: number,
  deltaPx: number,
  span: number,
  width: number,
  actions: FunscriptAction[],
  snap: boolean
) {
  if (Math.abs(deltaPx) < 3 || width <= 0) return null;
  return snapTime(actions, origin + (deltaPx * span) / width, snap ? (span * 10) / width : 0);
}

export function zoomCenter(
  start: number,
  span: number,
  nextSpan: number,
  ratio: number,
  duration: number
) {
  // Preserve the timestamp underneath the mouse until we hit a source edge.
  return Math.max(
    nextSpan / 2,
    Math.min(duration - nextSpan / 2, start + span * ratio + nextSpan * (0.5 - ratio))
  );
}
export function rangeAt(a: number, b: number) {
  return [Math.min(a, b), Math.max(a, b)] as const;
}

// Return offsets from the two timestamps so either flag stays reachable at fit zoom.
export function markOffsets(a: number | null, b: number | null, width: number) {
  const flag = 30;
  const bound = (x: number) => Math.max(0, Math.min(width - flag, x));
  if (a === null || b === null || a < 0 || b < 0 || a > width || b > width)
    return [a === null ? 0 : bound(a) - a, b === null ? 0 : bound(b - flag) - b];
  const [left, right] = rangeAt(a, b);
  if (right - left >= 2 * flag + 4) return a <= b ? [0, -flag] : [-flag, 0];
  const first = Math.min(
    bound(left - flag / 2),
    bound((left + right) / 2 - flag - 1),
    width - 2 * flag - 2
  );
  const last = Math.max(bound(right - flag / 2), first + flag + 2);
  return a <= b ? [first - a, last - b] : [last - a, first - b];
}

// Anchor tiles to source time so playback scrolls existing frames between seeks.
export function filmTiles(start: number, span: number, width: number, duration: number) {
  const count = Math.max(1, Math.ceil(width / 85));
  const step = span / count;
  const first = Math.floor(start / step);
  return Array.from({ length: count + 1 }, (_, i) => (first + i) * step)
    .filter((at) => at < duration)
    .map((at) => ({
      at: Math.floor((at + Math.min(duration, at + step)) / 2),
      left: ((at - start) * 100) / span,
      width: 100 / count,
    }));
}
