import { afterEach, expect, it, vi } from "vitest";
import { observeStreamBeats } from "./streamBeatSync";
import { scanLiveSection } from "./liveBeatSync";
import type { BeatWindow } from "./beatSync";

afterEach(() => vi.restoreAllMocks());

function setup() {
  const video = document.createElement("video");
  let next: VideoFrameRequestCallback;
  const cancel = vi.fn();
  Object.defineProperties(video, {
    duration: { value: Infinity },
    readyState: { value: 4 },
    videoWidth: { value: 540 },
    videoHeight: { value: 960 },
    requestVideoFrameCallback: {
      value: (callback: VideoFrameRequestCallback) => {
        next = callback;
        return 42;
      },
    },
    cancelVideoFrameCallback: { value: cancel },
  });
  const pixels = new Uint8ClampedArray(64);
  const drawImage = vi.fn();
  const getImageData = vi.fn(() => ({ data: pixels }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    getImageData,
  } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  const windows: BeatWindow[] = [];
  const error = vi.fn();
  const stop = observeStreamBeats(
    video,
    { x: 0.5, y: 0.5, size: 0.1 },
    (w) => windows.push(w),
    error
  );
  const frame = (ms: number, flash = false) => {
    pixels.fill(flash ? 255 : 0);
    next(0, { mediaTime: ms / 1000 } as VideoFrameCallbackMetadata);
  };
  return { video, drawImage, getImageData, cancel, stop, windows, error, frame };
}

it("matches VFR flashes on an open-ended stream using presentation timestamps", () => {
  const { video, drawImage, frame, windows, stop, cancel } = setup();
  const actions = Array.from({ length: 100 }, (_, i) => ({
    at: i * 250 + (i % 2 ? 0 : [0, 40, -60, 90, -20, 70, -80][(i / 2) % 7]),
    pos: i % 2 ? 100 : 0,
  }));
  const flashes = actions.filter((a) => a.pos === 0 && a.at > 0).map((a) => a.at + 700);
  for (let t = 0; t < 18000; t += t % 60 === 0 ? 20 : 40) {
    frame(
      t,
      flashes.some((at) => t >= at - 40 && t < at + 40)
    );
  }
  expect(drawImage).toHaveBeenCalledWith(video, 243, 453, 54, 54, 0, 0, 4, 4);
  const latest = windows.at(-1)!;
  expect(latest.end - latest.start).toBe(12000);
  // The display grid alternates 20 and 40 ms frames. Allow one 20 ms sample.
  const match = scanLiveSection(null, latest, actions, "auto", 1000).match;
  expect(Math.abs(match!.shift - 700)).toBeLessThanOrEqual(20);
  stop();
  expect(cancel).toHaveBeenCalledWith(42);
  drawImage.mockClear();
  frame(18500);
  expect(drawImage).not.toHaveBeenCalled();
});

it("ignores repeated frames and clears pre-seek flashes", () => {
  const { video, drawImage, frame, windows, stop } = setup();
  for (let i = 0; i < 100; i++) frame(100);
  expect(drawImage).toHaveBeenCalledTimes(1);
  for (let t = 120; t < 4000; t += 20) frame(t, t % 500 < 80);
  video.dispatchEvent(new Event("seeking"));
  for (let t = 4100; t < 9200; t += 20) frame(t);
  expect(windows).toEqual([{ start: 4100, end: 9100, hits: [] }]);
  stop();
});

it("reports a blocked pixel read without retrying on every frame", () => {
  const { getImageData, frame, error, stop } = setup();
  getImageData.mockImplementationOnce(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  frame(100);
  expect(error).toHaveBeenCalledTimes(1);
  stop();
});
