import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useStableOverlayProps } from "./useStableOverlayProps";

type Props = {
  activeRound: { roundId: string } | null;
  onFinish?: (value: number) => number;
  roundControl?: { pauseCharges: number; onUsePause: () => void };
  extraModifiers?: string[];
  installedRounds: string[];
};

function useHarness(props: Props) {
  return useStableOverlayProps(props, {
    valueObjectKeys: ["roundControl"],
    valueArrayKeys: ["extraModifiers"],
  });
}

describe("useStableOverlayProps", () => {
  it("keeps callback identity stable and forwards to the latest callback", () => {
    const first = vi.fn((value: number) => value + 1);
    const second = vi.fn((value: number) => value + 2);
    const activeRound = { roundId: "r1" };
    const { result, rerender } = renderHook((props: Props) => useHarness(props), {
      initialProps: { activeRound, onFinish: first, installedRounds: [] },
    });
    const stableOnFinish = result.current.onFinish;

    rerender({ activeRound, onFinish: second, installedRounds: [] });
    expect(result.current.onFinish).toBe(stableOnFinish);
    expect(result.current.onFinish?.(1)).toBe(3);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(1);
  });

  it("preserves the absence of optional callbacks", () => {
    const { result, rerender } = renderHook((props: Props) => useHarness(props), {
      initialProps: { activeRound: null, onFinish: () => 1, installedRounds: [] } as Props,
    });
    expect(typeof result.current.onFinish).toBe("function");
    rerender({ activeRound: null, installedRounds: [] });
    expect(result.current.onFinish).toBeUndefined();
  });

  it("keeps value objects and arrays stable while their contents are unchanged", () => {
    const onUsePauseA = vi.fn();
    const onUsePauseB = vi.fn();
    const { result, rerender } = renderHook((props: Props) => useHarness(props), {
      initialProps: {
        activeRound: null,
        roundControl: { pauseCharges: 1, onUsePause: onUsePauseA },
        extraModifiers: ["a"],
        installedRounds: [],
      },
    });
    const firstControl = result.current.roundControl;
    const firstModifiers = result.current.extraModifiers;

    rerender({
      activeRound: null,
      roundControl: { pauseCharges: 1, onUsePause: onUsePauseB },
      extraModifiers: ["a"],
      installedRounds: [],
    });
    expect(result.current.roundControl).toBe(firstControl);
    expect(result.current.extraModifiers).toBe(firstModifiers);
    result.current.roundControl?.onUsePause();
    expect(onUsePauseB).toHaveBeenCalledTimes(1);
    expect(onUsePauseA).not.toHaveBeenCalled();

    rerender({
      activeRound: null,
      roundControl: { pauseCharges: 0, onUsePause: onUsePauseB },
      extraModifiers: ["a", "b"],
      installedRounds: [],
    });
    expect(result.current.roundControl).not.toBe(firstControl);
    expect(result.current.roundControl?.pauseCharges).toBe(0);
    expect(result.current.extraModifiers).toEqual(["a", "b"]);
  });

  it("passes other objects through by identity", () => {
    const roundA = { roundId: "r1" };
    const roundB = { roundId: "r1" };
    const { result, rerender } = renderHook((props: Props) => useHarness(props), {
      initialProps: { activeRound: roundA, installedRounds: [] },
    });
    expect(result.current.activeRound).toBe(roundA);
    rerender({ activeRound: roundB, installedRounds: [] });
    expect(result.current.activeRound).toBe(roundB);
  });
});
