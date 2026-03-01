import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CutTimeline } from "./CutTimeline";
import type { ConverterState } from "./useConverterState";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function timeline() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const lake = {
    id: "lake",
    customName: "Lake",
    startTimeMs: 10000,
    endTimeMs: 30000,
    cutRanges: [
      { id: "first", startTimeMs: 17000, endTimeMs: 18000 },
      { id: "second", startTimeMs: 22000, endTimeMs: 24000 },
    ],
  };
  const s = {
    videoRef: { current: null },
    durationMs: 60000,
    currentTimeMs: 20000,
    zoomPxPerSec: 100,
    markInMs: 0,
    markOutMs: 60000,
    selectedSegmentId: "lake",
    selectedSegment: lake,
    selectedCutId: "second",
    funscriptActions: [],
    sortedSegments: [lake],
    seekToMs: vi.fn(),
    setMarkInMs: vi.fn(),
    setMarkOutMs: vi.fn(),
  } as unknown as ConverterState;
  const onRound = vi.fn();
  const { container } = render(
    <CutTimeline
      s={s}
      onRound={onRound}
      onRange={vi.fn()}
      onScrub={vi.fn()}
      film={[]}
      sfw={false}
      previewDetection={false}
    />
  );
  const area = container.querySelector<HTMLElement>(".cut-detail")!;
  area.setPointerCapture = vi.fn();
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 200));
  return { s, area, onRound, lake };
}

describe("timeline pointer editing", () => {
  it("opens the clicked exclusion even when a later cut is selected", () => {
    const { area, onRound, lake } = timeline();
    fireEvent.pointerDown(area.querySelector('[data-gap="first"]')!, {
      button: 0,
      clientX: 250,
      pointerId: 1,
    });
    fireEvent.pointerUp(area, { clientX: 250, pointerId: 1 });
    expect(onRound).toHaveBeenLastCalledWith(lake, "first");
  });
  it("previews a reversed ruler drag without committing until release", () => {
    const { area, s } = timeline();
    expect(area.querySelector("[data-mark]")).toBeNull();
    expect(area.querySelector(".cut-selection")).toBeTruthy();
    fireEvent.pointerDown(area.querySelector(".cut-rule")!, {
      button: 0,
      clientX: 800,
      pointerId: 1,
    });
    fireEvent.pointerMove(area, { clientX: 250, pointerId: 1 });
    expect(s.setMarkInMs).not.toHaveBeenCalled();
    expect(area.querySelectorAll("[data-mark]")).toHaveLength(2);
    fireEvent.pointerUp(area, { clientX: 250, pointerId: 1 });
    expect(s.setMarkInMs).toHaveBeenCalledWith(17500);
    expect(s.setMarkOutMs).toHaveBeenCalledWith(23000);
    expect(s.seekToMs).not.toHaveBeenCalled();
  });
  it("keeps the previous marks if the pointer is cancelled", () => {
    const { area, s } = timeline();
    fireEvent.pointerDown(area.querySelector(".cut-rule")!, {
      button: 0,
      clientX: 800,
      pointerId: 1,
    });
    fireEvent.pointerMove(area, { clientX: 250, pointerId: 1 });
    fireEvent.pointerCancel(area, { pointerId: 1 });
    expect(area.querySelector("[data-mark]")).toBeNull();
    expect(s.setMarkInMs).not.toHaveBeenCalled();
    expect(s.setMarkOutMs).not.toHaveBeenCalled();
  });
});
