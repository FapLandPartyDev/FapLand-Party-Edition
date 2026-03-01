import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createInitialGameState } from "./engine";
import { getSinglePlayerPerkPool } from "./data/perks";
import type { GameConfig, GameState, PendingPerkSelection } from "./types";
import {
  CUM_ROUND_COUNTDOWN_DURATION,
  NORMAL_ROUND_COUNTDOWN_DURATION,
  isTechnicalQueuedRound,
  resolveRoundCountdownDuration,
  useGameAnimation,
} from "./useGameAnimation";
import { resolveEffectiveRestPauseMs } from "./restPause";

vi.mock("../utils/audio", () => ({
  playDiceResultSound: vi.fn(),
  playDiceRollStartSound: vi.fn(),
  playGatePassSound: vi.fn(),
  playPerkActionSound: vi.fn(),
  playRoundStartSound: vi.fn(),
  playTokenLandingSound: vi.fn(),
  playTokenStepSound: vi.fn(),
}));

function makeConfig(): GameConfig {
  return {
    board: [
      { id: "start", name: "Start", kind: "start" },
      { id: "round-1", name: "Round 1", kind: "round", fixedRoundId: "round-1" },
    ],
    runtimeGraph: {
      startNodeId: "start",
      pathChoiceTimeoutMs: 6000,
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 }],
      edgesById: {
        e1: { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
      },
      outgoingEdgeIdsByNodeId: { start: ["e1"] },
      randomRoundPoolsById: {},
      nodeIndexById: { start: 0, "round-1": 1 },
    },
    dice: { min: 1, max: 6 },
    perkSelection: {
      optionsPerPick: 3,
      triggerChancePerCompletedRound: 0,
    },
    perkPool: {
      enabledPerkIds: [],
      enabledAntiPerkIds: [],
    },
    probabilityScaling: {
      initialIntermediaryProbability: 0,
      initialAntiPerkProbability: 0,
      intermediaryIncreasePerRound: 0.02,
      antiPerkIncreasePerRound: 0.015,
      maxIntermediaryProbability: 1,
      maxAntiPerkProbability: 0.75,
    },
    singlePlayer: {
      totalIndices: 1,
      safePointIndices: [],
      normalRoundIdsByIndex: {},
      cumRoundIds: ["cum-1"],
    },
    economy: {
      startingMoney: 120,
      moneyPerCompletedRound: 50,
      startingScore: 0,
      scorePerCompletedRound: 100,
      scorePerIntermediary: 30,
      scorePerActiveAntiPerk: 25,
      scorePerCumRoundSuccess: 420,
    },
    roundStartDelayMs: 20_000,
  };
}

function withQueuedRound(state: GameState, phaseKind: "normal" | "cum"): GameState {
  return {
    ...state,
    queuedRound: {
      fieldId: "round-1",
      nodeId: "round-1",
      roundId: phaseKind === "cum" ? "cum-1" : "round-1",
      roundName: phaseKind === "cum" ? "Finale" : "Round 1",
      selectionKind: phaseKind === "cum" ? "cum" : "fixed",
      poolId: null,
      phaseKind,
      campaignIndex: phaseKind === "cum" ? null : 0,
    },
  };
}

function makePerkConfig(): GameConfig {
  return {
    ...makeConfig(),
    board: [
      { id: "start", name: "Start", kind: "start" },
      { id: "perk-1", name: "Perk 1", kind: "perk" },
    ],
    runtimeGraph: {
      startNodeId: "start",
      pathChoiceTimeoutMs: 6000,
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "perk-1", gateCost: 0, weight: 1 }],
      edgesById: {
        e1: { id: "e1", fromNodeId: "start", toNodeId: "perk-1", gateCost: 0, weight: 1 },
      },
      outgoingEdgeIdsByNodeId: { start: ["e1"] },
      randomRoundPoolsById: {},
      nodeIndexById: { start: 0, "perk-1": 1 },
    },
    dice: { min: 1, max: 1 },
    perkSelection: {
      optionsPerPick: 1,
      triggerChancePerCompletedRound: 0,
    },
    perkPool: {
      enabledPerkIds: [getSinglePlayerPerkPool()[0]?.id ?? "loaded-dice"],
      enabledAntiPerkIds: [],
    },
    roundStartDelayMs: 1000,
  };
}

function withPendingPerkSelection(state: GameState): GameState {
  const perk = getSinglePlayerPerkPool()[0];
  const player = state.players[state.currentPlayerIndex];
  if (!perk || !player) {
    throw new Error("Missing perk fixture for pending selection test.");
  }

  const pendingPerkSelection: PendingPerkSelection = {
    playerId: player.id,
    fromFieldId: "perk-1",
    options: [perk],
  };

  return {
    ...state,
    turn: 2,
    lastRoll: 1,
    pendingPerkSelection,
    activeRound: null,
    queuedRound: null,
    pendingPathChoice: null,
    players: state.players.map((entry) =>
      entry.id === player.id ? { ...entry, money: 999 } : entry
    ),
  };
}

describe("useGameAnimation", () => {
  it("reports computer hits even after later log entries and keeps them out of saves", () => {
    const config = makeConfig();
    config.perkPool.enabledAntiPerkIds = ["cement-boots"];
    config.probabilityScaling.initialAntiPerkProbability = 1;
    config.probabilityScaling.maxAntiPerkProbability = 1;
    const base = withQueuedRound(createInitialGameState(config), "normal");
    const initial = { ...base, activeRound: base.queuedRound, queuedRound: null };
    const { result } = renderHook(() => useGameAnimation(initial, []));
    act(() => result.current.handleCompleteRound());
    expect(result.current.state.log[0]).not.toContain("applied anti-perk");
    expect(result.current.recentAntiPerkHits).toMatchObject([
      {
        source: "computer",
        perkId: "cement-boots",
        change: { stat: "diceMax", before: 6, after: 4 },
      },
    ]);
    expect(result.current.stateRef.current.pendingAntiPerkHits).toBeUndefined();
  });

  it("keeps the last five repeated multiplayer hits and ignores blocked hits", () => {
    const initial = createInitialGameState(makeConfig());
    const player = initial.players[0]!;
    player.shieldRoundsRemaining = 2;
    const { result } = renderHook(() => useGameAnimation(initial, []));
    const hit = () =>
      result.current.handleApplyExternalPerk({
        targetPlayerId: player.id,
        perkId: "score-leech",
        sourceLabel: "Nova",
      });
    act(hit);
    expect(result.current.recentAntiPerkHits).toEqual([]);
    result.current.stateRef.current.players[0]!.shieldRoundsRemaining = 0;
    act(() => {
      for (let index = 0; index < 6; index++) hit();
    });
    expect(result.current.recentAntiPerkHits.map((hit) => hit.sequence)).toEqual([2, 3, 4, 5, 6]);
    expect(result.current.recentAntiPerkHits[0]?.source).toEqual({ name: "Nova" });
  });

  it("uses base rest time when a safe point has no extra rest", () => {
    const config = makeConfig();
    const state = createInitialGameState({
      ...config,
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "safe-1", name: "Safe Point", kind: "safePoint" },
      ],
      runtimeGraph: {
        ...config.runtimeGraph,
        edges: [{ id: "e1", fromNodeId: "start", toNodeId: "safe-1", gateCost: 0, weight: 1 }],
        edgesById: {
          e1: { id: "e1", fromNodeId: "start", toNodeId: "safe-1", gateCost: 0, weight: 1 },
        },
        outgoingEdgeIdsByNodeId: { start: ["e1"] },
        nodeIndexById: { start: 0, "safe-1": 1 },
      },
    });

    state.players[0]!.currentNodeId = "safe-1";
    state.players[0]!.position = 1;
    expect(resolveEffectiveRestPauseMs(state)).toBe(20_000);
  });

  it("adds safe-point extra rest to the normal pause", () => {
    const config = makeConfig();
    const state = createInitialGameState({
      ...config,
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "safe-1", name: "Safe Point", kind: "safePoint", checkpointRestMs: 4_500 },
      ],
      runtimeGraph: {
        ...config.runtimeGraph,
        edges: [{ id: "e1", fromNodeId: "start", toNodeId: "safe-1", gateCost: 0, weight: 1 }],
        edgesById: {
          e1: { id: "e1", fromNodeId: "start", toNodeId: "safe-1", gateCost: 0, weight: 1 },
        },
        outgoingEdgeIdsByNodeId: { start: ["e1"] },
        nodeIndexById: { start: 0, "safe-1": 1 },
      },
    });

    state.players[0]!.currentNodeId = "safe-1";
    state.players[0]!.position = 1;
    expect(resolveEffectiveRestPauseMs(state)).toBe(24_500);
  });

  it("adds campfire pause bonus to the normal pause", () => {
    const config = makeConfig();
    const state = createInitialGameState({
      ...config,
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "camp-1", name: "Campfire", kind: "campfire", pauseBonusMs: 1_500 },
      ],
      runtimeGraph: {
        ...config.runtimeGraph,
        edges: [{ id: "e1", fromNodeId: "start", toNodeId: "camp-1", gateCost: 0, weight: 1 }],
        edgesById: {
          e1: { id: "e1", fromNodeId: "start", toNodeId: "camp-1", gateCost: 0, weight: 1 },
        },
        outgoingEdgeIdsByNodeId: { start: ["e1"] },
        nodeIndexById: { start: 0, "camp-1": 1 },
      },
    });

    state.players[0]!.currentNodeId = "camp-1";
    state.players[0]!.position = 1;
    expect(resolveEffectiveRestPauseMs(state)).toBe(21_500);
  });

  it("resolves countdown duration by round type", () => {
    const state = createInitialGameState(makeConfig());
    expect(resolveRoundCountdownDuration(state.config, null)).toBe(NORMAL_ROUND_COUNTDOWN_DURATION);
    expect(
      resolveRoundCountdownDuration(
        state.config,
        withQueuedRound(createInitialGameState(makeConfig()), "normal").queuedRound
      )
    ).toBe(NORMAL_ROUND_COUNTDOWN_DURATION);
    expect(
      resolveRoundCountdownDuration(
        state.config,
        withQueuedRound(createInitialGameState(makeConfig()), "cum").queuedRound
      )
    ).toBe(CUM_ROUND_COUNTDOWN_DURATION);
  });

  it("treats hidden auto-advance round nodes as technical and skips countdown", () => {
    const technicalConfig: GameConfig = {
      ...makeConfig(),
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "round-1",
          name: "Intro",
          kind: "round",
          fixedRoundId: "round-1",
          hiddenFromMap: true,
          autoAdvanceAfterCompletion: true,
        },
      ],
    };
    const initialState = withQueuedRound(createInitialGameState(technicalConfig), "normal");

    expect(isTechnicalQueuedRound(technicalConfig, initialState.queuedRound)).toBe(true);
    expect(resolveRoundCountdownDuration(technicalConfig, initialState.queuedRound)).toBe(0);
  });

  it("completes cum round countdown using the phase duration", () => {
    const initialState = withQueuedRound(createInitialGameState(makeConfig()), "cum");
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleStartQueuedRound();
    });

    expect(result.current.animPhase.kind).toBe("roundCountdown");
    if (result.current.animPhase.kind !== "roundCountdown") {
      throw new Error("Expected round countdown phase.");
    }
    expect(result.current.animPhase.duration).toBe(CUM_ROUND_COUNTDOWN_DURATION);
    expect(result.current.state.activeRound).toBeNull();

    act(() => {
      result.current.tickAnim(3);
    });

    expect(result.current.animPhase.kind).toBe("roundCountdown");
    const livePhase = result.current.getAnimPhase();
    if (livePhase.kind !== "roundCountdown") {
      throw new Error("Expected round countdown phase after partial tick.");
    }
    expect(livePhase.remaining).toBeCloseTo(1, 5);
    expect(result.current.state.activeRound).toBeNull();

    act(() => {
      result.current.tickAnim(1);
    });

    expect(result.current.animPhase.kind).toBe("idle");
    expect(result.current.state.activeRound?.phaseKind).toBe("cum");
    expect(result.current.state.activeRound?.roundName).toBe("Finale");
    expect(result.current.state.queuedRound).toBeNull();
  });

  it("starts technical queued rounds immediately without entering countdown", () => {
    const technicalConfig: GameConfig = {
      ...makeConfig(),
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "round-1",
          name: "Intro",
          kind: "round",
          fixedRoundId: "round-1",
          hiddenFromMap: true,
          autoAdvanceAfterCompletion: true,
        },
      ],
    };
    const initialState = withQueuedRound(createInitialGameState(technicalConfig), "normal");
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleStartQueuedRound();
    });

    expect(result.current.animPhase.kind).toBe("idle");
    expect(result.current.state.activeRound?.roundId).toBe("round-1");
    expect(result.current.state.queuedRound).toBeNull();
  });

  it("auto-skips a pending perk selection and rolls the dice when the timer runs out", () => {
    const initialState = createInitialGameState(makePerkConfig());
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleRoll();
    });

    act(() => {
      // Processes rollingDice, returns diceResultReveal
      result.current.tickAnim(2);
    });

    act(() => {
      // Processes diceResultReveal, returns movingToken
      result.current.tickAnim(2);
    });

    act(() => {
      // Processes movingToken, returns perkReveal
      result.current.tickAnim(2);
    });

    expect(result.current.animPhase.kind).toBe("perkReveal");

    act(() => {
      // Processes perkReveal timeout, returns rollingDice
      result.current.tickAnim(2);
    });

    expect(result.current.animPhase.kind).toBe("rollingDice");
    expect(result.current.state.pendingPerkSelection).toBeNull();
    expect(result.current.state.log[0]).toContain("Perk selection timed out");
  });

  it("moves instantly when dice animation is disabled", () => {
    const initialState = createInitialGameState({
      ...makeConfig(),
      disableDiceAnimation: true,
    });
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleRoll();
    });

    expect(result.current.animPhase.kind).toBe("roundCountdown");
    expect(result.current.state.lastRoll).toBeGreaterThanOrEqual(1);
    expect(result.current.state.players[0]?.position).toBe(1);
    expect(result.current.state.queuedRound?.roundId).toBe("round-1");
  });

  it("returns to idle and allows rolling after buying a post-round perk", () => {
    const initialState = withPendingPerkSelection(createInitialGameState(makePerkConfig()));
    const perkId = initialState.pendingPerkSelection?.options[0]?.id;
    if (!perkId) {
      throw new Error("Expected pending perk selection option.");
    }
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleSelectPerk(perkId, { applyDirectly: true });
    });

    expect(result.current.state.pendingPerkSelection).toBeNull();
    expect(result.current.animPhase.kind).toBe("idle");

    act(() => {
      result.current.handleRoll();
    });

    expect(result.current.animPhase.kind).toBe("rollingDice");
  });

  it("returns to idle and allows rolling after skipping a post-round perk", () => {
    const initialState = withPendingPerkSelection(createInitialGameState(makePerkConfig()));
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleSkipPerk();
    });

    expect(result.current.state.pendingPerkSelection).toBeNull();
    expect(result.current.animPhase.kind).toBe("idle");

    act(() => {
      result.current.handleRoll();
    });

    expect(result.current.animPhase.kind).toBe("rollingDice");
  });

  it("does not remain in perk reveal after selecting a post-round perk", () => {
    const initialState = withPendingPerkSelection(createInitialGameState(makePerkConfig()));
    const perkId = initialState.pendingPerkSelection?.options[0]?.id;
    if (!perkId) {
      throw new Error("Expected pending perk selection option.");
    }
    const { result } = renderHook(() => useGameAnimation(initialState, []));

    act(() => {
      result.current.handleSelectPerk(perkId, { applyDirectly: true });
    });

    expect(result.current.animPhase.kind).not.toBe("perkReveal");
  });
});

describe("useGameAnimation per-frame publishing", () => {
  it("does not re-render while only the automation clock and auto-roll timer advance", () => {
    const initialState = createInitialGameState(makeConfig());
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useGameAnimation(initialState, []);
    });

    act(() => {
      result.current.tickAnim(1 / 60);
    });
    // The countdown starting is published once (null -> number).
    expect(result.current.nextAutoRollInSec).not.toBeNull();
    const rendersAfterStart = renders;
    const remainingAfterStart = result.current.nextAutoRollInSecRef.current;

    act(() => {
      for (let frame = 0; frame < 30; frame += 1) result.current.tickAnim(1 / 60);
    });

    expect(renders).toBe(rendersAfterStart);
    expect(result.current.stateRef.current.automationState.nowMs).toBeGreaterThan(
      result.current.state.automationState.nowMs
    );
    expect(result.current.nextAutoRollInSecRef.current).toBeLessThan(remainingAfterStart ?? 0);
    expect(result.current.animPhase.kind).toBe("idle");
  });

  it("publishes phase kind changes and notifies live subscribers every frame", () => {
    const initialState = withQueuedRound(createInitialGameState(makeConfig()), "normal");
    const { result } = renderHook(() => useGameAnimation(initialState, []));
    const listener = vi.fn();
    const unsubscribe = result.current.subscribeAnimPhase(listener);

    act(() => {
      result.current.handleStartQueuedRound();
    });
    expect(result.current.animPhase.kind).toBe("roundCountdown");
    const publishedPhase = result.current.animPhase;

    act(() => {
      result.current.tickAnim(0.5);
      result.current.tickAnim(0.5);
    });

    // Same kind: the React value is not replaced, the live store is.
    expect(result.current.animPhase).toBe(publishedPhase);
    const livePhase = result.current.getAnimPhase();
    expect(livePhase.kind === "roundCountdown" && livePhase.elapsed).toBeCloseTo(1, 5);
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });
});

describe("final round selection", () => {
  const rounds = ["cum-1", "cum-2", "cum-3", "cum-4"].map((id) => ({
    id,
    name: id,
    type: "Cum",
  })) as import("../services/db").InstalledRound[];
  function setup(ids: string[], point = false) {
    const config = makeConfig();
    config.singlePlayer.cumRoundIds = ids;
    const state = withQueuedRound(createInitialGameState(config), "cum");
    state.sessionPhase = "cum";
    if (point)
      state.queuedRound = {
        ...state.queuedRound!,
        phaseKind: "cumPoint",
        selectionKind: "cumPoint",
      };
    const { result } = renderHook(() => useGameAnimation(state, rounds));
    act(() => result.current.handleStartQueuedRound());
    return result;
  }

  it("keeps the queued default, samples distinct eligible alternatives and starts only the chosen round", () => {
    const result = setup(["cum-1", "cum-2", "cum-2", "cum-4"]);
    const phase = result.current.animPhase;
    if (phase.kind !== "finalRoundChoice") throw new Error("Missing choice");
    expect(phase.rounds[0]?.id).toBe("cum-1");
    expect(phase.rounds.map((round) => round.id).sort()).toEqual(["cum-1", "cum-2", "cum-4"]);
    act(() => {
      result.current.tickAnim(5);
    });
    expect(result.current.getAnimPhase().kind).toBe("finalRoundChoice");
    act(() => {
      result.current.handleFinalRoundChoice(2);
      result.current.handleFinalRoundChoice(0);
    });
    expect(result.current.animPhase.kind).toBe("roundCountdown");
    act(() => {
      result.current.tickAnim(CUM_ROUND_COUNTDOWN_DURATION);
    });
    expect(result.current.state.activeRound).toMatchObject({
      roundId: phase.rounds[2]!.id,
      roundName: phase.rounds[2]!.name,
      phaseKind: "cum",
    });
  });

  it("offers ten focused seconds on reaching the end node before the default round animation", () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      const config = makeConfig();
      config.board[1] = { id: "round-1", name: "End", kind: "end" };
      config.dice = { min: 1, max: 1 };
      config.singlePlayer.cumRoundIds = rounds.map((round) => round.id);
      const state = createInitialGameState(config);
      const { result } = renderHook(() => useGameAnimation(state, rounds));
      act(() => result.current.handleRoll());
      for (const kind of ["rollingDice", "diceResultReveal", "movingToken"]) {
        expect(result.current.animPhase.kind).toBe(kind);
        act(() => {
          result.current.tickAnim(5);
        });
      }
      const choice = result.current.animPhase;
      if (choice.kind !== "finalRoundChoice") throw new Error("Missing end-node choice");
      act(() => {
        result.current.tickAnim(12);
      });
      expect(result.current.getAnimPhase()).toBe(choice);
      focus.mockReturnValue(true);
      act(() => {
        result.current.tickAnim(9.999);
      });
      expect(result.current.animPhase.kind).toBe("finalRoundChoice");
      act(() => {
        result.current.tickAnim(0.001);
      });
      expect(result.current.animPhase).toMatchObject({
        kind: "roundCountdown",
        elapsed: 0,
        duration: 4,
      });
      expect(result.current.state.queuedRound?.roundId).toBe(choice.rounds[0]!.id);
      expect(result.current.state.activeRound).toBeNull();
    } finally {
      focus.mockRestore();
    }
  });

  it("bypasses the chooser for fewer than three unique installed rounds or a Cum Point", () => {
    expect(setup(["cum-1", "cum-1", "cum-2", "missing"]).current.animPhase.kind).toBe(
      "roundCountdown"
    );
    expect(setup(["cum-1", "cum-2", "cum-3"], true).current.animPhase.kind).toBe("roundCountdown");
  });
});
