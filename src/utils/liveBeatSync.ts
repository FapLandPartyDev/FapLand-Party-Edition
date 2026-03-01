import { THEHANDY_OFFSET_MAX_MS, THEHANDY_OFFSET_MIN_MS } from "../constants/theHandy";
import type { BeatTarget, BeatWindow } from "./beatSync";

type Phase = Exclude<BeatTarget, "auto">;
type Action = { at: number; pos: number };
type Candidate = { target: Phase; shift: number; score: number; quality: number };

// Retain recent evidence while waiting for a distinctive passage. Split overlaps
// halfway through so repeated scans cannot count the same flash twice.
export function extendEvidence(previous: BeatWindow | null, sample: BeatWindow): BeatWindow {
  if (
    !previous ||
    sample.start < previous.start ||
    sample.start > previous.end ||
    sample.end <= previous.end
  )
    return sample;
  const start = Math.max(previous.start, sample.end - 60000);
  const split = (sample.start + previous.end) / 2;
  return {
    start,
    end: sample.end,
    hits: [
      ...previous.hits.filter((at) => at >= start && at < split),
      ...sample.hits.filter((at) => at >= split),
    ],
  };
}

export const maxSearchMs = Math.min(THEHANDY_OFFSET_MAX_MS, -THEHANDY_OFFSET_MIN_MS);
function evaluateSection(
  sample: BeatWindow,
  actions: Action[],
  target: BeatTarget,
  rangeMs: number
) {
  // Playback reads the script at video time + offset, the inverse of a script shift.
  const max = Math.min(rangeMs, maxSearchMs),
    min = -max;
  const start = sample.start + 100,
    end = sample.end - 100;
  const hits = sample.hits.filter((at) => at >= start && at <= end);
  if (hits.length < 8) return null;
  const phases: Phase[] = target === "auto" ? ["low", "high", "all"] : [target];
  const candidates: Candidate[] = [];
  for (const phase of phases) {
    const beats = actions
      .filter(({ at, pos }, i) => {
        if (at < start - max || at > end - min) return false;
        if (phase === "all") return true;
        const prev = actions[i - 1]?.pos,
          next = actions[i + 1]?.pos;
        return phase === "low" ? pos < prev && pos <= next : pos > prev && pos >= next;
      })
      .map((a) => a.at);
    // Compare the entire sequence, including missing and extra hits. A flash
    // can explain only one action, even in a rapid burst.
    for (let shift = min; shift <= max; shift += 10) {
      let j = 0,
        count = 0,
        score = 0,
        matched = 0;
      for (const beat of beats) {
        const at = beat + shift;
        if (at < start || at > end) continue;
        count++;
        while (j < hits.length && hits[j] < at - 60) j++;
        if (j === hits.length || hits[j] > at + 60) continue;
        score += 1 - Math.abs(hits[j++] - at) / 80;
        matched++;
      }
      const quality = score / Math.max(count, hits.length);
      if (matched >= 8 && quality >= 0.6)
        candidates.push({
          target: phase,
          shift,
          quality,
          score: score - (count + hits.length - 2 * matched) * 0.45,
        });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best || best.quality < 0.72) return null;
  // A repeated rhythm may fit several whole-beat offsets equally well.
  // Never break that tie by preferring the offset closest to zero.
  const other = candidates.find((c) => Math.abs(c.shift - best.shift) > 80);
  if (other && best.score - other.score < Math.max(1.8, Math.sqrt(hits.length) * 0.4))
    return "ambiguous" as const;
  return best;
}

export function matchLiveSection(
  sample: BeatWindow,
  actions: Action[],
  target: BeatTarget,
  rangeMs = maxSearchMs
) {
  const result = evaluateSection(sample, actions, target, rangeMs);
  return result === "ambiguous" ? null : result;
}

export function scanLiveSection(
  previous: BeatWindow | null,
  sample: BeatWindow,
  actions: Action[],
  target: BeatTarget,
  rangeMs = maxSearchMs
) {
  const combined = extendEvidence(previous, sample);
  // A distinctive new passage can recover immediately after a quiet section.
  const fresh = evaluateSection(sample, actions, target, rangeMs);
  const result =
    (!fresh || fresh === "ambiguous") && combined !== sample && sample.hits.length >= 4
      ? (evaluateSection(combined, actions, target, rangeMs) ?? fresh)
      : fresh;
  const match = result === "ambiguous" ? null : result;
  return {
    match,
    ambiguous: result === "ambiguous",
    evidence: !sample.hits.length ? null : match ? sample : combined,
  };
}
