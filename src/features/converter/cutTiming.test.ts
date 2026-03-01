import { describe, it, expect } from "vitest";
import {
  zoomCenter,
  markOffsets,
  rangeAt,
  acceptsDuration,
  draggedEdge,
  snapTime,
  timecode,
} from "./cutTiming";
describe("precision timeline", () => {
  it("keeps the hovered time fixed while zooming and clamps at the source ends", () => {
    expect(zoomCenter(10000, 16000, 8000, 0.8, 60000)).toBeCloseTo(20400);
    expect(zoomCenter(0, 10000, 20000, 0.9, 60000)).toBe(10000);
    expect(zoomCenter(50000, 10000, 20000, 0.1, 60000)).toBe(50000);
  });
  it("keeps both mark handles usable at either edge and on short or reversed ranges", () => {
    expect(rangeAt(20000, 18000)).toEqual([18000, 20000]);
    for (const a of [0, 5, 200, 1250, 1280])
      for (const b of [0, 5, 201, 1250, 1280]) {
        const [x, y] = markOffsets(a, b, 1280);
        expect(Math.abs(a + x - b - y)).toBeGreaterThanOrEqual(32);
        expect(Math.min(a + x, b + y)).toBeGreaterThanOrEqual(0);
        expect(Math.max(a + x, b + y)).toBeLessThanOrEqual(1250);
      }
  });
  it("ignores clicks and tremor on a handle even at low zoom", () => {
    expect(draggedEdge(20000, 0, 600000, 600, [], false)).toBeNull();
    expect(draggedEdge(20000, 2, 600000, 600, [], false)).toBeNull();
    expect(draggedEdge(20000, 5, 60000, 600, [], false)).toBe(20500);
  });
  it("snaps only within tolerance without altering the source points", () => {
    const points = [
      { at: 50, pos: 10 },
      { at: 140, pos: 90 },
    ];
    expect(snapTime(points, 125, 20)).toBe(140);
    expect(snapTime(points, 125, 10)).toBe(125);
    expect(draggedEdge(100, 5, 5000, 1000, points, true)).toBe(140);
    expect(points.map((a) => a.at)).toEqual([50, 140]);
    expect(timecode(123456)).toBe("02:03.456");
  });
  it("refuses partial metadata after a reload", () => {
    expect(acceptsDuration(60000, 8000)).toBe(false);
    expect(acceptsDuration(0, Infinity)).toBe(false);
    expect(acceptsDuration(60000, 59999)).toBe(true);
  });
});
