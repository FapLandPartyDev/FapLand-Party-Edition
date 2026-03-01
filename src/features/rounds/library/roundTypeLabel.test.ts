import { describe, expect, it } from "vitest";
import { formatRoundTypeLabel } from "./helpers";

const labels = { normal: "Normal", finale: "Finale" };

describe("formatRoundTypeLabel", () => {
  it("shows a neutral Finale label for cum rounds in Safe Mode", () => {
    expect(formatRoundTypeLabel("Cum", true, labels)).toBe("Finale");
  });

  it("keeps the full type outside Safe Mode", () => {
    expect(formatRoundTypeLabel("Cum", false, labels)).toBe("Cum");
    expect(formatRoundTypeLabel("Interjection", true, labels)).toBe("Interjection");
    expect(formatRoundTypeLabel(null, true, labels)).toBe("Normal");
  });
});
