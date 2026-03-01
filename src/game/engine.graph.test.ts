import { afterEach, describe, expect, it, vi } from "vitest";
import {
  completeRound,
  createInitialGameState,
  resolvePathChoiceTimeout,
  rollTurn,
  selectPathEdge,
  triggerQueuedRound,
} from "./engine";
import type { GameConfig } from "./types";
import type { InstalledRound } from "../services/db";

function makeRound(id: string, name = id, type: InstalledRound["type"] = "Normal"): InstalledRound {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    id,
    name,
    author: "Author",
    description: null,
    bpm: null,
    difficulty: null,
    phash: null,
    startTime: null,
    endTime: null,
    cutRangesJson: null,
    installSourceKey: null,
    previewImage: null,
    type,
    heroId: null,
    tagsJson: "[]",
    tags: [],
    libraryLabel: null,
    createdAt: now,
    updatedAt: now,
    hero: null,
    resources: [],
    excludeFromRandom: false,
    isDisabled: false,
  };
}

function makeGraphConfig(input: {
  board: GameConfig["board"];
  edges: GameConfig["runtimeGraph"]["edges"];
  startNodeId?: string;
  randomPoolsById?: GameConfig["runtimeGraph"]["randomRoundPoolsById"];
}): GameConfig {
  const startNodeId = input.startNodeId ?? "start";
  const nodeIndexById = input.board.reduce<Record<string, number>>((acc, node, index) => {
    acc[node.id] = index;
    return acc;
  }, {});
  const edgesById = input.edges.reduce<Record<string, GameConfig["runtimeGraph"]["edges"][number]>>(
    (acc, edge) => {
      acc[edge.id] = edge;
      return acc;
    },
    {}
  );
  const outgoingEdgeIdsByNodeId = input.edges.reduce<Record<string, string[]>>((acc, edge) => {
    const outgoing = acc[edge.fromNodeId];
    if (outgoing) {
      outgoing.push(edge.id);
    } else {
      acc[edge.fromNodeId] = [edge.id];
    }
    return acc;
  }, {});

  return {
    board: input.board,
    runtimeGraph: {
      startNodeId,
      pathChoiceTimeoutMs: 6000,
      edges: input.edges,
      edgesById,
      outgoingEdgeIdsByNodeId,
      randomRoundPoolsById: input.randomPoolsById ?? {},
      nodeIndexById,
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
      totalIndices: Math.max(1, input.board.length - 1),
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
    roundStartDelayMs: 20000,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("graph engine runtime", () => {
  it("pauses on fork choice and resumes after manual edge selection", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "left", name: "Left", kind: "path" },
        { id: "right", name: "Right", kind: "path" },
      ],
      edges: [
        { id: "e-left", fromNodeId: "start", toNodeId: "left", gateCost: 0, weight: 1 },
        { id: "e-right", fromNodeId: "start", toNodeId: "right", gateCost: 0, weight: 1 },
      ],
    });
    const rounds = [makeRound("r1")];
    const before = createInitialGameState(config);

    const paused = rollTurn(before, rounds, 1);
    expect(paused.pendingPathChoice).not.toBeNull();
    expect(paused.players[0]?.currentNodeId).toBe("start");

    const selected = selectPathEdge(paused, "e-right", rounds);
    expect(selected.pendingPathChoice).toBeNull();
    expect(selected.players[0]?.currentNodeId).toBe("right");
  });

  it("auto-selects fork edge on timeout with edge weights", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "heavy", name: "Heavy", kind: "path" },
        { id: "light", name: "Light", kind: "path" },
      ],
      edges: [
        { id: "e-heavy", fromNodeId: "start", toNodeId: "heavy", gateCost: 0, weight: 9 },
        { id: "e-light", fromNodeId: "start", toNodeId: "light", gateCost: 0, weight: 1 },
      ],
    });
    const rounds = [makeRound("r1")];
    const paused = rollTurn(createInitialGameState(config), rounds, 1);
    expect(paused.pendingPathChoice).not.toBeNull();

    vi.spyOn(Math, "random").mockReturnValue(0);
    const resolved = resolvePathChoiceTimeout(paused, rounds);
    expect(resolved.players[0]?.currentNodeId).toBe("heavy");
    expect(resolved.pendingPathChoice).toBeNull();
  });

  it("blocks gated edges when funds are insufficient and deducts on successful pass", () => {
    const blockedConfig = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "paid", name: "Paid", kind: "path" },
        { id: "free", name: "Free", kind: "path" },
      ],
      edges: [
        { id: "e-paid", fromNodeId: "start", toNodeId: "paid", gateCost: 200, weight: 1 },
        { id: "e-free", fromNodeId: "start", toNodeId: "free", gateCost: 0, weight: 1 },
      ],
    });
    const rounds = [makeRound("r1")];
    const blockedState = rollTurn(createInitialGameState(blockedConfig), rounds, 1);
    expect(blockedState.players[0]?.currentNodeId).toBe("free");
    expect(blockedState.players[0]?.money).toBe(120);

    const paidConfig = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "paid", name: "Paid", kind: "path" },
      ],
      edges: [{ id: "e-paid", fromNodeId: "start", toNodeId: "paid", gateCost: 20, weight: 1 }],
    });
    const paidState = rollTurn(createInitialGameState(paidConfig), rounds, 1);
    expect(paidState.players[0]?.currentNodeId).toBe("paid");
    expect(paidState.players[0]?.money).toBe(100);
  });

  it("ignores outgoing graph edges whose target node is missing", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [{ id: "dangling", fromNodeId: "start", toNodeId: "missing", gateCost: 0, weight: 1 }],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("r1")], 1);

    expect(state.players[0]?.currentNodeId).toBe("start");
    expect(state.lastTraversalPathNodeIds).toEqual(["start"]);
    expect(state.pendingPathChoice).toBeNull();
    expect(state.queuedRound).toBeNull();
  });

  it("ignores path choice selections whose target node disappeared", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "left", name: "Left", kind: "path" },
        { id: "right", name: "Right", kind: "path" },
      ],
      edges: [
        { id: "e-left", fromNodeId: "start", toNodeId: "left", gateCost: 0, weight: 1 },
        { id: "e-right", fromNodeId: "start", toNodeId: "right", gateCost: 0, weight: 1 },
      ],
    });
    const rounds = [makeRound("r1")];
    const paused = rollTurn(createInitialGameState(config), rounds, 1);
    const missingRight = {
      ...paused,
      config: {
        ...paused.config,
        board: paused.config.board.filter((node) => node.id !== "right"),
        runtimeGraph: {
          ...paused.config.runtimeGraph,
          nodeIndexById: {
            start: 0,
            left: 1,
          },
        },
      },
    };

    const selected = selectPathEdge(missingRight, "e-right", rounds);

    expect(selected.players[0]?.currentNodeId).toBe("start");
    expect(selected.pendingPathChoice?.fromNodeId).toBe("start");
  });

  it("stops immediately at first safe point and grants a bonus roll", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "safe", name: "Safe", kind: "safePoint" },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "safe", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "safe", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });
    const state = rollTurn(createInitialGameState(config), [makeRound("r1")], 2);
    expect(state.players[0]?.currentNodeId).toBe("safe");
    expect(state.bonusRolls).toBe(1);
  });

  it("continues traversal through a campfire without granting a bonus roll", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "camp", name: "Campfire", kind: "campfire", pauseBonusMs: 1500 },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "camp", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "camp", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("r1")], 2);
    expect(state.players[0]?.currentNodeId).toBe("after");
    expect(state.bonusRolls).toBe(0);
  });

  it("interrupts traversal when entering a forced-stop round", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "round-1", name: "Round 1", kind: "round", fixedRoundId: "round-1", forceStop: true },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "round-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("round-1")], 2);
    expect(state.players[0]?.currentNodeId).toBe("round-1");
    expect(state.queuedRound?.roundId).toBe("round-1");
    expect(state.bonusRolls).toBe(0);
  });

  it("interrupts traversal when entering a forced-stop perk node", () => {
    const config = {
      ...makeGraphConfig({
        board: [
          { id: "start", name: "Start", kind: "start" },
          { id: "perk-1", name: "Perk 1", kind: "perk", forceStop: true },
          { id: "after", name: "After", kind: "path" },
        ],
        edges: [
          { id: "e1", fromNodeId: "start", toNodeId: "perk-1", gateCost: 0, weight: 1 },
          { id: "e2", fromNodeId: "perk-1", toNodeId: "after", gateCost: 0, weight: 1 },
        ],
      }),
      perkPool: {
        enabledPerkIds: ["loaded-dice"],
        enabledAntiPerkIds: [],
      },
    };

    const state = rollTurn(createInitialGameState(config), [makeRound("round-1")], 2);
    expect(state.players[0]?.currentNodeId).toBe("perk-1");
    expect(state.pendingPerkSelection).not.toBeNull();
    expect(state.bonusRolls).toBe(0);
  });

  it("gifts a guaranteed perk into inventory when configured on a perk node", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "perk-1",
          name: "Perk 1",
          kind: "perk",
          visualId: "loaded-dice",
          giftGuaranteedPerk: true,
        },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "perk-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "perk-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("round-1")], 1);
    const player = state.players[state.currentPlayerIndex]!;

    expect(player.currentNodeId).toBe("perk-1");
    expect(player.inventory).toHaveLength(1);
    expect(player.inventory[0]?.perkId).toBe("loaded-dice");
    expect(player.stats.diceMax).toBe(6);
    expect(state.pendingPerkSelection).toBeNull();
  });

  it("logs guaranteed anti-perk nodes with the alert trigger phrase", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "anti-perk-1",
          name: "Anti Perk 1",
          kind: "perk",
          visualId: "jammed-dice",
        },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "anti-perk-1", gateCost: 0, weight: 1 }],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("round-1")], 1);
    const player = state.players[state.currentPlayerIndex]!;

    expect(player.currentNodeId).toBe("anti-perk-1");
    expect(player.antiPerks).toContain("jammed-dice");
    expect(state.log[0]).toBe("Guaranteed applied anti-perk: Jammed Dice.");
    expect(state.log[0]).toContain("applied anti-perk:");
  });

  it("allows rolling past a queued skippable round after a forced stop", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "round-1",
          name: "Round 1",
          kind: "round",
          fixedRoundId: "round-1",
          forceStop: true,
          skippable: true,
        },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "round-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const queued = rollTurn(createInitialGameState(config), [makeRound("round-1")], 2);
    expect(queued.players[0]?.currentNodeId).toBe("round-1");
    expect(queued.queuedRound?.roundId).toBe("round-1");
    expect(queued.queuedRound?.skippable).toBe(true);

    const skipped = rollTurn(queued, [makeRound("round-1")], 1);
    expect(skipped.queuedRound).toBeNull();
    expect(skipped.players[0]?.currentNodeId).toBe("after");
  });

  it("passes over normal round nodes when force stop is disabled", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "round-1",
          name: "Round 1",
          kind: "round",
          fixedRoundId: "round-1",
          forceStop: false,
        },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "round-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("round-1")], 2);
    expect(state.players[0]?.currentNodeId).toBe("after");
    expect(state.queuedRound).toBeNull();
  });

  it("allows rolling past a queued skippable round after landing on it", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "round-1", name: "Round 1", kind: "round", fixedRoundId: "round-1", skippable: true },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "round-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const queued = rollTurn(createInitialGameState(config), [makeRound("round-1")], 1);
    expect(queued.players[0]?.currentNodeId).toBe("round-1");
    expect(queued.queuedRound?.roundId).toBe("round-1");
    expect(queued.queuedRound?.skippable).toBe(true);

    const skipped = rollTurn(queued, [makeRound("round-1")], 1);
    expect(skipped.queuedRound).toBeNull();
    expect(skipped.players[0]?.currentNodeId).toBe("after");
  });

  it("prefers unplayed installed rounds for random nodes and falls back when exhausted", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "rng", name: "Random", kind: "randomRound" },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "rng", gateCost: 0, weight: 1 }],
    });
    const rounds = [makeRound("round-1"), makeRound("round-2")];
    config.runtimeGraph.randomRoundPoolsById["__installed-rounds__"] = {
      id: "__installed-rounds__",
      candidates: [
        { roundId: "round-1", weight: 1 },
        { roundId: "round-2", weight: 1 },
      ],
    };

    const withHistory = createInitialGameState(config, {
      playedRoundIdsByPool: { "__random-node__:rng": ["round-1"] },
    });
    const first = rollTurn(withHistory, rounds, 1);
    expect(first.queuedRound?.roundId).toBe("round-2");

    const exhausted = createInitialGameState(config, {
      playedRoundIdsByPool: { "__random-node__:rng": ["round-1", "round-2"] },
    });
    vi.spyOn(Math, "random").mockReturnValue(0);
    const second = rollTurn(exhausted, rounds, 1);
    expect(second.queuedRound?.roundId).toBe("round-1");
  });

  it("filters non-normal rounds out of the default installed random-node fallback", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "rng", name: "Random", kind: "randomRound" },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "rng", gateCost: 0, weight: 1 }],
    });

    const state = rollTurn(
      createInitialGameState(config),
      [
        makeRound("normal-1", "Normal 1", "Normal"),
        makeRound("interjection-1", "Interjection 1", "Interjection"),
        makeRound("cum-1", "Cum 1", "Cum"),
      ],
      1
    );

    expect(state.queuedRound?.roundId).toBe("normal-1");
  });

  it("does not substitute installed rounds for a missing authored pool", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "rng",
          name: "Random",
          kind: "randomRound",
          randomSelectionMode: "pool",
          randomPoolId: "removed",
        },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "rng", gateCost: 0, weight: 1 }],
    });
    const state = rollTurn(createInitialGameState(config), [makeRound("normal-1")], 1);
    expect(state.queuedRound).toBeNull();
  });

  it("auto-advances to the next scene after a technical round completes", () => {
    const rounds = [makeRound("round-1", "Intro"), makeRound("round-2", "Scene")];
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "intro",
          name: "Intro",
          kind: "round",
          fixedRoundId: "round-1",
          autoAdvanceAfterCompletion: true,
          hiddenFromMap: true,
        },
        { id: "scene", name: "Scene", kind: "round", fixedRoundId: "round-2" },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "intro", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "intro", toNodeId: "scene", gateCost: 0, weight: 1 },
        { id: "e3", fromNodeId: "scene", toNodeId: "end", gateCost: 0, weight: 1 },
      ],
    });

    const rolled = rollTurn(createInitialGameState(config), rounds, 1);
    const started = triggerQueuedRound(rolled);
    const completed = completeRound(started, undefined, rounds, { perkTriggerRoll: 1 });

    expect(completed.players[0]?.currentNodeId).toBe("scene");
    expect(completed.queuedRound?.roundId).toBe("round-2");
  });

  it("does not auto-advance through a dangling graph edge after a round completes", () => {
    const rounds = [makeRound("round-1", "Intro")];
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        {
          id: "intro",
          name: "Intro",
          kind: "round",
          fixedRoundId: "round-1",
          autoAdvanceAfterCompletion: true,
        },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "intro", gateCost: 0, weight: 1 },
        { id: "dangling", fromNodeId: "intro", toNodeId: "missing", gateCost: 0, weight: 1 },
      ],
    });

    const rolled = rollTurn(createInitialGameState(config), rounds, 1);
    const started = triggerQueuedRound(rolled);
    const completed = completeRound(started, undefined, rounds, { perkTriggerRoll: 1 });

    expect(completed.players[0]?.currentNodeId).toBe("intro");
    expect(completed.queuedRound).toBeNull();
  });

  it("supports loops without crashing", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "loop-a", name: "Loop A", kind: "path" },
        { id: "loop-b", name: "Loop B", kind: "path" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "loop-a", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "loop-a", toNodeId: "loop-b", gateCost: 0, weight: 1 },
        { id: "e3", fromNodeId: "loop-b", toNodeId: "loop-a", gateCost: 0, weight: 1 },
      ],
    });
    const state = rollTurn(createInitialGameState(config), [makeRound("r1")], 3);
    expect(state.players[0]?.currentNodeId).toBe("loop-a");
    expect(state.pendingPathChoice).toBeNull();
  });

  it("starts cum phase immediately when landing on an end node", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "end", gateCost: 0, weight: 1 }],
    });
    config.singlePlayer.cumRoundIds = ["cum-1"];

    const rounds = [makeRound("cum-1", "Cum 1", "Cum")];

    const state = rollTurn(createInitialGameState(config), rounds, 1);
    expect(state.players[0]?.currentNodeId).toBe("end");
    expect(state.sessionPhase).toBe("cum");
    expect(state.queuedRound?.roundId).toBe("cum-1");
  });

  it("finishes immediately when landing on an end node without cum rounds", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [{ id: "e1", fromNodeId: "start", toNodeId: "end", gateCost: 0, weight: 1 }],
    });

    const state = rollTurn(createInitialGameState(config), [makeRound("r1")], 1);
    expect(state.players[0]?.currentNodeId).toBe("end");
    expect(state.sessionPhase).toBe("completed");
    expect(state.completionReason).toBe("finished");
  });

  it("interrupts traversal on a forced-stop round reached through path choice", () => {
    const rounds = [makeRound("round-1")];
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "fork-left", name: "Fork Left", kind: "path" },
        { id: "fork-right", name: "Fork Right", kind: "path" },
        { id: "round-1", name: "Round 1", kind: "round", fixedRoundId: "round-1", forceStop: true },
        { id: "after", name: "After", kind: "path" },
      ],
      edges: [
        { id: "e-left", fromNodeId: "start", toNodeId: "fork-left", gateCost: 0, weight: 1 },
        { id: "e-right", fromNodeId: "start", toNodeId: "fork-right", gateCost: 0, weight: 1 },
        { id: "e-round", fromNodeId: "fork-right", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e-after", fromNodeId: "round-1", toNodeId: "after", gateCost: 0, weight: 1 },
      ],
    });

    const paused = rollTurn(createInitialGameState(config), rounds, 2);
    expect(paused.pendingPathChoice).not.toBeNull();

    const selected = selectPathEdge(paused, "e-right", rounds);
    expect(selected.players[0]?.currentNodeId).toBe("round-1");
    expect(selected.queuedRound?.roundId).toBe("round-1");
    expect(selected.bonusRolls).toBe(0);
  });

  it("does not rely on graph dead ends after completing a round when explicit end nodes exist", () => {
    const config = makeGraphConfig({
      board: [
        { id: "start", name: "Start", kind: "start" },
        { id: "round-1", name: "Round 1", kind: "round", fixedRoundId: "round-1" },
        { id: "end", name: "End", kind: "end" },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "round-1", gateCost: 0, weight: 1 },
        { id: "e2", fromNodeId: "round-1", toNodeId: "end", gateCost: 0, weight: 1 },
      ],
    });
    config.singlePlayer.cumRoundIds = ["cum-1"];

    const rounds = [makeRound("round-1", "Round 1"), makeRound("cum-1", "Cum 1", "Cum")];
    const rolled = rollTurn(createInitialGameState(config), rounds, 1);
    const started = triggerQueuedRound(rolled);
    const completed = completeRound(
      started,
      { intermediaryCount: 0, activeAntiPerkCount: 0 },
      rounds
    );

    expect(completed.sessionPhase).toBe("normal");
    expect(completed.queuedRound).toBeNull();
    expect(completed.activeRound).toBeNull();
  });
});
