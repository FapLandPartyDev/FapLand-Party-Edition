import { describe, expect, it, vi } from "vitest";
import {
  createLiveTextStore,
  createPlaybackTimeLabelFormatter,
  getManualPauseRemainingSec,
} from "./roundVideoOverlayLiveStore";
import { formatDurationLabel } from "../../utils/duration";

describe("createLiveTextStore", () => {
  it("notifies subscribers only when the text changes", () => {
    const store = createLiveTextStore("0:00 / 0:00");
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.set("0:00 / 0:00");
    expect(listener).not.toHaveBeenCalled();

    store.set("0:01 / 1:00");
    expect(store.get()).toBe("0:01 / 1:00");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    store.set("0:02 / 1:00");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("createPlaybackTimeLabelFormatter", () => {
  it("matches the previous per-frame formatting", () => {
    const format = createPlaybackTimeLabelFormatter();
    for (const [elapsed, duration] of [
      [0, 0],
      [0.4, 59.9],
      [1.01, 60],
      [61.5, 3725.2],
      [Number.NaN, 30],
      [-1, Number.POSITIVE_INFINITY],
    ] as const) {
      expect(format(elapsed, duration)).toBe(
        `${formatDurationLabel(elapsed)} / ${formatDurationLabel(duration)}`
      );
    }
  });

  it("reuses the same string while the displayed seconds do not change", () => {
    const format = createPlaybackTimeLabelFormatter();
    const first = format(5.1, 90);
    expect(format(5.9, 90.4)).toBe(first);
    expect(format(6.0, 90.4)).toBe("0:06 / 1:30");
  });
});

describe("getManualPauseRemainingSec", () => {
  it("rounds up and never shows less than one second", () => {
    expect(getManualPauseRemainingSec(15_000, 0)).toBe(15);
    expect(getManualPauseRemainingSec(15_000, 100)).toBe(15);
    expect(getManualPauseRemainingSec(15_000, 14_999)).toBe(1);
    expect(getManualPauseRemainingSec(15_000, 20_000)).toBe(1);
  });
});
