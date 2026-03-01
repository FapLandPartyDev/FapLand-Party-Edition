import { describe, expect, it, vi } from "vitest";
import { measureShelfHeight } from "./RoundGrid";

describe("measureShelfHeight", () => {
  it("uses the ResizeObserver border box without touching layout", () => {
    const element = document.createElement("div");
    const getRect = vi.spyOn(element, "getBoundingClientRect");
    const entry = {
      borderBoxSize: [{ blockSize: 312.5, inlineSize: 900 }],
    } as unknown as ResizeObserverEntry;

    expect(measureShelfHeight(element, entry)).toBe(312.5);
    expect(getRect).not.toHaveBeenCalled();
  });

  it("falls back to a live measurement when no observer entry is available", () => {
    const element = document.createElement("div");
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ height: 140 } as DOMRect);

    expect(measureShelfHeight(element)).toBe(140);
    expect(
      measureShelfHeight(element, { borderBoxSize: [] } as unknown as ResizeObserverEntry)
    ).toBe(140);
  });
});
