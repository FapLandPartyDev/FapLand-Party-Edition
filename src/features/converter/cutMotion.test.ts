import { describe, it, expect, vi, afterEach } from "vitest";
import { historyCue, showEditCue } from "./cutMotion";
import type { SegmentDraft } from "./types";

function segment(id: string, startTimeMs: number, endTimeMs: number): SegmentDraft {
  return {
    id,
    startTimeMs,
    endTimeMs,
    type: "Normal",
    cutRanges: [],
    bpm: null,
    difficulty: null,
    bpmOverride: false,
    difficultyOverride: false,
    excludeFromNumbering: false,
  };
}

describe("timeline edit feedback", () => {
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
  afterEach(() => {
    if (original) Object.defineProperty(Element.prototype, "animate", original);
    else Reflect.deleteProperty(Element.prototype, "animate");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("only highlights changes and the former location of a removed round", () => {
    const ridge = segment("ridge", 0, 2000),
      lake = segment("lake", 1000, 3000);
    const cue = historyCue([ridge, lake], [{ ...ridge }, segment("dawn", 3000, 4000)]);
    expect(cue).toEqual({
      kind: "history",
      changed: new Set(["dawn"]),
      removed: [{ startTimeMs: 1000, endTimeMs: 3000 }],
    });
    expect(
      historyCue(
        [ridge],
        [{ ...ridge, cutRanges: [{ id: "gap", startTimeMs: 500, endTimeMs: 1500 }] }]
      )
    ).toMatchObject({ changed: new Set(["ridge"]) });
  });
  it("cleans up transient boundaries on interruption and skips them with reduced motion", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div data-round="ridge"></div><div data-round="lake"></div>';
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel, finished: Promise.resolve() }));
    Object.defineProperty(Element.prototype, "animate", { value: animate, configurable: true });
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const edit = { kind: "merge", id: "ridge", fraction: 0.25 } as const;
    const stop = showEditCue(root, edit, 4000);
    expect(root.querySelector('[data-round="ridge"] .cut-edit-marker')).toBeTruthy();
    expect(root.querySelector('[data-round="lake"] .cut-edit-marker')).toBeNull();
    stop?.();
    expect(cancel).toHaveBeenCalledOnce();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    showEditCue(root, edit, 4000);
    expect(animate).toHaveBeenCalledOnce();
    expect(root.querySelector(".cut-edit-marker")).toBeNull();
  });
});
