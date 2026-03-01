import { z } from "zod";
import { ZPersistedGameState, ZSinglePlayerRunSaveSnapshot } from "./saveSchema";
import type { GameState } from "./types";

export const RECOVERY_WINDOW_MS = 2 * 60 * 60 * 1000;
export const RECOVERY_SAMPLE_INTERVAL_MS = 5_000;
const IDLE_REFRESH_MS = 60_000;
const CONFIG = "game.crashRecovery.config.v1";
const CLIP = "game.crashRecovery.clip.v1";
const RUN = "game.crashRecovery.run.v1";
const POSITION = "game.crashRecovery.position.v1";

const trigger = z.object({ id: z.string(), atProgress: z.number(), roundId: z.string() });
const playbackSchema = z.object({
  clipId: z.string().min(1),
  timeSec: z.number().finite().nonnegative(),
  fired: z.array(z.string()),
  queue: z.array(trigger),
  interruption: trigger.extend({ resumeAtSec: z.number().finite().nonnegative() }).nullable(),
});
const runSchema = ZSinglePlayerRunSaveSnapshot.pick({
  playlistId: true,
  sessionStartedAtMs: true,
  saveMode: true,
  progressionBlockReason: true,
  disabledSkillRanks: true,
}).extend({
  playlistName: z.string(),
  hasRunSave: z.boolean(),
  // Regular saves reset this flag. Crash recovery continues the very same round.
  gameState: ZPersistedGameState.extend({ antiPerkTriggeredThisRound: z.boolean().default(false) }),
});
export type RecoveryPlayback = z.infer<typeof playbackSchema>;
export type RecoveryRun = Omit<z.infer<typeof runSchema>, "gameState">;
export type RoundRecovery = {
  initial: RecoveryPlayback | null;
  record: (playback: RecoveryPlayback) => void;
};

function roundKey(run: RecoveryRun, state: Pick<GameState, "turn" | "activeRound">) {
  return JSON.stringify([
    run.playlistId,
    run.sessionStartedAtMs,
    state.turn,
    state.activeRound?.fieldId,
    state.activeRound?.roundId,
  ]);
}

// A normal tick writes just [snapshot timestamp, video seconds, last seen timestamp].
// Matching the timestamp prevents a torn write from pairing two different clips.
const clockSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().finite().nonnegative(),
  z.number().int().nonnegative(),
]);

export function clearRecovery() {
  try {
    for (const key of [POSITION, CLIP, RUN, CONFIG]) {
      if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    }
  } catch {
    // Storage can be disabled.
  }
}

// One writer per game. Game events update the in-memory state, and only the
// latest state at a playback sample needs to reach storage.
export function createRecoveryWriter() {
  let config: GameState["config"] | undefined;
  let previousState: GameState | undefined;
  let previousRun: RecoveryRun | undefined;
  let stateJson = "";
  let contextJson = "";
  let snapshotAt = 0;
  let lastWrite = 0;
  let lastTime: number | undefined;
  let storageFailed = false;

  function resetRound() {
    previousState = undefined;
    previousRun = undefined;
    stateJson = "";
    contextJson = "";
    lastTime = undefined;
  }

  function endRound() {
    storageFailed = false;
    resetRound();
    try {
      // A recovered round can end before its first new video sample.
      localStorage.removeItem(POSITION);
      localStorage.removeItem(CLIP);
      localStorage.removeItem(RUN);
    } catch {
      clearRecovery();
      config = undefined;
    }
  }

  function record(run: RecoveryRun, state: GameState, playback: RecoveryPlayback) {
    if (storageFailed || !state.activeRound || state.sessionPhase === "completed") return;
    const now = Date.now();
    const { timeSec, ...context } = playback;
    const clip = { key: roundKey(run, state), ...context };
    const nextContext = JSON.stringify(clip);
    const changedClip = nextContext !== contextJson;
    if (!changedClip && now >= lastWrite && now - lastWrite < RECOVERY_SAMPLE_INTERVAL_MS) return;
    try {
      let nextState = stateJson;
      if (state !== previousState || run !== previousRun) {
        const { config: board, ...gameState } = state;
        if (board !== config) {
          const value = JSON.stringify(board);
          if (localStorage.getItem(CONFIG) !== value) localStorage.setItem(CONFIG, value);
          config = board;
        }
        nextState = JSON.stringify({ ...run, gameState });
        previousState = state;
        previousRun = run;
      }
      const changedState = nextState !== stateJson;
      if (changedState) {
        localStorage.setItem(RUN, nextState);
        stateJson = nextState;
      }
      if (changedClip) {
        snapshotAt = Math.max(now, snapshotAt + 1);
        localStorage.setItem(CLIP, JSON.stringify({ snapshotAt, ...clip }));
        contextJson = nextContext;
      } else if (
        !changedState &&
        timeSec === lastTime &&
        now >= lastWrite &&
        now - lastWrite < IDLE_REFRESH_MS
      ) {
        // Keep the two-hour window current during a long pause or stall.
        return;
      }
      localStorage.setItem(POSITION, JSON.stringify([snapshotAt, timeSec, now]));
      lastTime = timeSec;
      lastWrite = now;
    } catch {
      // Avoid repeatedly writing a partial snapshot when storage is full.
      storageFailed = true;
      resetRound();
      config = undefined;
      clearRecovery();
    }
  }

  return { record, endRound };
}

export function readRecovery() {
  try {
    const raw = localStorage.getItem(POSITION);
    if (!raw) {
      // A crash between rounds can leave only the cached board.
      clearRecovery();
      return null;
    }
    const [snapshotAt, timeSec, savedAtMs] = clockSchema.parse(JSON.parse(raw));
    const age = Date.now() - savedAtMs;
    if (age >= 0 && age < RECOVERY_WINDOW_MS) {
      const snapshot = JSON.parse(localStorage.getItem(CLIP) ?? "null");
      if (snapshot?.snapshotAt === snapshotAt) {
        const saved = JSON.parse(localStorage.getItem(RUN) ?? "null");
        const config = JSON.parse(localStorage.getItem(CONFIG) ?? "null");
        const run = runSchema.parse({
          ...saved,
          gameState: { ...saved.gameState, config },
        });
        const position = playbackSchema.parse({ ...snapshot, timeSec });
        const round = run.gameState.activeRound;
        if (
          round &&
          snapshot.key === roundKey(run, run.gameState) &&
          run.gameState.sessionPhase !== "completed" &&
          (round.playlistRoundIds?.length ? round.playlistRoundIds : [round.roundId]).includes(
            position.clipId
          )
        ) {
          return { ...run, savedAtMs, position };
        }
      }
    }
  } catch {
    // A partial or incompatible record must never stop startup.
  }
  clearRecovery();
  return null;
}
