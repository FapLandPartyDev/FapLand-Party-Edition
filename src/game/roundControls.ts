import type { GameState, PerkDefinition } from "./types";
import type { PlaylistConfig } from "./playlistSchema";

export type Overflow = PlaylistConfig["pauseOverflow"];

export function grantsSkip(perk: PerkDefinition) {
  return perk.effects.some(
    (effect) =>
      effect.kind === "grantRoundControl" && effect.control === "skip" && effect.amount > 0
  );
}

export function grantControl(
  state: GameState,
  playerId: string,
  control: "pause" | "skip",
  amount: number
): GameState {
  const overflow = state.config.pauseOverflow;
  const player = state.players.find((entry) => entry.id === playerId);
  if (!player) return state;
  if (overflow && control === "skip") return { ...state, controlNotice: { kind: "disabled" } };
  const current = player.roundControl;
  const count = Math.max(0, Math.floor(amount));
  const pauses = (current?.pauseCharges ?? 0) + (control === "pause" ? count : 0);
  const skips = current?.skipCharges ?? 0;
  const extra = overflow ? Math.max(0, pauses - overflow.pauses) : 0;
  const converted = overflow ? Math.min(extra, Math.max(0, overflow.skips - skips)) : 0;
  const roundControl = {
    ...current,
    pauseCharges: pauses - extra,
    skipCharges: skips + converted + (control === "skip" ? count : 0),
  };
  return {
    ...state,
    controlNotice: extra
      ? converted
        ? { kind: "converted", count: converted, lost: extra - converted }
        : { kind: "full" }
      : state.controlNotice,
    players: state.players.map((entry) => (entry === player ? { ...entry, roundControl } : entry)),
  };
}
