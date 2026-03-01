import { expect, it } from "vitest";
import { detectHits, estimateSync, retime } from "./beatSync";
const actions = Array.from({ length: 120 }, (_, i) => ({ at: i * 250, pos: i % 2 ? 100 : 0 }));
const section = (start: number, shift: number) => ({
  start,
  end: start + 10000,
  hits: Array.from({ length: 19 }, (_, i) => start + (i + 1) * 500 + shift),
});
it("recovers drift and interpolates between sections", () => {
  const r = estimateSync(
    [section(0, -90), section(10000, -10), section(20000, 60)],
    actions,
    "low"
  );
  expect(r?.drift).toBe(true);
  expect(retime(10000, r!.anchors)).toBe(9950);
  expect(retime(0, r!.anchors)).toBe(0);
  expect(retime(30000, r!.anchors)).toBe(30060);
});
it("rejects static video, periodic aliases, and inconsistent sections", () => {
  expect(detectHits(new Uint8Array(48 * 500), 0)).toEqual([]);
  expect(
    estimateSync(
      [section(0, 125)],
      actions.map((a) => ({ ...a, at: a.at / 2 })),
      "low"
    )
  ).toBeNull();
  expect(
    estimateSync([section(0, 0), section(10000, 100), section(20000, 0)], actions, "low")
  ).toBeNull();
});
it("matches high points and ignores a missed dot", () => {
  const sample = section(0, 190);
  sample.hits.splice(3, 1);
  expect(estimateSync([sample], actions, "high")?.shift).toBe(-60);
});
