import { useCallback, useRef, useState } from "react";
import { runAutomationPass } from "./automation/execute";
import { advanceAutomationClock, appendAutomationEvent } from "./automation/state";
import {
  applyInventoryItemToSelf,
  adjustPlayerMoney,
  acceptCumPoint,
  applyPerkByIdToPlayer,
  completeRound,
  declineCumPoint,
  eligibleCumRounds,
  consumeInventoryItem,
  consumeAntiPerkById,
  reportPlayerCum,
  resolvePathChoiceTimeout,
  rollTurn,
  selectPathEdge,
  skipPerkSelection,
  selectPerk,
  shouldAutoStartQueuedRound,
  triggerQueuedRound,
  useRoundControl as applyRoundControl,
} from "./engine";
import {
  playDiceResultSound,
  playDiceRollStartSound,
  playGatePassSound,
  playPerkActionSound,
  playRoundStartSound,
  playTokenLandingSound,
  playTokenStepSound,
} from "../utils/audio";
import type { AntiPerkHit, CompletedRoundSummary, GameConfig, GameState } from "./types";
import type { InstalledRound } from "../services/db";
import { resolveEffectiveRestPauseMs as getEffectiveRestPauseMs } from "./restPause";
import {
  animPhaseRenderKey,
  hasPublicGameStateChange,
  pathChoiceDisplayKey,
} from "./animationPublish";

export type AnimPhase =
  | { kind: "idle" }
  | { kind: "rollingDice"; elapsed: number; displayValue: number; finalValue: number }
  | {
      kind: "diceResultReveal";
      elapsed: number;
      value: number;
      playerIndex: number;
      path: number[];
      gateStepIndices: number[];
    }
  | {
      kind: "movingToken";
      playerIndex: number;
      path: number[];
      gateStepIndices: number[];
      stepIndex: number;
      stepElapsed: number;
    }
  | { kind: "landingEffect"; elapsed: number }
  | { kind: "finalRoundChoice"; rounds: InstalledRound[]; remaining: number }
  | { kind: "roundCountdown"; elapsed: number; remaining: number; duration: number }
  | { kind: "perkReveal"; elapsed: number };

export type AntiPerkNotice = AntiPerkHit & { sequence: number };

export interface UseGameAnimationReturn {
  recentAntiPerkHits: AntiPerkNotice[];
  /**
   * Last published game state. Changes only on game events: automation-clock ticks that
   * change nothing rendered are not published (read `stateRef` for the live state).
   */
  state: GameState;
  /** Live game state, updated on every tick (including automation internals). */
  stateRef: { readonly current: GameState };
  /**
   * Animation phase as of its last kind change. Per-frame fields (`elapsed`, `remaining`,
   * ...) are not kept current here: use `getAnimPhase()` / `subscribeAnimPhase()`.
   */
  animPhase: AnimPhase;
  getAnimPhase: () => AnimPhase;
  subscribeAnimPhase: (listener: () => void) => () => void;
  /**
   * Whether an auto-roll countdown is running (a number) or not (null). Published only when
   * that changes; the live remaining seconds are in `nextAutoRollInSecRef`.
   */
  nextAutoRollInSec: number | null;
  nextAutoRollInSecRef: { readonly current: number | null };
  /** Path-choice countdown, published at the 0.1 s resolution it is displayed with. */
  pathChoiceRemainingMs: number | null;
  handleRoll: () => void;
  handleStartQueuedRound: () => void;
  handleFinalRoundChoice: (index: number) => void;
  handleCompleteRound: (summary?: CompletedRoundSummary) => void;
  handleReportCum: () => void;
  handleSelectPathEdge: (edgeId: string) => void;
  handleResolvePathChoiceTimeout: () => void;
  handleSelectPerk: (perkId: string, options?: { applyDirectly?: boolean }) => void;
  handleSkipPerk: () => void;
  handleApplyInventoryItemToSelf: (input: { playerId: string; itemId: string }) => void;
  handleConsumeInventoryItem: (input: {
    playerId: string;
    itemId: string;
    reason?: string;
  }) => void;
  handleApplyExternalPerk: (input: {
    targetPlayerId: string;
    perkId: string;
    sourceLabel?: string;
  }) => void;
  handleAdjustPlayerMoney: (input: { playerId: string; delta: number; reason?: string }) => void;
  handleUseRoundControl: (input: { playerId: string; control: "pause" | "skip" }) => void;
  handleConsumeAntiPerkById: (input: { playerId: string; perkId: string; reason?: string }) => void;
  handleAcceptCumPoint: () => void;
  handleDeclineCumPoint: () => void;
  tickAnim: (dt: number) => AnimPhase;
}

const DICE_ROLL_DURATION = 1.05;
const STEP_DURATION = 0.38;
export const LANDING_DURATION = 0.9;
export const PERK_REVEAL_DURATION = 0.65;
export const NORMAL_ROUND_COUNTDOWN_DURATION = 3.0;
export const FINAL_CHOICE_SECONDS = 10;
export const CUM_ROUND_COUNTDOWN_DURATION = 4.0;
export const DICE_RESULT_REVEAL_DURATION = 0.95;

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function resolveEffectiveRestPauseMs(state: GameState): number {
  return getEffectiveRestPauseMs(state);
}

export function isTechnicalQueuedRound(
  config: GameConfig,
  queuedRound: GameState["queuedRound"]
): boolean {
  if (!queuedRound || queuedRound.phaseKind !== "normal") return false;
  const nodeIndex = config.runtimeGraph.nodeIndexById[queuedRound.nodeId];
  const field = typeof nodeIndex === "number" ? config.board[nodeIndex] : undefined;
  if (!field) return false;
  return Boolean(
    (field.kind === "round" || field.kind === "randomRound") &&
    field.hiddenFromMap &&
    field.autoAdvanceAfterCompletion
  );
}

export function resolveRoundCountdownDuration(
  config: GameConfig,
  queuedRound: GameState["queuedRound"]
): number {
  if (isTechnicalQueuedRound(config, queuedRound)) return 0;
  if (typeof queuedRound?.roundCountdownDurationSec === "number") {
    return queuedRound.roundCountdownDurationSec;
  }
  return queuedRound?.phaseKind === "cum" || queuedRound?.phaseKind === "cumPoint"
    ? CUM_ROUND_COUNTDOWN_DURATION
    : NORMAL_ROUND_COUNTDOWN_DURATION;
}

function createRoundCountdownPhase(
  config: GameConfig,
  queuedRound: GameState["queuedRound"]
): AnimPhase {
  const duration = resolveRoundCountdownDuration(config, queuedRound);
  return {
    kind: "roundCountdown",
    elapsed: 0,
    remaining: duration,
    duration,
  };
}

export function useGameAnimation(
  initialState: GameState,
  installedRounds: InstalledRound[]
): UseGameAnimationReturn {
  const [recentAntiPerkHits, setRecentAntiPerkHits] = useState<AntiPerkNotice[]>([]);
  const [state, setState] = useState<GameState>(initialState);
  const stateRef = useRef(state);
  // The state last handed to React; per-frame automation-only updates are not published.
  const publishedStateRef = useRef(state);

  const [animPhase, setAnimPhase] = useState<AnimPhase>({ kind: "idle" });
  const animPhaseRef = useRef<AnimPhase>(animPhase);
  const publishedAnimPhaseKeyRef = useRef(animPhaseRenderKey(animPhase));
  const animPhaseListenersRef = useRef(new Set<() => void>());
  const [nextAutoRollInSec, setNextAutoRollInSecState] = useState<number | null>(null);
  const nextAutoRollInSecRef = useRef<number | null>(null);
  const [pathChoiceRemainingMs, setPathChoiceRemainingMsState] = useState<number | null>(null);
  const publishedPathChoiceKeyRef = useRef<string | null>(null);
  const turnTimerElapsedRef = useRef(0);
  const pathChoiceElapsedRef = useRef(0);
  const pendingChoiceRef = useRef<string | null>(null);
  const stayElapsedMsRef = useRef(0);
  const stayFireCountByRuleKeyRef = useRef<Record<string, number>>({});
  const stayNodeIdRef = useRef<string | null>(null);

  // Sync refs manually in transitions instead of effects to avoid stale reverts in high-frequency loops.

  // Per-frame values live in refs; React only hears about changes it renders, so the board
  // does not re-render on every animation frame.
  const setNextAutoRollInSec = useCallback((value: number | null) => {
    const wasRunning = nextAutoRollInSecRef.current !== null;
    nextAutoRollInSecRef.current = value;
    if (wasRunning !== (value !== null)) {
      setNextAutoRollInSecState(value);
    }
  }, []);

  const setPathChoiceRemainingMs = useCallback((value: number | null) => {
    const key = pathChoiceDisplayKey(value);
    if (key === publishedPathChoiceKeyRef.current) return;
    publishedPathChoiceKeyRef.current = key;
    setPathChoiceRemainingMsState(value);
  }, []);

  const getAnimPhase = useCallback(() => animPhaseRef.current, []);

  const subscribeAnimPhase = useCallback((listener: () => void) => {
    const listeners = animPhaseListenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const syncPathChoiceRef = useCallback((nextState: GameState) => {
    const pending = nextState.pendingPathChoice;
    const key = pending
      ? `${pending.playerId}:${pending.fromNodeId}:${pending.remainingSteps}`
      : null;
    if (pendingChoiceRef.current !== key) {
      pendingChoiceRef.current = key;
      pathChoiceElapsedRef.current = 0;
    }
  }, []);

  const commitState = useCallback(
    (nextState: GameState, options?: { syncPathChoice?: boolean }): GameState => {
      let processedState = runAutomationPass(nextState);
      // A single transition can apply several effects and then prepend unrelated log
      // lines. Keep their order, including repeated hits, outside gameplay and saves.
      if (processedState.pendingAntiPerkHits) {
        const { pendingAntiPerkHits, ...game } = processedState;
        processedState = game;
        const hits = pendingAntiPerkHits.filter(
          (hit) => hit.playerId === game.players[game.currentPlayerIndex]?.id
        );
        if (hits.length)
          setRecentAntiPerkHits((previous) => {
            const last = previous.at(-1)?.sequence ?? 0;
            return [
              ...previous,
              ...hits.map((hit, index) => ({ ...hit, sequence: last + index + 1 })),
            ].slice(-5);
          });
      }
      stateRef.current = processedState;
      if (hasPublicGameStateChange(publishedStateRef.current, processedState)) {
        publishedStateRef.current = processedState;
        setState(processedState);
      }
      if (options?.syncPathChoice !== false) {
        syncPathChoiceRef(processedState);
      }
      return processedState;
    },
    [syncPathChoiceRef]
  );

  const applyTransition = useCallback(
    (
      transition: (state: GameState) => GameState,
      options?: { syncPathChoice?: boolean }
    ): GameState => commitState(transition(stateRef.current), options),
    [commitState]
  );

  const toPathIndices = useCallback((nextState: GameState): number[] => {
    if (nextState.lastTraversalPathNodeIds.length <= 1) return [];
    return nextState.lastTraversalPathNodeIds
      .slice(1)
      .map((nodeId) => nextState.config.runtimeGraph.nodeIndexById[nodeId] ?? 0);
  }, []);

  const toGateStepIndices = useCallback((nextState: GameState): number[] => {
    const pathNodeIds = nextState.lastTraversalPathNodeIds;
    if (pathNodeIds.length <= 1) return [];

    return pathNodeIds.slice(0, -1).flatMap((fromNodeId, index) => {
      const toNodeId = pathNodeIds[index + 1];
      if (!toNodeId) return [];
      const edge = nextState.config.runtimeGraph.edges.find(
        (candidate) => candidate.fromNodeId === fromNodeId && candidate.toNodeId === toNodeId
      );
      return edge && edge.gateCost > 0 ? [index] : [];
    });
  }, []);

  const shouldSkipDiceAnimation = useCallback(
    (gameState: GameState) => gameState.config.disableDiceAnimation === true,
    []
  );

  const maybeStartQueuedRoundImmediately = useCallback(
    (gameState: GameState): GameState => {
      if (
        !shouldAutoStartQueuedRound(gameState) ||
        gameState.pendingPerkSelection ||
        gameState.activeRound ||
        !isTechnicalQueuedRound(gameState.config, gameState.queuedRound)
      ) {
        return gameState;
      }

      return commitState(triggerQueuedRound(gameState));
    },
    [commitState]
  );

  const prepareRoundStart = useCallback(
    (game: GameState): AnimPhase => {
      const queued = game.queuedRound;
      if (queued?.phaseKind === "cum" && queued.selectionKind === "cum") {
        // Keep the engine's random pick as the timeout default. Sample without replacement.
        const pool = new Map(
          eligibleCumRounds(game, installedRounds).map((round) => [round.id, round])
        );
        const first = pool.get(queued.roundId);
        if (first && pool.size >= 3) {
          pool.delete(first.id);
          const others = [...pool.values()];
          const second = others.splice(randomInt(0, others.length - 1), 1)[0]!;
          return {
            kind: "finalRoundChoice",
            remaining: FINAL_CHOICE_SECONDS,
            rounds: [first, second, others[randomInt(0, others.length - 1)]!],
          };
        }
      }
      return createRoundCountdownPhase(game.config, queued);
    },
    [installedRounds]
  );

  const resolvePostTraversalPhase = useCallback(
    (nextState: GameState): AnimPhase => {
      if (nextState.pendingPerkSelection) {
        return { kind: "perkReveal", elapsed: 0 };
      }
      if (nextState.pendingPathChoice) {
        return { kind: "idle" };
      }
      if (nextState.queuedRound) {
        const resolvedState = maybeStartQueuedRoundImmediately(nextState);
        if (!resolvedState.queuedRound) {
          return { kind: "idle" };
        }
        return prepareRoundStart(resolvedState);
      }
      return { kind: "idle" };
    },
    [maybeStartQueuedRoundImmediately, prepareRoundStart]
  );

  const commitAnimPhase = useCallback((nextPhase: AnimPhase): AnimPhase => {
    if (animPhaseRef.current === nextPhase) return nextPhase;
    animPhaseRef.current = nextPhase;
    const key = animPhaseRenderKey(nextPhase);
    if (key !== publishedAnimPhaseKeyRef.current) {
      publishedAnimPhaseKeyRef.current = key;
      setAnimPhase(nextPhase);
    }
    for (const listener of animPhaseListenersRef.current) listener();
    return nextPhase;
  }, []);

  const queueRollPhase = useCallback(
    (diceMin = 1, diceMax = 6): AnimPhase => {
      const clampedMin = Math.max(1, Math.floor(diceMin));
      const clampedMax = Math.max(clampedMin, Math.floor(diceMax));
      const next: AnimPhase = {
        kind: "rollingDice",
        elapsed: 0,
        displayValue: clampedMin,
        finalValue: randomInt(clampedMin, clampedMax),
      };
      return commitAnimPhase(next);
    },
    [commitAnimPhase]
  );

  const handleRoll = useCallback(() => {
    const s = stateRef.current;
    if (s.sessionPhase !== "normal") return;
    if (s.pendingPerkSelection || s.pendingPathChoice || s.pendingCumPointChoice || s.activeRound)
      return;
    if (s.queuedRound && !s.queuedRound.skippable) return;
    const currentPlayer = s.players[s.currentPlayerIndex];
    const hasBoardSequenceAntiPerk = Boolean(
      currentPlayer && ["milker", "jackhammer"].some((id) => currentPlayer.antiPerks.includes(id))
    );
    if (hasBoardSequenceAntiPerk) return;
    if (animPhaseRef.current.kind !== "idle") return;
    turnTimerElapsedRef.current = 0;
    setNextAutoRollInSec(null);
    if (shouldSkipDiceAnimation(s)) {
      const nextState = rollTurn(s, installedRounds);
      commitState(nextState);
      playDiceResultSound();
      commitAnimPhase(resolvePostTraversalPhase(nextState));
      return;
    }
    playDiceRollStartSound();
    queueRollPhase(
      s.players[s.currentPlayerIndex]?.stats.diceMin ?? 1,
      s.players[s.currentPlayerIndex]?.stats.diceMax ?? 6
    );
  }, [
    commitAnimPhase,
    commitState,
    installedRounds,
    queueRollPhase,
    resolvePostTraversalPhase,
    setNextAutoRollInSec,
    shouldSkipDiceAnimation,
  ]);

  const handleStartQueuedRound = useCallback(() => {
    const s = stateRef.current;
    if (!s.queuedRound || s.pendingPerkSelection || s.pendingPathChoice || s.activeRound) return;
    if (animPhaseRef.current.kind !== "idle") return;

    if (isTechnicalQueuedRound(s.config, s.queuedRound)) {
      commitState(triggerQueuedRound(s));
      commitAnimPhase({ kind: "idle" });
      turnTimerElapsedRef.current = 0;
      setNextAutoRollInSec(null);
      return;
    }

    const next = prepareRoundStart(s);
    if (next.kind === "roundCountdown") playRoundStartSound();
    commitAnimPhase(next);
    turnTimerElapsedRef.current = 0;
    setNextAutoRollInSec(null);
  }, [commitAnimPhase, commitState, prepareRoundStart, setNextAutoRollInSec]);

  const handleFinalRoundChoice = useCallback(
    (index: number) => {
      const phase = animPhaseRef.current;
      const game = stateRef.current;
      const queued = game.queuedRound;
      if (phase.kind !== "finalRoundChoice" || !queued || queued.roundId !== phase.rounds[0]?.id)
        return;
      const round = phase.rounds[index];
      if (!round) return;
      const selected = { ...queued, roundId: round.id, roundName: round.name };
      if (index !== 0) {
        commitState({
          ...game,
          queuedRound: selected,
          log: [`Final round selected: ${round.name}.`, ...game.log].slice(0, 40),
        });
      }
      playRoundStartSound();
      commitAnimPhase(createRoundCountdownPhase(game.config, selected));
    },
    [commitAnimPhase, commitState]
  );

  const handleCompleteRound = useCallback(
    (summary?: CompletedRoundSummary) => {
      const randoms = {
        perkTriggerRoll: Math.random(),
        antiPerkTriggerRoll: Math.random(),
        antiPerkSelectionRoll: Math.random(),
      };

      applyTransition((prev) => completeRound(prev, summary, installedRounds, randoms));

      commitAnimPhase({ kind: "idle" });
      turnTimerElapsedRef.current = 0;
      setNextAutoRollInSec(null);
    },
    [applyTransition, commitAnimPhase, installedRounds, setNextAutoRollInSec]
  );

  const handleReportCum = useCallback(() => {
    applyTransition((prev) => reportPlayerCum(prev));

    commitAnimPhase({ kind: "idle" });
    setNextAutoRollInSec(null);
    setPathChoiceRemainingMs(null);
    turnTimerElapsedRef.current = 0;
    pathChoiceElapsedRef.current = 0;
  }, [applyTransition, commitAnimPhase, setNextAutoRollInSec, setPathChoiceRemainingMs]);

  const handleSelectPathEdge = useCallback(
    (edgeId: string) => {
      const randoms = {
        antiPerkTriggerRoll: Math.random(),
        antiPerkSelectionRoll: Math.random(),
        perkChoicesRolls: [Math.random(), Math.random(), Math.random()],
      };

      const nextState = applyTransition((prev) =>
        selectPathEdge(prev, edgeId, installedRounds, randoms)
      );
      setPathChoiceRemainingMs(null);
      pathChoiceElapsedRef.current = 0;

      const path = toPathIndices(nextState);
      const gateStepIndices = toGateStepIndices(nextState);
      if (path.length > 0 && !shouldSkipDiceAnimation(nextState)) {
        playTokenStepSound();
        const nextAnim: AnimPhase = {
          kind: "movingToken",
          playerIndex: nextState.currentPlayerIndex,
          path,
          gateStepIndices,
          stepIndex: 0,
          stepElapsed: 0,
        };
        commitAnimPhase(nextAnim);
        return;
      }

      commitAnimPhase(resolvePostTraversalPhase(nextState));
    },
    [
      applyTransition,
      commitAnimPhase,
      installedRounds,
      resolvePostTraversalPhase,
      setPathChoiceRemainingMs,
      shouldSkipDiceAnimation,
      toGateStepIndices,
      toPathIndices,
    ]
  );

  const handleResolvePathChoiceTimeout = useCallback(() => {
    const randoms = {
      pathChoiceRoll: Math.random(),
      antiPerkTriggerRoll: Math.random(),
      antiPerkSelectionRoll: Math.random(),
      perkChoicesRolls: [Math.random(), Math.random(), Math.random()],
    };

    const nextState = applyTransition((prev) =>
      resolvePathChoiceTimeout(prev, installedRounds, randoms)
    );
    setPathChoiceRemainingMs(null);
    pathChoiceElapsedRef.current = 0;

    const path = toPathIndices(nextState);
    const gateStepIndices = toGateStepIndices(nextState);
    if (path.length > 0 && !shouldSkipDiceAnimation(nextState)) {
      playTokenStepSound();
      const nextAnim: AnimPhase = {
        kind: "movingToken",
        playerIndex: nextState.currentPlayerIndex,
        path,
        gateStepIndices,
        stepIndex: 0,
        stepElapsed: 0,
      };
      commitAnimPhase(nextAnim);
      return;
    }

    commitAnimPhase(resolvePostTraversalPhase(nextState));
  }, [
    applyTransition,
    commitAnimPhase,
    installedRounds,
    resolvePostTraversalPhase,
    setPathChoiceRemainingMs,
    shouldSkipDiceAnimation,
    toGateStepIndices,
    toPathIndices,
  ]);

  const handleSelectPerk = useCallback(
    (perkId: string, options?: { applyDirectly?: boolean }) => {
      const nextState = applyTransition((prev) => selectPerk(prev, perkId, options));
      playPerkActionSound();

      commitAnimPhase(resolvePostTraversalPhase(nextState));
    },
    [applyTransition, commitAnimPhase, resolvePostTraversalPhase]
  );

  const handleSkipPerk = useCallback(() => {
    const nextState = applyTransition((prev) => skipPerkSelection(prev));
    playPerkActionSound();

    commitAnimPhase(resolvePostTraversalPhase(nextState));
  }, [applyTransition, commitAnimPhase, resolvePostTraversalPhase]);

  const handleApplyExternalPerk = useCallback(
    (input: { targetPlayerId: string; perkId: string; sourceLabel?: string }) => {
      applyTransition((prev) => applyPerkByIdToPlayer(prev, input));
      playPerkActionSound();
    },
    [applyTransition]
  );

  const handleApplyInventoryItemToSelf = useCallback(
    (input: { playerId: string; itemId: string }) => {
      applyTransition((prev) => applyInventoryItemToSelf(prev, input));
      playPerkActionSound();
    },
    [applyTransition]
  );

  const handleConsumeInventoryItem = useCallback(
    (input: { playerId: string; itemId: string; reason?: string }) => {
      applyTransition((prev) => consumeInventoryItem(prev, input));
    },
    [applyTransition]
  );

  const handleAdjustPlayerMoney = useCallback(
    (input: { playerId: string; delta: number; reason?: string }) => {
      applyTransition((prev) => adjustPlayerMoney(prev, input));
    },
    [applyTransition]
  );

  const handleUseRoundControl = useCallback(
    (input: { playerId: string; control: "pause" | "skip" }) => {
      applyTransition((prev) => applyRoundControl(prev, input));
      playPerkActionSound();
    },
    [applyTransition]
  );

  const handleConsumeAntiPerkById = useCallback(
    (input: { playerId: string; perkId: string; reason?: string }) => {
      applyTransition((prev) => consumeAntiPerkById(prev, input));
    },
    [applyTransition]
  );

  const handleAcceptCumPoint = useCallback(() => {
    applyTransition((prev) => acceptCumPoint(prev, installedRounds));
  }, [applyTransition, installedRounds]);

  const handleDeclineCumPoint = useCallback(() => {
    applyTransition((prev) => declineCumPoint(prev));
  }, [applyTransition]);

  const tickAnim = useCallback(
    (dt: number): AnimPhase => {
      const phase = animPhaseRef.current;
      if (phase.kind === "finalRoundChoice") {
        if (document.hidden || !document.hasFocus()) return phase;
        const remaining = phase.remaining - dt;
        if (remaining > 0.000001) return commitAnimPhase({ ...phase, remaining });
        handleFinalRoundChoice(0);
        return animPhaseRef.current;
      }
      let s = stateRef.current;
      if (dt > 0) {
        s = commitState(advanceAutomationClock(s, dt * 1000), { syncPathChoice: false });
      }
      const currentPlayer = s.players[s.currentPlayerIndex];
      if ((currentPlayer?.currentNodeId ?? null) !== stayNodeIdRef.current) {
        stayNodeIdRef.current = currentPlayer?.currentNodeId ?? null;
        stayElapsedMsRef.current = 0;
        stayFireCountByRuleKeyRef.current = {};
      }
      const hasBoardSequenceAntiPerk = Boolean(
        !s.activeRound &&
        !s.pendingPathChoice &&
        !s.pendingPerkSelection &&
        !s.pendingCumPointChoice &&
        currentPlayer &&
        ["milker", "jackhammer"].some((id) => currentPlayer.antiPerks.includes(id))
      );

      const canCountdownRun =
        (phase.kind === "idle" || phase.kind === "perkReveal") &&
        !s.activeRound &&
        !s.pendingPathChoice &&
        !hasBoardSequenceAntiPerk &&
        s.sessionPhase !== "completed";

      if (canCountdownRun) {
        if (turnTimerElapsedRef.current === 0) {
          s = commitState(
            appendAutomationEvent(s, {
              kind: "session.timer",
              playerId: currentPlayer?.id,
              nodeId: currentPlayer?.currentNodeId,
              timer: "restPauseStarted",
            }),
            { syncPathChoice: false }
          );
        }
        if (s.restTimerPaused) {
          const pauseSec = resolveEffectiveRestPauseMs(s) / 1000;
          const remaining = Math.max(0, pauseSec - turnTimerElapsedRef.current);
          setNextAutoRollInSec(remaining);
        } else {
          turnTimerElapsedRef.current += dt;
          const pauseSec = resolveEffectiveRestPauseMs(s) / 1000;
          const remaining = Math.max(0, pauseSec - turnTimerElapsedRef.current);
          setNextAutoRollInSec(remaining);

          if (turnTimerElapsedRef.current >= pauseSec) {
            s = commitState(
              appendAutomationEvent(s, {
                kind: "session.timer",
                playerId: currentPlayer?.id,
                nodeId: currentPlayer?.currentNodeId,
                timer: "restPauseElapsed",
              }),
              { syncPathChoice: false }
            );
            turnTimerElapsedRef.current = 0;
            setNextAutoRollInSec(null);

            let nextState = s;
            if (s.pendingPerkSelection) {
              nextState = skipPerkSelection(s);
              commitState(nextState);
            }

            if (
              shouldAutoStartQueuedRound(nextState) &&
              !nextState.pendingPerkSelection &&
              !nextState.activeRound
            ) {
              const resolvedState = maybeStartQueuedRoundImmediately(nextState);
              if (!resolvedState.queuedRound) {
                return commitAnimPhase({ kind: "idle" });
              }
              const next = prepareRoundStart(resolvedState);
              if (next.kind === "roundCountdown") playRoundStartSound();
              return commitAnimPhase(next);
            }

            if (
              nextState.sessionPhase === "normal" &&
              !nextState.activeRound &&
              !nextState.pendingPerkSelection &&
              !nextState.pendingPathChoice
            ) {
              if (shouldSkipDiceAnimation(nextState)) {
                const rolledState = rollTurn(nextState, installedRounds);
                commitState(rolledState);
                playDiceResultSound();
                return commitAnimPhase(resolvePostTraversalPhase(rolledState));
              }
              playDiceRollStartSound();
              return queueRollPhase(
                nextState.players[nextState.currentPlayerIndex]?.stats.diceMin ?? 1,
                nextState.players[nextState.currentPlayerIndex]?.stats.diceMax ?? 6
              );
            }
          }
        }
      } else {
        setNextAutoRollInSec(null);
      }

      if (
        phase.kind === "idle" &&
        currentPlayer &&
        !s.activeRound &&
        !s.pendingPathChoice &&
        !s.pendingPerkSelection
      ) {
        stayElapsedMsRef.current += dt * 1000;
        const stayRules =
          s.config.automations?.filter(
            (
              rule
            ): rule is NonNullable<GameState["config"]["automations"]>[number] & {
              trigger: {
                kind: "node.stay";
                nodeId?: string;
                elapsedMs: number;
                repeatMode: "once" | "repeat";
              };
            } => rule.trigger.kind === "node.stay" && rule.enabled
          ) ?? [];
        for (const rule of stayRules) {
          if (rule.scope.kind === "node" && rule.scope.nodeId !== currentPlayer.currentNodeId)
            continue;
          if (rule.trigger.nodeId && rule.trigger.nodeId !== currentPlayer.currentNodeId) continue;
          const threshold = Math.max(1, rule.trigger.elapsedMs);
          const fireKey = `${rule.id}:${currentPlayer.currentNodeId}`;
          const previousCount = stayFireCountByRuleKeyRef.current[fireKey] ?? 0;
          const nextCount =
            rule.trigger.repeatMode === "repeat"
              ? Math.floor(stayElapsedMsRef.current / threshold)
              : stayElapsedMsRef.current >= threshold
                ? 1
                : 0;
          if (nextCount > previousCount) {
            stayFireCountByRuleKeyRef.current[fireKey] = nextCount;
            s = commitState(
              appendAutomationEvent(s, {
                kind: "node.stay",
                playerId: currentPlayer.id,
                nodeId: currentPlayer.currentNodeId,
                elapsedMs: Math.floor(stayElapsedMsRef.current),
                repeatMode: rule.trigger.repeatMode,
              }),
              { syncPathChoice: false }
            );
          }
        }
      } else {
        stayElapsedMsRef.current = 0;
      }

      if (s.pendingPathChoice) {
        const timeoutMs = s.config.runtimeGraph.pathChoiceTimeoutMs;
        pathChoiceElapsedRef.current += dt;
        const remainingMs = Math.max(0, timeoutMs - pathChoiceElapsedRef.current * 1000);
        setPathChoiceRemainingMs(remainingMs);
        if (remainingMs <= 0 && phase.kind === "idle") {
          handleResolvePathChoiceTimeout();
        }
      } else {
        setPathChoiceRemainingMs(null);
      }

      if (phase.kind === "rollingDice") {
        const newElapsed = phase.elapsed + dt;
        const diceMin = s.players[s.currentPlayerIndex]?.stats.diceMin ?? 1;
        const diceMax = s.players[s.currentPlayerIndex]?.stats.diceMax ?? 6;
        const range = Math.max(1, diceMax - diceMin + 1);
        const progress = Math.max(0, Math.min(1, newElapsed / DICE_ROLL_DURATION));
        const totalSteps = 24;
        const decel = 1 - Math.pow(1 - progress, 1.85);
        const stepIndex = Math.floor(decel * totalSteps);
        const newDisplay =
          stepIndex >= totalSteps - 1 ? phase.finalValue : diceMin + (stepIndex % range);

        if (newElapsed >= DICE_ROLL_DURATION) {
          const nextState = rollTurn(s, installedRounds, phase.finalValue);
          const roll = nextState.lastRoll ?? phase.finalValue;
          const path = toPathIndices(nextState);
          const gateStepIndices = toGateStepIndices(nextState);

          commitState(nextState);
          playDiceResultSound();

          if (shouldSkipDiceAnimation(nextState)) {
            return commitAnimPhase(resolvePostTraversalPhase(nextState));
          }

          const next: AnimPhase = {
            kind: "diceResultReveal",
            elapsed: 0,
            value: roll,
            playerIndex: s.currentPlayerIndex,
            path,
            gateStepIndices,
          };
          return commitAnimPhase(next);
        }

        const next: AnimPhase = {
          kind: "rollingDice",
          elapsed: newElapsed,
          displayValue: newDisplay,
          finalValue: phase.finalValue,
        };
        return commitAnimPhase(next);
      }

      if (phase.kind === "diceResultReveal") {
        const newElapsed = phase.elapsed + dt;
        if (newElapsed >= DICE_RESULT_REVEAL_DURATION) {
          if (phase.path.length > 0) {
            playTokenStepSound();
            const next: AnimPhase = {
              kind: "movingToken",
              playerIndex: phase.playerIndex,
              path: phase.path,
              gateStepIndices: phase.gateStepIndices,
              stepIndex: 0,
              stepElapsed: 0,
            };
            return commitAnimPhase(next);
          }

          return commitAnimPhase({ kind: "idle" });
        }
        const next: AnimPhase = { ...phase, elapsed: newElapsed };
        return commitAnimPhase(next);
      }

      if (phase.kind === "movingToken") {
        const newStepElapsed = phase.stepElapsed + dt;

        if (newStepElapsed >= STEP_DURATION) {
          if (phase.gateStepIndices.includes(phase.stepIndex)) {
            playGatePassSound();
          }
          const nextStepIndex = phase.stepIndex + 1;

          if (nextStepIndex >= phase.path.length) {
            playTokenLandingSound();
            const nextS = stateRef.current;
            let next: AnimPhase;
            if (nextS.pendingPerkSelection) {
              next = { kind: "perkReveal", elapsed: 0 };
            } else if (nextS.pendingPathChoice) {
              next = { kind: "idle" };
            } else if (nextS.queuedRound) {
              const resolvedState = maybeStartQueuedRoundImmediately(nextS);
              next = resolvedState.queuedRound
                ? prepareRoundStart(resolvedState)
                : { kind: "idle" };
            } else {
              next = { kind: "landingEffect", elapsed: 0 };
            }
            return commitAnimPhase(next);
          }

          playTokenStepSound();

          const next: AnimPhase = {
            ...phase,
            stepIndex: nextStepIndex,
            stepElapsed: 0,
          };
          return commitAnimPhase(next);
        }

        const next: AnimPhase = {
          ...phase,
          stepElapsed: newStepElapsed,
        };
        return commitAnimPhase(next);
      }

      if (phase.kind === "landingEffect") {
        const newElapsed = phase.elapsed + dt;
        if (newElapsed >= LANDING_DURATION) {
          return commitAnimPhase({ kind: "idle" });
        }
        const next: AnimPhase = { kind: "landingEffect", elapsed: newElapsed };
        return commitAnimPhase(next);
      }

      if (phase.kind === "roundCountdown") {
        const newElapsed = phase.elapsed + dt;
        const remaining = Math.max(0, phase.duration - newElapsed);
        if (newElapsed >= phase.duration) {
          applyTransition((prev) => triggerQueuedRound(prev));
          const next: AnimPhase = { kind: "idle" };
          commitAnimPhase(next);
          turnTimerElapsedRef.current = 0;
          setNextAutoRollInSec(null);
          return next;
        }

        const next: AnimPhase = {
          kind: "roundCountdown",
          elapsed: newElapsed,
          remaining,
          duration: phase.duration,
        };
        return commitAnimPhase(next);
      }

      if (phase.kind === "perkReveal") {
        const currentS = stateRef.current;
        if (!currentS.pendingPerkSelection) {
          return commitAnimPhase({ kind: "idle" });
        }
        const newElapsed = phase.elapsed + dt;
        if (newElapsed >= PERK_REVEAL_DURATION) {
          return phase;
        }
        const next: AnimPhase = { kind: "perkReveal", elapsed: newElapsed };
        return commitAnimPhase(next);
      }

      if (phase.kind === "idle") {
        if (!canCountdownRun) {
          turnTimerElapsedRef.current = 0;
        }
      }

      return phase;
    },
    [
      applyTransition,
      commitAnimPhase,
      commitState,
      handleResolvePathChoiceTimeout,
      handleFinalRoundChoice,
      installedRounds,
      resolvePostTraversalPhase,
      maybeStartQueuedRoundImmediately,
      prepareRoundStart,
      queueRollPhase,
      setNextAutoRollInSec,
      setPathChoiceRemainingMs,
      shouldSkipDiceAnimation,
      toPathIndices,
      toGateStepIndices,
    ]
  );

  return {
    recentAntiPerkHits,
    state,
    stateRef,
    animPhase,
    getAnimPhase,
    subscribeAnimPhase,
    nextAutoRollInSec,
    nextAutoRollInSecRef,
    pathChoiceRemainingMs,
    handleRoll,
    handleStartQueuedRound,
    handleFinalRoundChoice,
    handleCompleteRound,
    handleReportCum,
    handleSelectPathEdge,
    handleResolvePathChoiceTimeout,
    handleSelectPerk,
    handleSkipPerk,
    handleApplyInventoryItemToSelf,
    handleConsumeInventoryItem,
    handleApplyExternalPerk,
    handleAdjustPlayerMoney,
    handleUseRoundControl,
    handleConsumeAntiPerkById,
    handleAcceptCumPoint,
    handleDeclineCumPoint,
    tickAnim,
  };
}

export { STEP_DURATION, DICE_ROLL_DURATION };
