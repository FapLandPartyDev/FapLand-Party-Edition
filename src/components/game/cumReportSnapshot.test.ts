import { describe, expect, it } from "vitest";
import {
  createMotionGuard,
  deviceMotionBlocked,
  selectReportedPlayback,
} from "./cumReportSnapshot";

describe("selectReportedPlayback", () => {
  const main = { id: "main-playback" };
  const intermediary = { id: "interjection-playback" };

  it("captures nothing during an interjection countdown, even though the segment is still main", () => {
    expect(
      selectReportedPlayback({ countdownActive: true, segmentKind: "main", main, intermediary })
    ).toBeNull();
  });

  it("captures the interjection while it is on screen, not the retained main record", () => {
    expect(
      selectReportedPlayback({
        countdownActive: false,
        segmentKind: "intermediary",
        main,
        intermediary,
      })
    ).toBe(intermediary);
  });

  it("captures the main video while it plays, and nothing while it is still loading", () => {
    expect(
      selectReportedPlayback({ countdownActive: false, segmentKind: "main", main, intermediary })
    ).toBe(main);
    expect(
      selectReportedPlayback({
        countdownActive: false,
        segmentKind: "main",
        main: null,
        intermediary,
      })
    ).toBeNull();
  });
});

describe("deviceMotionBlocked / createMotionGuard (every device-motion path)", () => {
  const free = { current: false };
  const manual = { current: true };
  const noReport = { current: false };

  it("blocks motion while a report is pending (for its whole lifetime) or after a manual stop", () => {
    expect(deviceMotionBlocked(free, noReport)).toBe(false);
    expect(deviceMotionBlocked(free, { current: true })).toBe(true);
    expect(deviceMotionBlocked(manual, noReport)).toBe(true);
  });

  it("discards a command (e.g. a generated-sequence sync) started before a report", () => {
    const epoch = { current: 3 };
    const startedAt = epoch.current;
    epoch.current += 1; // reported (and since cancelled) while the command awaited
    expect(deviceMotionBlocked(free, noReport, epoch, startedAt)).toBe(true);
    expect(deviceMotionBlocked(free, noReport, epoch, epoch.current)).toBe(false);
  });

  it("returns an isCurrent check that turns false on a report, a newer epoch or a paid pause", () => {
    const report = { current: false };
    const epoch = { current: 0 };
    let pauseRunning = false;
    const isCurrent = createMotionGuard(free, report, epoch, () => !pauseRunning);
    expect(isCurrent()).toBe(true);
    pauseRunning = true;
    expect(isCurrent()).toBe(false);
    pauseRunning = false;
    report.current = true;
    expect(isCurrent()).toBe(false);
    report.current = false;
    epoch.current += 1;
    expect(isCurrent()).toBe(false);
  });
});
