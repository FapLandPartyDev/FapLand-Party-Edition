import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { BeatSyncDialog } from "./BeatSyncDialog";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/services/trpc", () => ({
  trpc: { db: { scanBeatWindow: { query }, cancelBeatScan: { mutate: vi.fn() } } },
}));
vi.mock("@/game/media/playback", () => ({
  loadFunscriptTimeline: async () => ({
    actions: Array.from({ length: 40 }, (_, i) => ({ at: i * 250, pos: i % 2 ? 100 : 0 })),
  }),
}));

it("compares hits, respects inversion and only stages a correction on request", async () => {
  const apply = vi.fn();
  query.mockResolvedValue({
    start: 0,
    end: 10000,
    hits: Array.from({ length: 19 }, (_, i) => i * 500 + 560),
    variable: true,
  });
  const ctx = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const { container, unmount, rerender } = render(
    <BeatSyncDialog
      videoUri="file:///video.mp4"
      uri="file:///script"
      offset="80"
      inverted
      onClose={vi.fn()}
      onApply={apply}
    />
  );
  const v = container.querySelector("video")!;
  let callback: VideoFrameRequestCallback;
  Object.defineProperties(v, {
    play: { value: vi.fn().mockResolvedValue(undefined) },
    requestVideoFrameCallback: {
      value: (cb: VideoFrameRequestCallback) => {
        callback = cb;
        return 1;
      },
    },
    cancelVideoFrameCallback: { value: vi.fn() },
    duration: { value: 10 },
    videoWidth: { value: 540 },
    videoHeight: { value: 960 },
    pause: { value: vi.fn() },
  });
  fireEvent.loadedMetadata(v);
  fireEvent.keyDown(screen.getByLabelText("Beat detector position"), {
    key: "ArrowRight",
    shiftKey: true,
  });
  fireEvent.click(screen.getByText("Analyze timing"));
  await screen.findByText("Compare beat timing");
  expect(query.mock.calls[0][0].box.x).toBeCloseTo(0.52);
  expect(screen.getByText(/High points/)).toBeTruthy();
  expect(screen.getByText("Move script 60 ms later")).toBeTruthy();
  fireEvent.click(screen.getByText("Play section with corrected beats"));
  expect(v.currentTime).toBeCloseTo(0.31);
  callback!(0, { mediaTime: 0.56 } as VideoFrameCallbackMetadata);
  expect(screen.getByText("Corrected beat").parentElement?.hidden).toBe(false);
  callback!(0, { mediaTime: 0.75 } as VideoFrameCallbackMetadata);
  expect(screen.getByText("Corrected beat").parentElement?.hidden).toBe(true);
  fireEvent.click(screen.getByLabelText("Play or pause preview"));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/Reset Funscript Offset/));
  fireEvent.click(screen.getByText("Use correction in draft"));
  expect(apply).toHaveBeenCalledWith([{ at: 0, shift: 60 }], true);
  const offset = vi.fn();
  rerender(
    <BeatSyncDialog
      videoUri="file:///video.mp4"
      uri="file:///script"
      offset="80"
      inverted
      onClose={vi.fn()}
      onOffset={offset}
    />
  );
  fireEvent.click(screen.getByText("Use offset -60 ms"));
  expect(offset).toHaveBeenCalledWith(-60);
  unmount();
  ctx.mockRestore();
});
