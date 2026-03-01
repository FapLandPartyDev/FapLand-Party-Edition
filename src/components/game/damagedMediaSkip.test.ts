import { describe, expect, it } from "vitest";
import {
  createDamageSkipState,
  decideDamageSkip,
  findKnownRangeJump,
  formatSkipTime,
  noteKnownRangeResume,
  retargetResume,
  splitForReport,
} from "./damagedMediaSkip";

describe("decideDamageSkip", () => {
  it("gives up when nothing ever played, so the transcode fallback can take over", () => {
    const state = createDamageSkipState();
    expect(decideDamageSkip(state, { errorAtSec: 0, endSec: 120, hadPlayableData: false })).toEqual(
      { action: "give-up" }
    );
  });

  it("resumes a little past the error and backs off while errors keep coming", () => {
    const state = createDamageSkipState();
    const first = decideDamageSkip(state, { errorAtSec: 34.9, endSec: 120, hadPlayableData: true });
    expect(first).toEqual({ action: "resume", resumeAtSec: 35.9, skippedFromSec: 34.9 });

    const second = decideDamageSkip(state, {
      errorAtSec: 35.9,
      endSec: 120,
      hadPlayableData: true,
    });
    expect(second).toMatchObject({ action: "resume", resumeAtSec: 37.9 });

    const third = decideDamageSkip(state, { errorAtSec: 37.9, endSec: 120, hadPlayableData: true });
    expect(third).toMatchObject({ action: "resume", resumeAtSec: 41.9 });
  });

  it("resets the back-off once playback has run cleanly for a while", () => {
    const state = createDamageSkipState();
    decideDamageSkip(state, { errorAtSec: 10, endSec: 120, hadPlayableData: true });
    decideDamageSkip(state, { errorAtSec: 11, endSec: 120, hadPlayableData: true });
    const later = decideDamageSkip(state, { errorAtSec: 60, endSec: 120, hadPlayableData: true });
    expect(later).toMatchObject({ action: "resume", resumeAtSec: 61 });
  });

  it("treats an error at a trimmed round's start as damage even with nothing played yet", () => {
    const state = createDamageSkipState();
    expect(
      decideDamageSkip(state, { errorAtSec: 300, endSec: 600, hadPlayableData: false })
    ).toEqual({ action: "resume", resumeAtSec: 301, skippedFromSec: 300 });
  });

  it("records an error that fires before the post-reload seek at the resume point", () => {
    const state = createDamageSkipState();
    decideDamageSkip(state, { errorAtSec: 34.9, endSec: 120, hadPlayableData: true });
    // The reloaded element errors again while still at 0, before seeking to 35.9.
    expect(
      decideDamageSkip(state, {
        errorAtSec: 0,
        endSec: 120,
        hadPlayableData: true,
        resumePending: true,
      })
    ).toEqual({
      action: "resume",
      resumeAtSec: 37.9,
      skippedFromSec: 35.9,
    });
  });

  it("handles damage the player scrubbed back to as a new spot", () => {
    const state = createDamageSkipState();
    decideDamageSkip(state, { errorAtSec: 90, endSec: 120, hadPlayableData: true });
    decideDamageSkip(state, { errorAtSec: 91, endSec: 120, hadPlayableData: true });
    expect(decideDamageSkip(state, { errorAtSec: 30, endSec: 120, hadPlayableData: true })).toEqual(
      { action: "resume", resumeAtSec: 31, skippedFromSec: 30 }
    );
  });

  it("keeps trying a trimmed round whose first reload fails before its seek", () => {
    const state = createDamageSkipState();
    decideDamageSkip(state, { errorAtSec: 300, endSec: 600, hadPlayableData: false });
    expect(
      decideDamageSkip(state, {
        errorAtSec: 0,
        endSec: 600,
        hadPlayableData: false,
        resumePending: true,
      })
    ).toEqual({ action: "resume", resumeAtSec: 303, skippedFromSec: 301 });
  });

  it("never resumes past the end of the round", () => {
    const state = createDamageSkipState();
    expect(
      decideDamageSkip(state, { errorAtSec: 119.5, endSec: 120, hadPlayableData: true })
    ).toMatchObject({ action: "resume", resumeAtSec: 120 });
  });

  it("stops retrying after too many errors in one file", () => {
    const state = createDamageSkipState();
    let decision = decideDamageSkip(state, { errorAtSec: 1, endSec: null, hadPlayableData: true });
    for (let index = 0; index < 60 && decision.action === "resume"; index += 1) {
      decision = decideDamageSkip(state, {
        errorAtSec: decision.resumeAtSec,
        endSec: null,
        hadPlayableData: true,
      });
    }
    expect(decision).toEqual({ action: "give-up" });
  });
});

describe("noteKnownRangeResume", () => {
  it("continues from the known jump when that reload fails before its seek lands", () => {
    const state = createDamageSkipState();
    // A damaged opening (0–330 s) was jumped over; the reload fails while it still reads 0 s.
    noteKnownRangeResume(state, 330.5);
    expect(
      decideDamageSkip(state, {
        errorAtSec: 0,
        endSec: 600,
        hadPlayableData: false,
        resumePending: true,
      })
    ).toEqual({ action: "resume", skippedFromSec: 330.5, resumeAtSec: 331.5 });
  });
});

describe("findKnownRangeJump", () => {
  const ranges = [
    { startSec: 30, endSec: 32 },
    { startSec: 70, endSec: 120 },
  ];

  it("jumps just before a known damaged range is reached", () => {
    expect(findKnownRangeJump(29.5, ranges)).toBe(32.5);
    expect(findKnownRangeJump(31, ranges)).toBe(32.5);
  });

  it("leaves healthy parts alone", () => {
    expect(findKnownRangeJump(10, ranges)).toBeNull();
    expect(findKnownRangeJump(32.6, ranges)).toBeNull();
  });
});

describe("formatSkipTime", () => {
  it("formats minutes and hours", () => {
    expect(formatSkipTime(35)).toBe("0:35");
    expect(formatSkipTime(2467)).toBe("41:07");
    expect(formatSkipTime(3725)).toBe("1:02:05");
  });
});

describe("retargetResume", () => {
  it("backs off from where a redirected resume really went", () => {
    const state = createDamageSkipState();
    const first = decideDamageSkip(state, { errorAtSec: 59, endSec: 600, hadPlayableData: true });
    expect(first).toMatchObject({ action: "resume" });
    // The reload was sent past a known damaged range instead, and failed there.
    retargetResume(state, 480.5);
    const second = decideDamageSkip(state, {
      errorAtSec: 0,
      endSec: 600,
      hadPlayableData: true,
      resumePending: true,
    });
    expect(second).toMatchObject({ action: "resume", skippedFromSec: 480.5 });
    if (second.action === "resume") expect(second.resumeAtSec).toBeGreaterThan(480.5);
  });
});

describe("findKnownRangeJump across ranges", () => {
  it("continues past a range that starts where the jump lands", () => {
    const ranges = [
      { startSec: 14.5, endSec: 15.5 },
      { startSec: 16, endSec: 20 },
    ];
    expect(findKnownRangeJump(15, ranges)).toBe(20.5);
  });

  it("returns null outside every range", () => {
    expect(findKnownRangeJump(5, [{ startSec: 14.5, endSec: 15.5 }])).toBeNull();
  });
});

describe("splitForReport", () => {
  it("keeps a short range whole and splits a long one into accepted pieces", () => {
    expect(splitForReport({ startSec: 34.9, endSec: 35.9 })).toEqual([
      { startSec: 34.9, endSec: 35.9 },
    ]);
    expect(splitForReport({ startSec: 35.9, endSec: 73.9 })).toEqual([
      { startSec: 35.9, endSec: 64.9 },
      { startSec: 64.9, endSec: 73.9 },
    ]);
    // A length of an exact multiple ends with a whole piece, not a sliver.
    expect(splitForReport({ startSec: 0.1, endSec: 58.1 })).toHaveLength(2);
    expect(splitForReport({ startSec: 0, endSec: Number.POSITIVE_INFINITY })).toEqual([]);
  });
});
