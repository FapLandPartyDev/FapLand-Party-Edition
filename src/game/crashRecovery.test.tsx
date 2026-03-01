import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CrashRecoveryPrompt } from "../components/game/CrashRecoveryPrompt";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitialGameState } from "./engine";
import { createDefaultPlaylistConfig, toGameConfigFromPlaylist } from "./playlistRuntime";
import {
  clearRecovery,
  readRecovery,
  createRecoveryWriter,
  RECOVERY_WINDOW_MS,
  type RecoveryPlayback,
  type RecoveryRun,
} from "./crashRecovery";

const navigate = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../utils/audio", () => ({ playHoverSound: vi.fn() }));

const run: RecoveryRun = {
  playlistId: "dawn",
  playlistName: "Dawn",
  sessionStartedAtMs: 1000,
  saveMode: "none",
  hasRunSave: false,
  disabledSkillRanks: 0,
};
const playback: RecoveryPlayback = {
  clipId: "two",
  timeSec: 42.375,
  fired: ["first"],
  queue: [],
  interruption: null,
};
function interrupt(writer = createRecoveryWriter()) {
  const state = createInitialGameState(
    toGameConfigFromPlaylist(createDefaultPlaylistConfig([]), [])
  );
  state.activeRound = {
    fieldId: "f1",
    nodeId: "n1",
    roundId: "one",
    playlistRoundIds: ["one", "two"],
    roundName: "Horizon",
    phaseKind: "normal",
    selectionKind: "fixed",
    campaignIndex: null,
    poolId: null,
  };
  state.antiPerkTriggeredThisRound = true;
  writer.record(run, state, playback);
  return state;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  navigate.mockClear();
  clearRecovery();
  vi.useRealTimers();
});
describe("crash recovery", () => {
  it("offers the interrupted playlist and routes to its recorded snapshot", async () => {
    interrupt();
    const savedAtMs = readRecovery()?.savedAtMs;
    await act(async () => {
      render(<CrashRecoveryPrompt hideNames={false} />);
    });
    expect(screen.getByText("Dawn · Horizon")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Recover round" }));
    });
    expect(navigate).toHaveBeenCalledWith({
      to: "/game",
      search: { playlistId: "dawn", recoverAt: savedAtMs },
    });
  });
  it("discards the recovery without launching it", async () => {
    interrupt();
    await act(async () => {
      render(<CrashRecoveryPrompt hideNames />);
    });
    expect(screen.queryByText("Dawn · Horizon")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard recovery" }));
    expect(readRecovery()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
  it("removes the prompt when time runs out on the menu", async () => {
    vi.useFakeTimers();
    interrupt();
    await act(async () => {
      render(<CrashRecoveryPrompt hideNames />);
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(RECOVERY_WINDOW_MS);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readRecovery()).toBeNull();
  });
  it("keeps the active run without a manual save and expires exactly at two hours", () => {
    vi.useFakeTimers();
    const now = Date.now();
    interrupt();
    vi.setSystemTime(now + RECOVERY_WINDOW_MS - 1);
    expect(readRecovery()).toMatchObject({
      playlistId: "dawn",
      hasRunSave: false,
      gameState: { antiPerkTriggeredThisRound: true },
      position: { clipId: "two", timeSec: 42.375 },
    });
    vi.setSystemTime(now + RECOVERY_WINDOW_MS);
    expect(readRecovery()).toBeNull();
    vi.setSystemTime(now);
    expect(readRecovery()).toBeNull();
  });
  it("clears on round exit and rejects a different turn", () => {
    const writer = createRecoveryWriter();
    const state = interrupt(writer);
    const oldClock = localStorage.getItem("game.crashRecovery.position.v1")!;
    writer.record(run, { ...state, turn: state.turn + 1 }, playback);
    localStorage.setItem("game.crashRecovery.position.v1", oldClock);
    expect(readRecovery()).toBeNull();
    interrupt(writer);
    writer.endRound();
    expect(readRecovery()).toBeNull();
  });
  it("writes only one small clock value per five seconds of playback", () => {
    vi.useFakeTimers();
    const writer = createRecoveryWriter();
    const state = interrupt(writer);
    const writes = vi.spyOn(Storage.prototype, "setItem");
    for (let second = 1; second <= 60; second++) {
      vi.advanceTimersByTime(1000);
      writer.record(run, { ...state }, { ...playback, timeSec: second });
    }
    expect(writes).toHaveBeenCalledTimes(12);
    for (const [key, value] of writes.mock.calls) {
      expect(key).toBe("game.crashRecovery.position.v1");
      expect(value.length).toBeLessThan(64);
    }
    expect(readRecovery()?.position.timeSec).toBe(60);
  });
  it("refreshes an unchanged pause once a minute and keeps the original position", () => {
    vi.useFakeTimers();
    const writer = createRecoveryWriter();
    const state = interrupt(writer);
    const writes = vi.spyOn(Storage.prototype, "setItem");
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(5000);
      writer.record(run, state, playback);
    }
    expect(writes).toHaveBeenCalledTimes(1);
    expect(readRecovery()).toMatchObject({ savedAtMs: Date.now(), position: playback });
  });
  it("coalesces game events and reuses the board across clips and rounds", () => {
    vi.useFakeTimers();
    const writer = createRecoveryWriter();
    const state = interrupt(writer);
    const writes = vi.spyOn(Storage.prototype, "setItem");
    for (let highscore = 1; highscore <= 5; highscore++) {
      vi.advanceTimersByTime(1000);
      writer.record(run, { ...state, highscore }, playback);
    }
    expect(readRecovery()?.gameState.highscore).toBe(5);
    writer.record(run, { ...state, highscore: 5 }, { ...playback, clipId: "one", timeSec: 0 });
    expect(readRecovery()?.position.clipId).toBe("one");
    expect(writes.mock.calls.map(([key]) => key)).toEqual([
      "game.crashRecovery.run.v1",
      "game.crashRecovery.position.v1",
      "game.crashRecovery.clip.v1",
      "game.crashRecovery.position.v1",
    ]);
    writer.endRound();
    writer.record(run, { ...state, turn: state.turn + 1 }, playback);
    expect(readRecovery()?.gameState.turn).toBe(state.turn + 1);
    expect(writes.mock.calls.some(([key]) => key === "game.crashRecovery.config.v1")).toBe(false);
  });
  it("ignores incomplete writes and future timestamps", () => {
    vi.useFakeTimers();
    interrupt();
    vi.setSystemTime(Date.now() - 1000);
    expect(readRecovery()).toBeNull();
    localStorage.setItem("game.crashRecovery.position.v1", "{");
    expect(readRecovery()).toBeNull();
  });
  it("stops retrying failed writes until the next round", () => {
    vi.useFakeTimers();
    const writer = createRecoveryWriter();
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    const state = interrupt(writer);
    for (let i = 1; i <= 12; i++) {
      vi.advanceTimersByTime(5000);
      writer.record(run, state, { ...playback, timeSec: i });
    }
    expect(writes).toHaveBeenCalledTimes(1);
    expect(readRecovery()).toBeNull();
    writer.endRound();
    writer.record(run, { ...state, turn: state.turn + 1 }, playback);
    expect(readRecovery()?.position).toEqual(playback);
  });
});
