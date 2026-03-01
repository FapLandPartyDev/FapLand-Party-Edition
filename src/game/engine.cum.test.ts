import { describe, expect, it } from "vitest";
import {
  acceptCumPoint,
  completeRound,
  createInitialGameState,
  declineCumPoint,
  reportPlayerCum,
  rollTurn,
} from "./engine";
import type { InstalledRound } from "../services/db";
import type { GameConfig, GameState } from "./types";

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
    roundStartDelayMs: 20000,
  };
}

function makeInstalledRound(
  id: string,
  name: string,
  type: "Normal" | "Cum" = "Cum"
): InstalledRound {
  return {
    id,
    name,
    type,
    author: "Tester",
    createdAt: new Date(0),
    updatedAt: new Date(0),
    resourceCount: 1,
    cueCount: 0,
    hasScript: false,
    hasVideo: true,
    durationMs: 30_000,
    installSource: null,
    installSourceKey: null,
    bpm: null,
    difficulty: null,
    tags: [],
    resources: [],
    hero: null,
    description: null,
    heroId: null,
    startTime: null,
    endTime: null,
  } as unknown as InstalledRound;
}

function withActiveCumRound(state: GameState, score = 0): GameState {
  const player = state.players[state.currentPlayerIndex];
  if (!player) return state;

  return {
    ...state,
    sessionPhase: "cum",
    nextCumRoundIndex: 1,
    players: state.players.map((entry) => (entry.id === player.id ? { ...entry, score } : entry)),
    activeRound: {
      fieldId: "cum-1",
      nodeId: "cum-1",
      roundId: "cum-1",
      roundName: "Cum Round 1",
      selectionKind: "cum",
      poolId: null,
      phaseKind: "cum",
      campaignIndex: null,
    },
    queuedRound: null,
    pendingPathChoice: null,
    pendingPerkSelection: null,
  };
}

describe("engine cum flow", () => {
  it("self-reported cum ends the run immediately", () => {
    const initial = createInitialGameState(makeConfig());
    const next = reportPlayerCum(initial);

    expect(next.sessionPhase).toBe("completed");
    expect(next.completionReason).toBe("self_reported_cum");
    expect(next.activeRound).toBeNull();
    expect(next.queuedRound).toBeNull();
    expect(next.pendingPathChoice).toBeNull();
    expect(next.pendingPerkSelection).toBeNull();
  });

  it("awards cum bonus when cum round outcome is success", () => {
    const initial = withActiveCumRound(createInitialGameState(makeConfig()), 15);

    const cameAsTold = completeRound(
      initial,
      {
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
        cumOutcome: "came_as_told",
      },
      []
    );
    expect(cameAsTold.players[cameAsTold.currentPlayerIndex]?.score).toBe(435);
    expect(cameAsTold.sessionPhase).toBe("completed");
    expect(cameAsTold.completionReason).toBe("finished");

    const didNotCum = completeRound(
      initial,
      {
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
        cumOutcome: "did_not_cum",
      },
      []
    );
    expect(didNotCum.players[didNotCum.currentPlayerIndex]?.score).toBe(435);
    expect(didNotCum.sessionPhase).toBe("completed");
    expect(didNotCum.completionReason).toBe("finished");
  });

  it("does not award the final cum bonus when final-round pausing is enabled", () => {
    const config = makeConfig();
    config.allowPausingDuringFinalCumRound = true;
    const initial = withActiveCumRound(createInitialGameState(config), 15);

    const completed = completeRound(
      initial,
      {
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
        cumOutcome: "came_as_told",
      },
      []
    );

    expect(completed.players[completed.currentPlayerIndex]?.score).toBe(15);
    expect(completed.log).toContain("Cum round success: Cum Round 1. +0 score.");
  });

  it("fails the run when cum instruction is failed", () => {
    const initial = withActiveCumRound(createInitialGameState(makeConfig()), 40);
    const next = completeRound(
      initial,
      {
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
        cumOutcome: "failed_instruction",
      },
      []
    );

    expect(next.players[next.currentPlayerIndex]?.score).toBe(40);
    expect(next.sessionPhase).toBe("completed");
    expect(next.completionReason).toBe("cum_instruction_failed");
  });

  it("completes after a successful cum round even if multiple rounds are selected", () => {
    const config = makeConfig();
    config.singlePlayer.cumRoundIds = ["cum-1", "cum-2"];
    const initial = withActiveCumRound(createInitialGameState(config), 15);

    const next = completeRound(
      initial,
      {
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
        cumOutcome: "came_as_told",
      },
      [makeInstalledRound("cum-1", "Cum Round 1"), makeInstalledRound("cum-2", "Cum Round 2")]
    );

    expect(next.sessionPhase).toBe("completed");
    expect(next.completionReason).toBe("finished");
    expect(next.queuedRound).toBeNull();
  });

  it("falls back to a random installed cum round when none are selected", () => {
    const config = makeConfig();
    config.board = [
      { id: "start", name: "Start", kind: "start" },
      { id: "end", name: "End", kind: "end" },
    ];
    config.runtimeGraph = {
      startNodeId: "start",
      pathChoiceTimeoutMs: 6000,
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "end", gateCost: 0, weight: 1 }],
      edgesById: { e1: { id: "e1", fromNodeId: "start", toNodeId: "end", gateCost: 0, weight: 1 } },
      outgoingEdgeIdsByNodeId: { start: ["e1"] },
      randomRoundPoolsById: {},
      nodeIndexById: { start: 0, end: 1 },
    };
    config.singlePlayer.cumRoundIds = [];

    const state = rollTurn(
      createInitialGameState(config),
      [makeInstalledRound("fallback-cum", "Fallback Cum")],
      1
    );

    expect(state.sessionPhase).toBe("cum");
    expect(state.queuedRound?.roundId).toBe("fallback-cum");
  });

  it("never falls back to excluded rounds at an end node or Cum Point", () => {
    const config = makeConfig();
    config.board[1] = { id: "round-1", name: "End", kind: "end" };
    config.excludeCumRounds = true;
    config.singlePlayer.cumRoundIds = ["blocked"];
    const blocked = makeInstalledRound("blocked", "Blocked");
    const allowed = makeInstalledRound("allowed", "Allowed");
    const initial = createInitialGameState(config);
    expect(rollTurn(initial, [blocked], 1).sessionPhase).toBe("completed");
    expect(rollTurn(initial, [blocked, allowed], 1).queuedRound?.roundId).toBe("allowed");
    const point = {
      ...initial,
      pendingCumPointChoice: { playerId: "player-1", nodeId: "round-1" },
    };
    expect(acceptCumPoint(point, [blocked]).queuedRound).toBeNull();
    expect(acceptCumPoint(point, [blocked, allowed]).queuedRound?.roundId).toBe("allowed");
  });

  it("offers a configured Cum Point on a single-player safe-point landing", () => {
    const config = makeConfig();
    config.board[1] = {
      id: "round-1",
      name: "Rest",
      kind: "safePoint",
      cumPoint: true,
    };

    const state = rollTurn(createInitialGameState(config), [], 1);

    expect(state.pendingCumPointChoice).toEqual({
      playerId: state.players[0]?.id,
      nodeId: "round-1",
    });
    expect(state.queuedRound).toBeNull();
  });

  it("can decline a Cum Point and continue normally", () => {
    const initial = {
      ...createInitialGameState(makeConfig()),
      pendingCumPointChoice: { playerId: "player-1", nodeId: "round-1" },
    };

    expect(declineCumPoint(initial).pendingCumPointChoice).toBeNull();
    expect(declineCumPoint(initial).sessionPhase).toBe("normal");
  });

  it("queues and completes a Cum Point without using the finished completion reason", () => {
    const config = makeConfig();
    config.allowPausingDuringFinalCumRound = true;
    const initial = {
      ...createInitialGameState(config),
      pendingCumPointChoice: { playerId: "player-1", nodeId: "round-1" },
    };
    const queued = acceptCumPoint(initial, [makeInstalledRound("cum-1", "Cum Round 1")], () => 0);
    expect(queued.queuedRound?.phaseKind).toBe("cumPoint");

    const completed = completeRound(
      { ...queued, activeRound: queued.queuedRound, queuedRound: null },
      { intermediaryCount: 0, activeAntiPerkCount: 0, cumOutcome: "came_as_told" },
      []
    );
    expect(completed.completionReason).toBe("cum_point");
    expect(completed.players[completed.currentPlayerIndex]?.score).toBe(420);
  });

  it("uses an installed Cum Round for a Cum Point when none are configured", () => {
    const config = makeConfig();
    config.singlePlayer.cumRoundIds = [];
    const initial = {
      ...createInitialGameState(config),
      pendingCumPointChoice: { playerId: "player-1", nodeId: "round-1" },
    };

    const queued = acceptCumPoint(
      initial,
      [
        makeInstalledRound("normal-1", "Normal Round", "Normal"),
        makeInstalledRound("fallback-cum", "Fallback Cum"),
      ],
      () => 0
    );

    expect(queued.queuedRound).toMatchObject({
      roundId: "fallback-cum",
      phaseKind: "cumPoint",
      selectionKind: "cumPoint",
    });
  });
});
