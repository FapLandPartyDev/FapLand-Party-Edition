import { useSyncExternalStore } from "react";
import type { AnimPhase } from "../../game/useGameAnimation";
import { RoundStartTransition, type RoundStartTransitionProps } from "./RoundStartTransition";

/**
 * Round start countdown fed straight from the animation phase store. The countdown advances
 * every frame: only this component re-renders for it, not the whole game board.
 */
export function LiveRoundStartTransition({
  getAnimPhase,
  subscribeAnimPhase,
  ...props
}: Omit<RoundStartTransitionProps, "remaining" | "duration"> & {
  getAnimPhase: () => AnimPhase;
  subscribeAnimPhase: (listener: () => void) => () => void;
}) {
  const phase = useSyncExternalStore(subscribeAnimPhase, getAnimPhase);
  if (phase.kind !== "roundCountdown") return null;
  return <RoundStartTransition {...props} remaining={phase.remaining} duration={phase.duration} />;
}
