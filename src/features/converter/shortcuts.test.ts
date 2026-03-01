import { describe, expect, it } from "vitest";
import { CONVERTER_SHORTCUTS } from "./shortcuts";
describe("converter keyboard layout", () => {
  it("has unique, reachable bindings", () => {
    const keys = [
      ..."abcdefghijklmnopqrstuvwxyz0123456789,.[]?=+- <>",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Escape",
      "Enter",
      "Delete",
      "Backspace",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "F2",
      "F6",
    ];
    const reached = new Set<string>();
    for (const key of keys)
      for (let mask = 0; mask < 16; mask++) {
        const event = new KeyboardEvent("keydown", {
          key,
          shiftKey: !!(mask & 1),
          ctrlKey: !!(mask & 2),
          metaKey: !!(mask & 4),
          altKey: !!(mask & 8),
        });
        const matches = CONVERTER_SHORTCUTS.filter((s) => s.matches(event));
        expect(matches.length, key + " " + mask).toBeLessThanOrEqual(1);
        if (matches.length) reached.add(matches[0].id);
      }
    expect(CONVERTER_SHORTCUTS.filter((s) => !reached.has(s.id))).toEqual([]);
    expect(reached.size).toBe(CONVERTER_SHORTCUTS.length);
  });
  it.each([
    ["N", {}, "select-next-segment"],
    ["n", { shiftKey: true }, "select-previous-segment"],
    ["Z", { metaKey: true }, "undo"],
    ["z", { ctrlKey: true, shiftKey: true }, "redo"],
    ["<", { shiftKey: true }, "earlier"],
    ["†", { altKey: true, code: "KeyT" }, "focus-target-count"],
  ] as const)("handles %s with modifiers", (key, options, id) => {
    expect(
      CONVERTER_SHORTCUTS.filter((s) =>
        s.matches(new KeyboardEvent("keydown", { key, ...options }))
      ).map((s) => s.id)
    ).toEqual([id]);
  });
});
