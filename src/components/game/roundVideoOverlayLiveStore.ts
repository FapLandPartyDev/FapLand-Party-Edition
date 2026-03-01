import { formatDurationLabel } from "../../utils/duration";

/**
 * A tiny external store for text that changes far more often than the rest of the
 * round overlay (the playback timer is written from the per-frame tick). Only the
 * `LiveText` leaves subscribed to it re-render, never the whole overlay.
 */
export type LiveTextStore = {
  get: () => string;
  set: (next: string) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createLiveTextStore(initial: string): LiveTextStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function toWholeSecondKey(totalSeconds: number): number {
  // formatDurationLabel only shows whole seconds (and a fixed label for invalid input).
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return -1;
  return Math.floor(totalSeconds);
}

/**
 * Formats "elapsed / duration" like the overlay always did, but only builds a new string
 * when one of the displayed whole seconds changes (the tick calls this every frame).
 */
export function createPlaybackTimeLabelFormatter() {
  let lastElapsedKey: number | null = null;
  let lastDurationKey: number | null = null;
  let lastLabel = "";
  return (elapsedSec: number, durationSec: number): string => {
    const elapsedKey = toWholeSecondKey(elapsedSec);
    const durationKey = toWholeSecondKey(durationSec);
    if (elapsedKey !== lastElapsedKey || durationKey !== lastDurationKey) {
      lastElapsedKey = elapsedKey;
      lastDurationKey = durationKey;
      lastLabel = `${formatDurationLabel(elapsedSec)} / ${formatDurationLabel(durationSec)}`;
    }
    return lastLabel;
  };
}

export function getManualPauseRemainingSec(endsAtMs: number, nowMs: number): number {
  return Math.max(1, Math.ceil((endsAtMs - nowMs) / 1000));
}
