import { describe, expect, it } from "vitest";
import { buildRoundRenderRows, type RoundLibraryEntry } from "./roundRows";

function round(id: string, heroId: string | null = null): RoundLibraryEntry {
  return {
    id,
    name: id,
    heroId,
    hero: heroId ? { id: heroId, name: `Hero ${heroId}` } : null,
  } as unknown as RoundLibraryEntry;
}

describe("buildRoundRenderRows", () => {
  it("places all standalone rounds in one block after every group, keeping order", () => {
    const rows = buildRoundRenderRows([
      round("s1"),
      round("a1", "a"),
      round("s2"),
      round("b1", "b"),
      round("a2", "a"),
      round("s3"),
    ]);

    expect(rows.map((row) => (row.kind === "standalone" ? row.round.id : row.groupKey))).toEqual([
      "id:a",
      "id:b",
      "s1",
      "s2",
      "s3",
    ]);
  });

  it("keeps a purely standalone list unchanged", () => {
    const rows = buildRoundRenderRows([round("s1"), round("s2")]);
    expect(rows.map((row) => row.kind)).toEqual(["standalone", "standalone"]);
  });
});
