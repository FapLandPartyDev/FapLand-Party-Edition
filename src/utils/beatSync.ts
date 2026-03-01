export type Detector = { x: number; y: number; size: number };
export type Anchor = { at: number; shift: number };
export type BeatWindow = { start: number; end: number; hits: number[] };
type Action = { at: number; pos: number };
export const sampleMs = 20;

// Compare each RGB cell with its temporal median. A passing dot can be darker
// than the lane, change only hue, or briefly cover an otherwise static target.
export function detectHits(rgb: Uint8Array, start: number) {
  const stride = 4 * 4 * 3;
  const count = Math.floor(rgb.length / stride);
  const signal = new Float64Array(count);
  for (let cell = 0; cell < stride; cell++) {
    const values = Array.from({ length: count }, (_, i) => rgb[i * stride + cell]);
    const baseline = values.sort((a, b) => a - b)[Math.floor(count / 2)];
    for (let i = 0; i < count; i++)
      signal[i] += Math.abs(rgb[i * stride + cell] - baseline) / stride;
  }
  const sorted = signal.slice().sort();
  const floor = sorted[Math.floor(count * 0.5)];
  const threshold = floor + Math.max(6, (sorted[Math.floor(count * 0.97)] - floor) * 0.45);
  const hits: number[] = [];
  for (let i = 0; i < count; i++) {
    if (signal[i] < threshold) continue;
    const first = i;
    while (i + 1 < count && signal[i + 1] >= threshold) i++;
    if (first === 0 || i === count - 1 || i - first > 14) continue;
    const at = start + ((first + i + 1) * sampleMs) / 2;
    if (!hits.length || at - hits[hits.length - 1] >= 120) hits.push(at);
  }
  return hits;
}

function match(window: BeatWindow, beats: number[]) {
  const local = beats.filter((at) => at >= window.start + 250 && at <= window.end - 250);
  if (local.length < 4 || window.hits.length < 4) return null;
  const shifts = local.map((at) =>
    window.hits.map((hit) => hit - at).filter((d) => Math.abs(d) <= 250)
  );
  const candidates = Array.from({ length: 41 }, (_, i) => {
    const shift = i * 10 - 200;
    const matches = shifts.flatMap((ds) => ds.filter((d) => Math.abs(d - shift) <= 50));
    const score = matches.reduce((s, d) => s + 1 - Math.abs(d - shift) / 60, 0);
    return { shift, score, matches };
  }).sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (
    best.matches.length < 4 ||
    best.score < 0.55 * local.length ||
    best.score < 0.42 * window.hits.length ||
    candidates.some((c) => Math.abs(c.shift - best.shift) > 80 && c.score >= best.score * 0.88)
  )
    return null;
  const shift = Math.round(best.matches.sort((a, b) => a - b)[Math.floor(best.matches.length / 2)]);
  return {
    at: Math.round((window.start + window.end) / 2) - shift,
    shift,
    quality: best.score / Math.max(local.length, window.hits.length - 1),
    count: best.matches.length,
  };
}

export function estimateSync(
  windows: BeatWindow[],
  actions: Action[],
  target: "low" | "high" | "all"
) {
  const beats = actions
    .filter(({ pos }, i) => {
      if (target === "all") return true;
      const prev = actions[i - 1]?.pos,
        next = actions[i + 1]?.pos;
      return target === "low" ? pos < prev && pos <= next : pos > prev && pos >= next;
    })
    .map((a) => a.at);
  const anchors = windows.map((w) => match(w, beats)).filter((a) => a !== null);
  if (anchors.length < Math.ceil(windows.length * 0.6) || !anchors.length) return null;
  const count = anchors.reduce((n, a) => n + a.count, 0);
  if (count < 8) return null;
  const shifts = anchors.map((a) => a.shift).sort((a, b) => a - b);
  const shift = shifts[Math.floor(shifts.length / 2)];
  const drift = shifts.at(-1)! - shifts[0] > 50;
  if (drift) {
    if (anchors.length < 3) return null;
    // Reject isolated false matches and sudden jumps between beat cycles.
    for (let i = 1; i < anchors.length; i++) {
      const delta = anchors[i].shift - anchors[i - 1].shift;
      if (
        Math.abs(delta) > 120 ||
        (i > 1 && Math.abs(anchors[i - 2].shift - anchors[i].shift) < 35 && Math.abs(delta) > 50)
      )
        return null;
    }
  }
  const quality = anchors.reduce((sum, a) => sum + a.quality, 0) / windows.length;
  return { anchors, count, shift, drift, quality, beats, target };
}

export function retime(at: number, anchors: Anchor[]) {
  const i = anchors.findIndex((a) => a.at >= at);
  if (i <= 0) return Math.max(0, at + anchors[i === 0 ? 0 : anchors.length - 1].shift);
  const left = anchors[i - 1],
    right = anchors[i];
  return Math.max(
    0,
    Math.round(
      at + left.shift + ((right.shift - left.shift) * (at - left.at)) / (right.at - left.at)
    )
  );
}

export type BeatTarget = "auto" | "low" | "high" | "all";
export function chooseSync(
  windows: BeatWindow[],
  actions: Action[],
  target: BeatTarget,
  inverted: boolean
) {
  const positions = inverted ? actions.map((a) => ({ ...a, pos: 100 - a.pos })) : actions;
  const choices = target === "auto" ? (["low", "high", "all"] as const) : [target];
  const candidates = choices
    .map((choice) => estimateSync(windows, positions, choice))
    .filter((r) => r !== null);
  // Prefer the nearest phase for otherwise equal periodic matches.
  const rank = (r: (typeof candidates)[number]) => r.quality - Math.abs(r.shift) / 1000;
  candidates.sort((a, b) => rank(b) - rank(a));
  const [best, other] = candidates;
  if (
    !best ||
    (other && rank(best) - rank(other) < 0.04 && Math.abs(best.shift - other.shift) > 50)
  )
    return null;
  return best;
}
