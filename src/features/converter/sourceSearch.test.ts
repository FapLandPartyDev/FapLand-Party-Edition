import { it, expect, describe } from "vitest";
import { roundIndex, searchSources, defaultFilters, adjacentIndex } from "./sourceSearch";
describe("source finder", () => {
  const rows = ["Lake 10", "Laké 2", "Harbor", "Lake"].map((name, i) => ({
    id: String(i),
    index: roundIndex(
      name,
      "North Team",
      i === 2 ? "Lake" : "",
      "file:///clips/Sky%20Blue-" + i + ".mp4"
    ),
    videoDurationMs: i === 1 ? null : 60000 * (i + 1),
    funscriptUri: i % 2 ? "pond.funscript" : null,
    createdAt: new Date(2026, 1, i + 1),
  }));
  it("ranks title hits above descriptions and sorts numbered names naturally", () => {
    expect(searchSources(rows, { ...defaultFilters, query: "lake" }).map((r) => r.id)).toEqual([
      "3",
      "1",
      "0",
      "2",
    ]);
  });
  it("supports decoded filenames, multiple words, script availability and unknown lengths", () => {
    expect(
      searchSources(
        rows,
        { ...defaultFilters, query: "TEAM sky_blue lake", script: "with", order: "long" },
        3
      ).map((r) => r.id)
    ).toEqual(["3", "1"]);
    expect(
      searchSources(rows, { ...defaultFilters, script: "missing", order: "recent" }).map(
        (r) => r.id
      )
    ).toEqual(["2", "0"]);
  });
  it("wraps both ways and skips removed neighbors", () => {
    expect(adjacentIndex(rows, 3, 1)).toBe(0);
    expect(adjacentIndex(rows, 0, -1)).toBe(3);
    expect(adjacentIndex(rows, -1, 1, { ids: ["0", "gone", "gone too", "2"], at: 1 })).toBe(2);
  });
});
