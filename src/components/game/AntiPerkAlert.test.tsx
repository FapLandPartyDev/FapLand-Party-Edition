import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { playAntiPerkHitSound } from "../../utils/audio";
import { AntiPerkAlert, AntiPerkHistory } from "./AntiPerkAlert";

vi.mock("../../utils/audio", () => ({ playAntiPerkHitSound: vi.fn() }));

const hit = {
  source: "computer",
  playerId: "nova",
  turn: 1,
  sequence: 1,
  perkId: "cement-boots",
  change: { stat: "diceMax", before: 6, after: 4 },
} as const;
const hits = [hit, { ...hit, sequence: 2, turn: 2, source: { name: "Sky" } }];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("shows each hit for seven seconds and sounds once across playback changes", () => {
  vi.useFakeTimers();
  const { rerender } = render(<AntiPerkAlert hits={hits} paused={true} playback={false} />);
  expect(playAntiPerkHitSound).not.toHaveBeenCalled();
  rerender(<AntiPerkAlert hits={hits} paused={false} playback={false} />);
  expect(screen.getByRole("alert").textContent).toContain("Computer");
  expect(screen.getByRole("alert").textContent).toContain("6 → 4");
  act(() => {
    vi.advanceTimersByTime(6000);
  });
  rerender(<AntiPerkAlert hits={hits} paused={false} playback={true} />);
  expect(playAntiPerkHitSound).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByRole("alert").textContent).toContain("Sky");
  expect(playAntiPerkHitSound).toHaveBeenCalledTimes(2);
  act(() => {
    vi.advanceTimersByTime(7000);
  });
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows the most recent source first in Options without replaying the sound", () => {
  const { container } = render(<AntiPerkHistory hits={hits} />);
  expect(container.querySelector("li")?.textContent).toContain("Sky");
  expect(playAntiPerkHitSound).not.toHaveBeenCalled();
});
