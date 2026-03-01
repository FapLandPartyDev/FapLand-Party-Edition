import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  beginSession: vi.fn(async () => null),
  updateActivity: vi.fn<(input: { activePlayMs: number }) => Promise<null>>(async () => null),
  upsertRoundPlay: vi.fn(async () => null),
  finishSession: vi.fn(async () => null),
}));

vi.mock("../services/db", () => ({ db: { gameplayStats: mocks } }));

import { useGameplayTelemetrySession } from "./useGameplayTelemetrySession";

describe("useGameplayTelemetrySession", () => {
  let now = 0;
  let focused = true;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    focused = true;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    Object.values(mocks).forEach((mock) => mock.mockClear());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reports whole milliseconds while the window is inactive", async () => {
    renderHook(() =>
      useGameplayTelemetrySession({
        enabled: true,
        mode: "single_player",
        sourceId: "run-1",
        playlistId: "playlist-1",
        playlistName: "Playlist",
        startedAtMs: 0,
      })
    );

    now = 1234.56;
    focused = false;
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    const reported = mocks.updateActivity.mock.calls.map(([input]) => input.activePlayMs);
    expect(reported.length).toBeGreaterThan(1);
    expect(reported.every(Number.isInteger)).toBe(true);
    expect(reported.at(-1)).toBe(1234);
  });

  it("keeps playing when an activity update fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.updateActivity.mockRejectedValueOnce(new Error("Invalid input"));
    const { result } = renderHook(() =>
      useGameplayTelemetrySession({
        enabled: true,
        mode: "single_player",
        sourceId: "run-2",
        playlistId: null,
        playlistName: "Playlist",
        startedAtMs: 0,
      })
    );

    await expect(result.current.flush()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith("Failed to persist gameplay activity", expect.any(Error));
  });
});
