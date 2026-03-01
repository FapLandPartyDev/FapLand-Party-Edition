import { describe, expect, it } from "vitest";
import {
  BUTTON_TEXT_DARK,
  BUTTON_TEXT_LIGHT,
  contrastRatio,
  readableButtonColors,
} from "./buttonContrast";

describe("readableButtonColors", () => {
  it("puts dark text on light fills and light text on dark fills", () => {
    // Light cyan (the regressed Roll Dice fill) gets dark text.
    expect(readableButtonColors(0x5fd3e8).text).toBe(BUTTON_TEXT_DARK);
    expect(readableButtonColors(0x10203a).text).toBe(BUTTON_TEXT_LIGHT);
  });

  it("reaches at least 4.5:1 for any fill, also when the text colour is fixed", () => {
    const fills = [0x5fd3e8, 0x22d3ee, 0xec4899, 0x8b5cf6, 0x7a7a7a, 0x777777, 0xffffff, 0x000000];
    for (const fill of fills) {
      const rest = readableButtonColors(fill);
      expect(contrastRatio(rest.fill, rest.text)).toBeGreaterThanOrEqual(4.5);
      // Hover / pressed shades keep the rest-state label colour readable.
      for (const shade of [0xffffff, 0x000000]) {
        const state = readableButtonColors(
          // mid-way towards white / black
          ((((fill >> 16) & 0xff) + ((shade >> 16) & 0xff)) >> 1) * 0x10000 +
            ((((fill >> 8) & 0xff) + ((shade >> 8) & 0xff)) >> 1) * 0x100 +
            (((fill & 0xff) + (shade & 0xff)) >> 1),
          rest.text
        );
        expect(contrastRatio(state.fill, rest.text)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
