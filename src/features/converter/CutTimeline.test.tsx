import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filmTiles } from "./cutTiming";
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
    selectedIds: new Set(["lake"]),
    toggleRound: vi.fn(),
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
      onToggleRound={s.toggleRound}
      onRange={vi.fn()}
      onScrub={vi.fn()}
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
  it("samples tile centers at the current zoom and reuses them while panning", () => {
    const samples = (start: number, span: number) =>
      filmTiles(start, span, 340, 60000).map((t) => t.at);
    expect(samples(0, 60000)).toEqual([7500, 22500, 37500, 52500]);
    expect(samples(20000, 400)).toEqual([20050, 20150, 20250, 20350, 20450]);
    expect(samples(20020, 400)).toEqual(samples(20000, 400));
  });
  it("keeps playback running on a seek and pauses for a drag", () => {
    const { area, s } = timeline();
    const pause = vi.fn();
    s.videoRef.current = { paused: false, pause } as unknown as HTMLVideoElement;
    fireEvent.pointerDown(area, { button: 0, clientX: 800, pointerId: 1 });
    fireEvent.pointerUp(area, { clientX: 800, pointerId: 1 });
    expect(s.seekToMs).toHaveBeenCalledWith(23000);
    expect(pause).not.toHaveBeenCalled();
    fireEvent.pointerDown(area, { button: 0, clientX: 800, pointerId: 2 });
    fireEvent.pointerMove(area, { clientX: 820, pointerId: 2 });
    expect(pause).toHaveBeenCalled();
  });
  it("toggles a lane without seeking on Ctrl-click", () => {
    const { area, s, onRound } = timeline();
    fireEvent.pointerDown(area.querySelector("[data-round]")!, {
      button: 0,
      clientX: 400,
      pointerId: 1,
      ctrlKey: true,
    });
    expect(s.toggleRound).toHaveBeenCalledWith("lake");
    expect(onRound).not.toHaveBeenCalled();
    expect(s.seekToMs).not.toHaveBeenCalled();
  });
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
