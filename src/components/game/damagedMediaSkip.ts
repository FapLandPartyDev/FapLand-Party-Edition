// The in-flight patch for damaged video files. Chromium stops a <video> for good at the
// first packet it cannot decode, which used to end the round. Instead, the player:
//   1. jumps over ranges already known to be damaged (from a file health check or an
//      earlier skip) just before it reaches them, so playback never hits the error, and
//   2. when it does hit an unknown damaged spot, reloads the same file and resumes a little
//      further on, backing off (1 s, 2 s, 4 s, 8 s) while errors keep coming.
// The original file is only ever read; nothing is copied or rewritten.

export type SkipRange = { startSec: number; endSec: number };

export type DamageSkipDecision =
  { action: "resume"; resumeAtSec: number; skippedFromSec: number } | { action: "give-up" };

const INITIAL_SKIP_SEC = 1;
const MAX_SKIP_SEC = 8;
const MAX_ERRORS_PER_SOURCE = 40;
/** Playback this far past the last skip counts as healthy again, so the back-off resets. */
const RECOVERED_AFTER_SEC = 5;
/** Start a known-range jump slightly early: scan times are accurate to about a second. */
export const KNOWN_RANGE_LEAD_SEC = 0.75;
const KNOWN_RANGE_TAIL_SEC = 0.5;

export type DamageSkipState = {
  errorCount: number;
  nextSkipSec: number;
  lastResumeAtSec: number | null;
};

export function createDamageSkipState(): DamageSkipState {
  return { errorCount: 0, nextSkipSec: INITIAL_SKIP_SEC, lastResumeAtSec: null };
}

/**
 * Records a jump over a known damaged range made after an error, so a failed reload is
 * handled from the jump target (not from 0 s) and still counts toward the error limit.
 */
export function noteKnownRangeResume(state: DamageSkipState, resumeAtSec: number): void {
  state.errorCount += 1;
  state.lastResumeAtSec = resumeAtSec;
}

/**
 * Records that a resume reload was sent further than planned (past a known damaged range),
 * so a failure there backs off from where playback really went, not from the planned spot.
 */
export function retargetResume(state: DamageSkipState, resumeAtSec: number): void {
  if (state.lastResumeAtSec !== null) state.lastResumeAtSec = resumeAtSec;
}

/** Below this, an error before any frame played means the file cannot be decoded at all. */
const START_OF_FILE_SEC = 1;

/**
 * Decides what to do after a decode error at `errorAtSec`. An error at the very start with
 * nothing played (a format Chromium cannot decode) is not damage: that goes to the transcode
 * fallback. A trimmed round that starts later in the file counts as damage even if its first
 * frame never showed.
 */
export function decideDamageSkip(
  state: DamageSkipState,
  input: {
    errorAtSec: number;
    endSec: number | null;
    hadPlayableData: boolean;
    /** True while the reload from the previous skip has not reached its seek target yet. */
    resumePending?: boolean;
  }
): DamageSkipDecision {
  if (!Number.isFinite(input.errorAtSec) || input.errorAtSec < 0) return { action: "give-up" };
  // A reload that fails again before its seek lands reads ~0 s; the damage is at the resume
  // point, so it is handled from there.
  const errorAtSec =
    input.resumePending && state.lastResumeAtSec !== null
      ? state.lastResumeAtSec
      : input.errorAtSec;
  if (!input.hadPlayableData && !input.resumePending && errorAtSec < START_OF_FILE_SEC) {
    return { action: "give-up" };
  }
  if (state.errorCount >= MAX_ERRORS_PER_SOURCE) return { action: "give-up" };

  // Back off only while errors keep coming right after a skip; damage elsewhere (later, or
  // earlier after the player scrubbed back) starts again with a short skip.
  if (
    !input.resumePending &&
    (state.lastResumeAtSec === null ||
      errorAtSec > state.lastResumeAtSec + RECOVERED_AFTER_SEC ||
      errorAtSec < state.lastResumeAtSec - RECOVERED_AFTER_SEC)
  ) {
    state.nextSkipSec = INITIAL_SKIP_SEC;
  }

  const skippedFromSec = errorAtSec;
  const resumeAtSec = errorAtSec + state.nextSkipSec;
  state.errorCount += 1;
  state.nextSkipSec = Math.min(MAX_SKIP_SEC, state.nextSkipSec * 2);
  state.lastResumeAtSec = resumeAtSec;

  // Resuming at or past the end simply finishes the round; that beats an error panel.
  const clampedResume =
    input.endSec !== null && Number.isFinite(input.endSec)
      ? Math.min(resumeAtSec, input.endSec)
      : resumeAtSec;
  return { action: "resume", resumeAtSec: clampedResume, skippedFromSec };
}

/**
 * Pieces stay safely under the longest single range the damage map accepts from playback
 * (30 s, MAX_PLAYBACK_SKIP_SEC), rounding included.
 */
export const MAX_REPORTED_RANGE_SEC = 29;

/**
 * Splits a skipped stretch into pieces the damage map accepts; it merges them back into one
 * range. A long stretch comes from many failed reloads in a row, each of which skipped on.
 */
export function splitForReport(range: SkipRange): SkipRange[] {
  if (!Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) return [];
  const pieceCount = Math.ceil((range.endSec - range.startSec) / MAX_REPORTED_RANGE_SEC);
  const pieces: SkipRange[] = [];
  for (let index = 0; index < pieceCount; index += 1) {
    const startSec = range.startSec + index * MAX_REPORTED_RANGE_SEC;
    const endSec = index === pieceCount - 1 ? range.endSec : startSec + MAX_REPORTED_RANGE_SEC;
    pieces.push({ startSec, endSec });
  }
  return pieces;
}

/**
 * Returns where to jump if `currentSec` is entering a known damaged range, else null. The
 * ranges are not merged (saved ones and ones found while playing), so a jump that lands in
 * or right before another range continues past that one too.
 */
export function findKnownRangeJump(
  currentSec: number,
  ranges: readonly SkipRange[]
): number | null {
  let targetSec: number | null = null;
  let positionSec = currentSec;
  // Each pass moves strictly forward, so this ends after at most one pass per range.
  for (let pass = 0; pass <= ranges.length; pass += 1) {
    const range = ranges.find(
      (candidate) =>
        positionSec >= candidate.startSec - KNOWN_RANGE_LEAD_SEC && positionSec < candidate.endSec
    );
    if (!range) break;
    targetSec = range.endSec + KNOWN_RANGE_TAIL_SEC;
    positionSec = targetSec;
  }
  return targetSec;
}

export function formatSkipTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  return `${hours > 0 ? `${hours}:` : ""}${mm}:${String(secs).padStart(2, "0")}`;
}
