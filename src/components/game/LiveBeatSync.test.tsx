import { fireEvent, render, screen, waitFor, cleanup, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveBeatSync } from "./LiveBeatSync";
import type { BeatWindow } from "../../utils/beatSync";

vi.mock("../../utils/audio", () => ({ playHoverSound: vi.fn(), playSelectSound: vi.fn() }));
const { query, cancel } = vi.hoisted(() => ({ query: vi.fn(), cancel: vi.fn(async () => {}) }));
vi.mock("../../services/trpc", () => ({
  trpc: { db: { scanBeatWindow: { query }, cancelBeatScan: { mutate: cancel } } },
}));
afterEach(() => {
  cleanup();
  document.querySelectorAll("[data-test-slot]").forEach((el) => el.remove());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const actions = Array.from({ length: 200 }, (_, i) => ({
  at: i * 250 + (i % 2 ? 0 : [0, 40, -60, 90, -20, 70, -80][(i / 2) % 7]),
  pos: i % 2 ? 100 : 0,
}));
const hits = actions.filter((a) => a.pos === 0 && a.at > 0 && a.at < 12000).map((a) => a.at + 60);
function setup(roundOffsetMs = 0, videoUri = "file:///test.mp4") {
  const video = document.createElement("video");
  Object.defineProperties(video, {
    duration: { value: 50 },
    videoWidth: { value: 540 },
    videoHeight: { value: 960 },
    clientWidth: { value: 1280 },
    clientHeight: { value: 720 },
  });
  const apply = vi.fn();
  const toolbarSlot = document.createElement("span");
  toolbarSlot.dataset.testSlot = "";
  document.body.appendChild(toolbarSlot);
  const result = render(
    <LiveBeatSync
      toolbarSlot={toolbarSlot}
      roundOffsetMs={roundOffsetMs}
      video={{ current: video }}
      videoUri={videoUri}
      actions={actions}
      visible
      onCorrection={apply}
    />
  );
  fireEvent.click(screen.getByText("Sync to beat indicator"));
  fireEvent.click(screen.getByText("Start live sync"));
  return { video, apply, toolbarSlot, ...result };
}
it("does not render a floating trigger while the toolbar slot is missing", () => {
  render(
    <LiveBeatSync
      toolbarSlot={null}
      video={{ current: null }}
      videoUri="file:///test.mp4"
      actions={actions}
      visible
      onCorrection={vi.fn()}
    />
  );
  expect(screen.queryByText("Sync to beat indicator")).toBeNull();
});

it("cancels the old window on seek and ignores stale and weak matches", async () => {
  let resolve!: (sample: BeatWindow) => void;
  query
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    )
    .mockResolvedValueOnce({ start: 14000, end: 26000, hits: [] });
  const { video, apply } = setup();
  video.currentTime = 20;
  fireEvent.seeking(video);
  fireEvent.seeked(video);
  expect(cancel).toHaveBeenCalledWith(query.mock.calls[0][0].scanId);
  await screen.findByText(/No flashes detected/);
  await act(async () => resolve({ start: 0, end: 12000, hits }));
  expect(apply).not.toHaveBeenCalled();
});
it("applies normalized portrait adjustments and stops polling after undo", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  query.mockResolvedValue({ start: 0, end: 12000, hits });
  const { video, apply } = setup();
  await screen.findByText("60 ms later");
  fireEvent.click(screen.getByText("Adjust detector"));
  const area = screen.getByLabelText("Beat detector position");
  expect(area.style.width).toBe("405px");
  expect(area.style.height).toBe("720px");
  fireEvent.keyDown(area, { key: "ArrowDown", shiftKey: true });
  fireEvent.click(screen.getByText("Use detector"));
  await waitFor(() => expect(query.mock.calls[1][0].box.y).toBeCloseTo(0.52));
  fireEvent.click(screen.getByText("Stop and undo live sync"));
  video.currentTime = 20;
  fireEvent.timeUpdate(video);
  expect(apply).toHaveBeenLastCalledWith(0);
  expect(query).toHaveBeenCalledTimes(2);
});

it("shrinks to a waiting indicator when the player controls fade", async () => {
  query.mockResolvedValueOnce({ start: 0, end: 12000, hits: [] });
  const { video, apply, rerender, toolbarSlot } = setup();
  await screen.findByText(/No flashes detected/);
  rerender(
    <LiveBeatSync
      toolbarSlot={toolbarSlot}
      video={{ current: video }}
      videoUri="file:///test.mp4"
      actions={actions}
      visible={false}
      onCorrection={apply}
    />
  );
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.getByText("Live sync · Waiting for beats")).toBeTruthy();
});
it("limits correction steps and cancels a pending ramp on undo", async () => {
  query.mockResolvedValueOnce({ start: 0, end: 12000, hits: hits.map((at) => at + 40) });
  const { apply } = setup();
  await screen.findByText("100 ms later");
  await waitFor(() => expect(apply).toHaveBeenCalledWith(-40));
  await waitFor(() => expect(apply).toHaveBeenCalledWith(-80));
  fireEvent.click(screen.getByText("Stop and undo live sync"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 240));
  });
  expect(apply).toHaveBeenLastCalledWith(0);
  expect(apply).not.toHaveBeenCalledWith(-100);
});

it("keeps keyboard navigation in the controls through placement and undo", async () => {
  query.mockResolvedValueOnce({ start: 0, end: 12000, hits });
  setup();
  await screen.findByText("60 ms later");
  const trigger = screen.getByTitle("Live sync · 60 ms later");
  expect(trigger.textContent).toBe("Sync to beat indicator");
  expect(trigger.getAttribute("aria-controls")).toBe(screen.getByRole("region").id);
  expect(document.activeElement).toBe(screen.getByText("Hide"));
  expect(screen.getByRole("combobox").closest("[data-live-sync-control]")).toBeTruthy();
  fireEvent.click(screen.getByText("Hide"));
  expect(screen.getByText("Live sync · 60 ms later")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByTitle("Live sync · 60 ms later"));
  fireEvent.click(document.activeElement!);
  expect(document.activeElement).toBe(screen.getByText("Hide"));
  fireEvent.click(screen.getByText("Adjust detector"));
  expect(document.activeElement).toBe(screen.getByLabelText("Beat detector position"));
  fireEvent.click(screen.getByText("Move down"));
  expect(screen.getByRole("region").className).toContain("bottom-28");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(document.activeElement).toBe(screen.getByText("Hide"));
  fireEvent.click(screen.getByText("Stop and undo live sync"));
  expect(document.activeElement).toBe(screen.getByText("Sync to beat indicator"));
});

it("waits through ambiguous beats, then applies the 700 ms match without another click", async () => {
  const script = Array.from({ length: 160 }, (_, i) => ({
    at: i * 250 + (i < 50 || i % 2 ? 0 : [0, 100, -80, 60, -120][(i / 2) % 5]),
    pos: i % 2 ? 100 : 0,
  }));
  const flashes = script.filter((a) => a.pos === 0).map((a) => a.at + 700);
  query.mockImplementation(async ({ start, duration }) => ({
    start,
    end: start + duration,
    hits: flashes.filter((t) => t >= start && t < start + duration),
  }));
  const video = document.createElement("video");
  Object.defineProperty(video, "duration", { value: 40 });
  const apply = vi.fn();
  const toolbarSlot = document.createElement("span");
  toolbarSlot.dataset.testSlot = "";
  document.body.appendChild(toolbarSlot);
  render(
    <LiveBeatSync
      toolbarSlot={toolbarSlot}
      video={{ current: video }}
      videoUri="file:///test.mp4"
      actions={script}
      visible
      onCorrection={apply}
    />
  );
  fireEvent.click(screen.getByText("Sync to beat indicator"));
  fireEvent.click(screen.getByText("Start live sync"));
  await screen.findByText(/Collecting more beats automatically/);
  expect(apply).not.toHaveBeenCalled();
  video.currentTime = 14;
  fireEvent.timeUpdate(video);
  await screen.findByText("700 ms later");
  await waitFor(() => expect(apply).toHaveBeenCalledWith(-40));
  expect(query).toHaveBeenCalledTimes(2);
});

it("does not apply an already saved 700 ms correction twice", async () => {
  const scriptHits = actions
    .filter((a) => a.pos === 0)
    .map((a) => a.at - 700)
    .filter((at) => at > 0 && at < 12000);
  query.mockResolvedValueOnce({ start: 0, end: 12000, hits: scriptHits });
  const { apply } = setup(700);
  await screen.findByText("700 ms earlier");
  expect(apply.mock.calls.every(([ms]) => ms === 0)).toBe(true);
});

it("keeps the previous correction through a seek until new evidence replaces it", async () => {
  query
    .mockResolvedValueOnce({ start: 0, end: 12000, hits })
    .mockResolvedValueOnce({ start: 14000, end: 26000, hits: [] });
  const { video, apply } = setup();
  await waitFor(() => expect(apply).toHaveBeenLastCalledWith(-60));
  video.currentTime = 20;
  fireEvent.seeking(video);
  fireEvent.seeked(video);
  await screen.findByText(/Keeping the last correction/);
  expect(apply).not.toHaveBeenCalledWith(0);
  expect(apply).toHaveBeenLastCalledWith(-60);
});

it("narrows the live search without decoding again and cancels draft changes", async () => {
  query.mockResolvedValueOnce({
    start: 0,
    end: 12000,
    hits: hits.map((at) => at + 240).filter((at) => at < 12000),
  });
  const { apply } = setup();
  await screen.findByText("300 ms later");
  const slider = () => screen.getByRole("slider", { name: "Search range" });
  expect(slider().getAttribute("aria-valuetext")).toBe("±1000 ms");
  expect(slider().getAttribute("max")).toBe("2000");
  fireEvent.change(slider(), { target: { value: "200" } });
  await screen.findByText(/No clear match yet/);
  expect(apply).toHaveBeenLastCalledWith(0);
  fireEvent.change(slider(), { target: { value: "500" } });
  await screen.findByText("300 ms later");
  expect(query).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Adjust detector"));
  fireEvent.change(slider(), { target: { value: "100" } });
  fireEvent.click(screen.getByText("Cancel"));
  expect(slider().getAttribute("aria-valuetext")).toBe("±500 ms");
});

it("tracks the playing stream without a file scan and releases the detector on stop", async () => {
  let frame!: VideoFrameRequestCallback;
  const pixels = new Uint8ClampedArray(64);
  const cancelFrame = vi.fn();
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: pixels }),
  } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
  try {
    const { video, apply } = setup(0, "app://external/stash?sourceId=test");
    expect(screen.getByText(/Keep playing while live sync/)).toBeTruthy();
    Object.defineProperties(video, {
      readyState: { value: 4 },
      requestVideoFrameCallback: {
        value: (callback: VideoFrameRequestCallback) => {
          frame = callback;
          return 42;
        },
      },
      cancelVideoFrameCallback: { value: cancelFrame },
    });
    fireEvent.click(screen.getByText("Scan again"));
    act(() => {
      for (let ms = 0; ms < 8000; ms += 20) {
        pixels.fill(hits.some((at) => ms >= at - 40 && ms < at + 40) ? 255 : 0);
        frame(0, { mediaTime: ms / 1000 } as VideoFrameCallbackMetadata);
      }
    });
    await waitFor(() => expect(apply).toHaveBeenLastCalledWith(-60));
    expect(query).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Stop and undo live sync"));
    expect(cancelFrame).toHaveBeenCalledWith(42);
    expect(apply).toHaveBeenLastCalledWith(0);
  } finally {
    context.mockRestore();
  }
});
