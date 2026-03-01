import { describe, expect, it } from "vitest";
import { formatRoundTitleLabel, splitRoundTitle } from "./helpers";

describe("splitRoundTitle", () => {
  it("keeps a trailing round label separate so it survives truncation", () => {
    expect(splitRoundTitle("Fap Hero Era!(Bastati) Hard Mode - round 7")).toEqual({
      head: "Fap Hero Era!(Bastati) Hard Mode",
      tail: " - round 7",
    });
    expect(splitRoundTitle("Crystal Vanguard Round 12")).toEqual({
      head: "Crystal Vanguard",
      tail: " Round 12",
    });
    expect(splitRoundTitle("Mix Part 3")).toEqual({ head: "Mix", tail: " Part 3" });
    expect(splitRoundTitle("Endurance Set 4")).toEqual({ head: "Endurance Set", tail: " 4" });
  });

  it("leaves titles without a trailing number intact", () => {
    expect(splitRoundTitle("vite.config")).toEqual({ head: "vite.config", tail: "" });
    expect(splitRoundTitle("3DX 1080p 60FPS")).toEqual({ head: "3DX 1080p 60FPS", tail: "" });
    expect(splitRoundTitle("1080")).toEqual({ head: "1080", tail: "" });
  });
});

describe("formatRoundTitleLabel", () => {
  it("turns a title tail into a short label", () => {
    expect(formatRoundTitleLabel(" - round 7")).toBe("Round 7");
    expect(formatRoundTitleLabel(" Round 12")).toBe("Round 12");
    expect(formatRoundTitleLabel(" 4")).toBe("#4");
    expect(formatRoundTitleLabel("")).toBe("");
  });
});
