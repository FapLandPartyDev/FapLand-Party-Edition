import { describe, expect, it } from "vitest";
import { advanceAutomationClock, appendAutomationEvent } from "./automation/state";
import { createInitialGameState } from "./engine";
import type { GameConfig } from "./types";
import {
  animPhaseRenderKey,
  hasPublicGameStateChange,
  pathChoiceDisplayKey,
} from "./animationPublish";

const config = {
  board: [
    { id: "start", name: "Start", kind: "start" },
    { id: "path-1", name: "Path", kind: "path" },
  ],
  runtimeGraph: {
    startNodeId: "start",
    pathChoiceTimeoutMs: 6000,
    edges: [{ id: "e1", fromNodeId: "start", toNodeId: "path-1", gateCost: 0, weight: 1 }],
    edgesById: {
      e1: { id: "e1", fromNodeId: "start", toNodeId: "path-1", gateCost: 0, weight: 1 },
    },
    outgoingEdgeIdsByNodeId: { start: ["e1"] },
    randomRoundPoolsById: {},
    nodeIndexById: { start: 0, "path-1": 1 },
  },
  dice: { min: 1, max: 6 },
  perkSelection: { optionsPerPick: 3, triggerChancePerCompletedRound: 0 },
  perkPool: { enabledPerkIds: [], enabledAntiPerkIds: [] },
  probabilityScaling: {
    initialIntermediaryProbability: 0,
    initialAntiPerkProbability: 0,
    intermediaryIncreasePerRound: 0,
    antiPerkIncreasePerRound: 0,
    maxIntermediaryProbability: 1,
    maxAntiPerkProbability: 1,
  },
  singlePlayer: {
    totalIndices: 1,
    safePointIndices: [],
    normalRoundIdsByIndex: {},
    cumRoundIds: [],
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
} as GameConfig;

describe("hasPublicGameStateChange", () => {
  const state = createInitialGameState(config);

  it("ignores automation clock ticks and queued automation events", () => {
    expect(hasPublicGameStateChange(state, state)).toBe(false);
    expect(hasPublicGameStateChange(state, advanceAutomationClock(state, 16))).toBe(false);
    const withEvent = appendAutomationEvent(state, {
      kind: "session.timer",
      timer: "restPauseStarted",
    });
    expect(hasPublicGameStateChange(state, withEvent)).toBe(false);
  });

  it("detects any rendered field change", () => {
    expect(hasPublicGameStateChange(state, { ...state, turn: state.turn + 1 })).toBe(true);
    expect(hasPublicGameStateChange(state, { ...state, log: [...state.log] })).toBe(true);
    expect(
      hasPublicGameStateChange(advanceAutomationClock(state, 16), { ...state, lastRoll: 3 })
    ).toBe(true);
  });
});

describe("animPhaseRenderKey", () => {
  it("changes with the kind and countdown length only", () => {
    expect(animPhaseRenderKey({ kind: "landingEffect", elapsed: 0 })).toBe(
      animPhaseRenderKey({ kind: "landingEffect", elapsed: 0.5 })
    );
    expect(
      animPhaseRenderKey({ kind: "roundCountdown", elapsed: 0, remaining: 3, duration: 3 })
    ).toBe(animPhaseRenderKey({ kind: "roundCountdown", elapsed: 1, remaining: 2, duration: 3 }));
    expect(
      animPhaseRenderKey({ kind: "roundCountdown", elapsed: 0, remaining: 4, duration: 4 })
    ).not.toBe(
      animPhaseRenderKey({ kind: "roundCountdown", elapsed: 0, remaining: 3, duration: 3 })
    );
    expect(animPhaseRenderKey({ kind: "idle" })).not.toBe(
      animPhaseRenderKey({ kind: "perkReveal", elapsed: 0 })
    );
  });
});

describe("pathChoiceDisplayKey", () => {
  it("matches the one-decimal countdown text", () => {
    expect(pathChoiceDisplayKey(null)).toBeNull();
    expect(pathChoiceDisplayKey(4210)).toBe("4.2");
    expect(pathChoiceDisplayKey(4249)).toBe(pathChoiceDisplayKey(4210));
    expect(pathChoiceDisplayKey(4040)).not.toBe(pathChoiceDisplayKey(4249));
  });
});
