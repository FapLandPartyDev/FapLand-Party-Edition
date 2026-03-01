import type { GameState } from "./types";
import type { AnimPhase } from "./useGameAnimation";

/**
 * Game-state fields that only the automation engine reads. They change every frame (the
 * automation clock advances on each tick) but nothing renders them, so updating them alone
 * must not re-render React. The latest value always lives in the animation hook's state ref.
 */
const AUTOMATION_INTERNAL_KEYS: ReadonlySet<string> = new Set([
  "automationState",
  "recentAutomationEvents",
]);

/**
 * True when `next` differs from `previous` in anything other than automation internals.
 * Game transitions are immutable, so an unchanged field keeps its identity.
 */
export function hasPublicGameStateChange(previous: GameState, next: GameState): boolean {
  if (previous === next) return false;
  const previousRecord = previous as unknown as Record<string, unknown>;
  const nextRecord = next as unknown as Record<string, unknown>;
  for (const key in nextRecord) {
    if (AUTOMATION_INTERNAL_KEYS.has(key)) continue;
    if (previousRecord[key] !== nextRecord[key]) return true;
  }
  for (const key in previousRecord) {
    if (AUTOMATION_INTERNAL_KEYS.has(key)) continue;
    if (!(key in nextRecord)) return true;
  }
  return false;
}

/**
 * The part of an animation phase React renders from: the phase kind (and the countdown
 * length). Per-frame progress (`elapsed`, `remaining`, `stepIndex`, ...) is read live by the
 * Pixi loop and by subscribers of the phase store instead.
 */
export function animPhaseRenderKey(phase: AnimPhase): string {
  return phase.kind === "roundCountdown" ? `${phase.kind}:${phase.duration}` : phase.kind;
}

/** The path-choice countdown as shown ("Auto-pick in 4.2s"): one decimal of a second. */
export function pathChoiceDisplayKey(remainingMs: number | null): string | null {
  return remainingMs === null ? null : (remainingMs / 1000).toFixed(1);
}
