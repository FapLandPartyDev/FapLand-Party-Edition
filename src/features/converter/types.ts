export type SegmentType = "Normal" | "Interjection" | "Cum";

export type RoundCutRangeDraft = {
  id: string;
  startTimeMs: number;
  endTimeMs: number;
};

export type SegmentCutMarkDraft = {
  markInMs: number | null;
  markOutMs: number | null;
};

export type SegmentDraft = {
  /** Editor-only link for keeping extracted footage directly below its source. */
  invasionOf?: string;
  id: string;
  startTimeMs: number;
  endTimeMs: number;
  cutRanges: RoundCutRangeDraft[];
  type: SegmentType;
  customName?: string | null;
  excludeFromNumbering: boolean;
  bpm: number | null;
  difficulty: number | null;
  bpmOverride: boolean;
  difficultyOverride: boolean;
};

export type InstalledSourceOption = {
  id: string;
  heroId: string | null;
  label: string;
  roundName: string;
  startTimeMs: number | null;
  endTimeMs: number | null;
  type: SegmentType;
  bpm: number | null;
  difficulty: number | null;
  excludeFromNumbering: boolean;
  videoUri: string;
  funscriptUri: string | null;
  cutRangesJson: string | null;
  videoDurationMs: number | null;
  heroName: string | null;
  heroAuthor: string | null;
  heroDescription: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type HeroOption = {
  id: string;
  label: string;
  name: string;
  author: string | null;
  description: string | null;
};

export type DragState = {
  segmentId: string;
  edge: "start" | "end";
  pointerX: number;
  currentPointerX: number;
  initialScrollLeft: number;
  initialStartTimeMs: number;
  initialEndTimeMs: number;
};

/* ─── Constants ──────────────────────────────────────────────────── */

export const CONVERTER_ZOOM_KEY = "converter.timeline.zoomPxPerSec";
export const CONVERTER_PAUSE_GAP_KEY = "converter.autodetect.pauseGapMs";
export const CONVERTER_MIN_ROUND_KEY = "converter.autodetect.minRoundMs";
export const CONVERTER_AUTO_TRIM_ROUNDS_KEY = "converter.autodetect.autoTrimRounds";
export const CONVERTER_TRIM_ALLOWANCE_KEY = "converter.autodetect.trimAllowanceMs";

export const DEFAULT_ZOOM_PX_PER_SEC = 80;
export const MIN_ZOOM_PX_PER_SEC = 1;
export const MAX_ZOOM_PX_PER_SEC = 480;
export const DEFAULT_PAUSE_GAP_MS = 900;
export const DEFAULT_MIN_ROUND_MS = 180_000;
export const DEFAULT_TRIM_ALLOWANCE_MS = 1_000;
export const MIN_SEGMENT_MS = 100;

/* ─── Pure Utilities ─────────────────────────────────────────────── */

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function normalizeDetectionInput(value: string, min: number, fallback: number): number {
  const parsed = Number(value.trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.floor(parsed));
}

export function normalizeOptionalNumberInput(
  value: string,
  min: number,
  max: number,
  integer = false
): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  const rounded = integer ? Math.round(parsed) : parsed;
  return clamp(rounded, min, max);
}

export function isLocalResourceUri(uri: string | null | undefined): boolean {
  if (!uri) return false;
  return uri.startsWith("app://media/") || uri.startsWith("file://");
}

export function formatMs(timeMs: number): string {
  const safe = Math.max(0, Math.floor(timeMs));
  const totalSeconds = Math.floor(safe / 1000);
  const ms = safe % 1000;
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${Math.floor(
    ms / 10
  )
    .toString()
    .padStart(2, "0")}`;
}

export function sortSegments(input: SegmentDraft[]): SegmentDraft[] {
  return [...input].sort((a, b) => {
    if (a.startTimeMs !== b.startTimeMs) return a.startTimeMs - b.startTimeMs;
    if (a.endTimeMs !== b.endTimeMs) return a.endTimeMs - b.endTimeMs;
    return a.id.localeCompare(b.id);
  });
}

export function assignSegmentOrdinals(
  input: SegmentDraft[]
): Array<{ segment: SegmentDraft; ordinal: number | null }> {
  let ordinal = 0;
  return sortSegments(input).map((segment) => {
    if (segment.excludeFromNumbering) return { segment, ordinal: null };
    ordinal += 1;
    return { segment, ordinal };
  });
}

export function segmentsOverlap(
  a: Pick<SegmentDraft, "startTimeMs" | "endTimeMs">,
  b: Pick<SegmentDraft, "startTimeMs" | "endTimeMs">
): boolean {
  return a.startTimeMs < b.endTimeMs && b.startTimeMs < a.endTimeMs;
}

export function assignSegmentLanes(
  segments: SegmentDraft[]
): Array<{ segment: SegmentDraft; lane: number }> {
  const sorted = sortSegments(segments);
  const owners = new Map<string, SegmentDraft>();
  const byGap = new Map<string, string>();
  for (const row of sorted) {
    if (row.type === "Interjection") continue;
    owners.set(row.id, row);
    for (const cut of row.cutRanges) byGap.set(cut.startTimeMs + ":" + cut.endTimeMs, row.id);
  }
  // Published rounds have fresh IDs. A matching exclusion restores the association.
  const children = new Map<string, string>();
  for (const row of sorted) {
    if (row.type !== "Interjection") continue;
    const owner = row.invasionOf ?? byGap.get(row.startTimeMs + ":" + row.endTimeMs);
    if (owner && owners.has(owner)) children.set(row.id, owner);
  }
  const ends: number[] = [];
  const primary = new Map<string, number>();
  function place(row: SegmentDraft, lanes: number[]) {
    let lane = lanes.findIndex((end) => end <= row.startTimeMs);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = row.endTimeMs;
    return lane;
  }
  for (const row of sorted) if (!children.has(row.id)) primary.set(row.id, place(row, ends));
  // Insert lanes only where needed. Keep chronological order for numbering and export.
  const below = ends.map(() => [] as number[]);
  const placements = sorted.map((segment) => {
    const parent = children.get(segment.id);
    const lane = primary.get(parent ?? segment.id)!;
    return { segment, lane, offset: parent ? 1 + place(segment, below[lane]) : 0 };
  });
  let extra = 0;
  const base = below.map((rows, i) => {
    const index = i + extra;
    extra += rows.length;
    return index;
  });
  return placements.map(({ segment, lane, offset }) => ({ segment, lane: base[lane] + offset }));
}

export function validateSegments(
  segments: SegmentDraft[],
  durationMs: number,
  options: { allowOverlaps?: boolean } = {}
): string | null {
  for (const segment of segments) {
    if (!Number.isFinite(segment.startTimeMs) || !Number.isFinite(segment.endTimeMs)) {
      return "Segment times must be finite numbers.";
    }
    if (segment.startTimeMs < 0 || segment.endTimeMs < 0) {
      return "Segment times cannot be negative.";
    }
    if (segment.endTimeMs > durationMs) {
      return "Segment end exceeds source video duration.";
    }
    if (segment.startTimeMs >= segment.endTimeMs) {
      return "Segment start must be before end.";
    }
    const sortedCuts = [...(segment.cutRanges ?? [])].sort((a, b) => a.startTimeMs - b.startTimeMs);
    for (let cutIndex = 0; cutIndex < sortedCuts.length; cutIndex += 1) {
      const cut = sortedCuts[cutIndex];
      if (!cut) continue;
      if (!Number.isFinite(cut.startTimeMs) || !Number.isFinite(cut.endTimeMs)) {
        return "Cut times must be finite numbers.";
      }
      if (cut.startTimeMs < segment.startTimeMs || cut.endTimeMs > segment.endTimeMs) {
        return "Cuts must stay inside their segment.";
      }
      if (cut.startTimeMs >= cut.endTimeMs) {
        return "Cut start must be before end.";
      }
      if (cut.endTimeMs - cut.startTimeMs < MIN_SEGMENT_MS) {
        return "Cut is too short.";
      }
      if (cut.startTimeMs <= segment.startTimeMs && cut.endTimeMs >= segment.endTimeMs) {
        return "A cut cannot remove an entire segment.";
      }
      const previousCut = sortedCuts[cutIndex - 1];
      if (previousCut && cut.startTimeMs < previousCut.endTimeMs) {
        return "Cuts must not overlap.";
      }
    }
  }

  if (!options.allowOverlaps) {
    const sorted = sortSegments(segments);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const current = sorted[i];
      if (!prev || !current) continue;
      if (segmentsOverlap(prev, current)) {
        return "Segments must not overlap.";
      }
    }
  }

  return null;
}

export function createSegmentId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `segment-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}
