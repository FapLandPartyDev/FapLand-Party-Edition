import { evenlySpacedStages, getSourceStages, resizeStages, stageLayout } from "./sourceStages";
import { buildMultiplayerPlaylistSnapshot } from "../services/multiplayer/playlistResolver";
import { describe, expect, it } from "vitest";
import {
  drawHeroQueue,
  drawPlaylistSources,
  getHeroSources,
  planSourceDraw,
  type HeroSource,
} from "./heroSources";
import {
  createDefaultPlaylistConfig,
  toGameConfigFromPlaylist,
  toPortableRoundRef,
} from "./playlistRuntime";
import { ZLinearBoardConfig } from "./playlistSchema";
import type { InstalledRound } from "../services/db";

const rounds = [1, 2, 3, 4, 5].map((difficulty) => ({
  id: String(difficulty),
  name: "Round " + difficulty,
  type: "Normal",
  heroId: "hero",
  hero: { id: "hero", name: "Collection" },
  difficulty,
  resources: [{ phash: null }],
  author: null,
  phash: null,
  installSourceKey: null,
})) as unknown as InstalledRound[];
const source: HeroSource = {
  heroId: "hero",
  heroName: "Collection",
  roundRefs: rounds.map(toPortableRoundRef),
  specific: false,
};
describe("hero source draws", () => {
  it("keeps every field covered when resizing a custom stage layout", () => {
    const stages = evenlySpacedStages(100, 4);
    stages[0].endIndex = 19;
    stages[1].startIndex = 21;
    stages[1].endIndex = 50;
    stages[2].minDifficulty = 2;
    const resized = resizeStages(stages, 200);
    expect(stageLayout(resized).safePointIndices).toEqual([40, 150]);
    expect(resized[2]).toMatchObject({ startIndex: 101, minDifficulty: 2 });
    for (const size of [1, 2, 3, 4, 5, 6, 7, 8, 12, 100, 500]) {
      const layout = stageLayout(resizeStages(stages, size));
      expect(layout.totalIndices).toBe(size);
      expect(getSourceStages(layout)).toEqual(layout.difficultySections);
    }
  });
  it("uses actual board positions for all four stages, leaving every checkpoint empty", () => {
    const layout = stageLayout(evenlySpacedStages(100, 4));
    expect(layout.safePointIndices).toEqual([25, 50, 75]);
    expect(
      layout.difficultySections?.map((s) => [
        s.startIndex,
        s.endIndex,
        s.minDifficulty,
        s.maxDifficulty,
      ])
    ).toEqual([
      [1, 24, 1, 2],
      [26, 49, 2, 3],
      [51, 74, 3, 4],
      [76, 100, 4, 5],
    ]);
    const boardConfig = ZLinearBoardConfig.parse({ ...layout, heroSources: [source] });
    const result = toGameConfigFromPlaylist(
      { ...createDefaultPlaylistConfig(rounds), boardConfig },
      rounds,
      () => 0
    );
    for (const i of [25, 50, 75]) expect(result.board[i].kind).toBe("safePoint");
    for (const stage of getSourceStages(boardConfig)) {
      for (let i = stage.startIndex; i <= stage.endIndex; i++) {
        const d = Number(result.board[i].fixedRoundId);
        expect(d).toBeGreaterThanOrEqual(stage.minDifficulty);
        expect(d).toBeLessThanOrEqual(stage.maxDifficulty);
      }
    }
  });
  it("skips out-of-range sources and exhausts all eligible heroes before repeating", () => {
    const one = { ...source, specific: true, roundRefs: [source.roundRefs[0]] };
    const two = { ...source, specific: true, roundRefs: source.roundRefs.slice(1) };
    const board = ZLinearBoardConfig.parse({
      totalIndices: 7,
      safePointIndices: [4],
      heroSources: [one, two],
      difficultySections: [
        { startIndex: 1, endIndex: 3, minDifficulty: 1, maxDifficulty: 3 },
        { startIndex: 5, endIndex: 7, minDifficulty: 3, maxDifficulty: 5 },
      ],
    });
    const picked = drawPlaylistSources(board, rounds, () => 0)!.previous;
    expect(picked.slice(0, 3)).toEqual(["1", "2", "3"]);
    expect(picked.slice(3, 5)).toEqual(["4", "5"]);
    expect(Number(picked[5])).toBeGreaterThanOrEqual(3);
    board.heroSources = [one];
    expect(() => drawPlaylistSources(board, rounds)).toThrow(/no matching/);
  });
  it("retains explicit stage boundaries without checkpoints and removes old per-hero bounds", () => {
    const board = ZLinearBoardConfig.parse({
      totalIndices: 4,
      safePointIndices: [],
      heroSources: [{ ...source, minDifficulty: 2, maxDifficulty: 2 }],
      difficultySections: [
        { startIndex: 1, endIndex: 2, minDifficulty: 1, maxDifficulty: 1 },
        { startIndex: 3, endIndex: 4, minDifficulty: 5, maxDifficulty: 5 },
      ],
    });
    expect(board.heroSources?.[0]).toEqual(source);
    expect(drawPlaylistSources(board, rounds)?.previous).toEqual(["1", "1", "5", "5"]);
  });
  it("uses each eligible round once per cycle, including duplicate slots and across runs", () => {
    const pool = ["a", "b", "c"];
    const first = drawHeroQueue([pool, pool], 2, () => 0);
    const second = drawHeroQueue([pool, pool], 4, () => 0.99, first);
    expect(first.previous).toEqual(["a", "b"]);
    expect(second.previous[0]).toBe("c");
    expect(second.previous[1]).not.toBe("c");
    expect(new Set(second.previous.slice(1)).size).toBe(3);
  });
  it("changes a fresh run even when the random generator repeats", () => {
    const pools = [["a", "b"]];
    const first = drawHeroQueue(pools, 2, () => 0);
    expect(drawHeroQueue(pools, 2, () => 0, first).previous).toEqual(["b", "a"]);
  });
  it("shares usage across overlapping ranges and protects the next pinned round", () => {
    expect(drawHeroQueue([["a", "b", "c"], ["a"], ["a", "c"]], 3, () => 0).previous).toEqual([
      "b",
      "a",
      "c",
    ]);
  });
  it("respects strict bounds, explicit subsets and disabled random selection", () => {
    const catalog = getHeroSources([
      ...rounds,
      { ...rounds[1], id: "disabled", excludeFromRandom: true },
      { ...rounds[1], id: "unrated", difficulty: null },
      { ...rounds[1], id: "other", type: "Cum" },
    ]);
    const stage = { startIndex: 1, endIndex: 10, minDifficulty: 2, maxDifficulty: 4 };
    const candidates = (entry: HeroSource) => planSourceDraw([stage], [entry], catalog)[0].ids;
    expect(candidates(source)).toEqual(["2", "3", "4"]);
    expect(
      candidates({
        ...source,
        specific: true,
        roundRefs: [source.roundRefs[0], source.roundRefs[2]],
      })
    ).toEqual(["3"]);
    expect(() => drawHeroQueue([[]], 1)).toThrow(/no matching/);
  });
  it("draws once on the multiplayer host and shares a portable fixed queue", () => {
    const board = ZLinearBoardConfig.parse({
      mode: "linear",
      totalIndices: 3,
      difficultySections: [{ startIndex: 1, endIndex: 3, minDifficulty: 2, maxDifficulty: 4 }],
      safePointIndices: [],
      heroSources: [source],
      shuffleDifficultyBandRoundsOnRun: true,
    });
    const config = { ...createDefaultPlaylistConfig(rounds), boardConfig: board };
    const snapshot = buildMultiplayerPlaylistSnapshot(config, rounds);
    expect(snapshot.config.boardConfig).toMatchObject({
      heroSources: undefined,
      shuffleDifficultyBandRoundsOnRun: false,
    });
    expect(config.boardConfig.heroSources).toHaveLength(1);
    const client = (rng: () => number) =>
      toGameConfigFromPlaylist(snapshot.config, rounds, rng).singlePlayer?.normalRoundIdsByIndex;
    expect(client(() => 0)).toEqual(client(() => 0.99));
    expect(new Set(Object.values(client(() => 0)!))).toEqual(new Set(["2", "3", "4"]));
  });
  it("rejects unavailable media rather than widening a source at launch", () => {
    const board = ZLinearBoardConfig.parse({ heroSources: [source] });
    expect(() =>
      drawPlaylistSources(
        board,
        rounds.map((round) => ({ ...round, resources: [] }))
      )
    ).toThrow(/no matching/);
  });
  it("builds a fresh board, skips checkpoints, and keeps pinned positions even with shuffle enabled", () => {
    const board = ZLinearBoardConfig.parse({
      mode: "linear",
      totalIndices: 5,
      difficultySections: [{ startIndex: 1, endIndex: 5, minDifficulty: 2, maxDifficulty: 4 }],
      safePointIndices: [2],
      shuffleDifficultyBandRoundsOnRun: true,
      heroSources: [source, { ...source, specific: true, roundRefs: [source.roundRefs[3]] }],
    });
    const config = { ...createDefaultPlaylistConfig(rounds), boardConfig: board };
    const initial = toGameConfigFromPlaylist(config, rounds, () => 0);
    expect(initial.singlePlayer?.normalRoundIdsByIndex).toEqual({ 1: "2", 3: "4", 4: "3", 5: "4" });
    expect(initial.board[2].kind).toBe("safePoint");
    expect(toGameConfigFromPlaylist(config, rounds, () => 0.99).board[1].fixedRoundId).toBe("3");
    expect(drawPlaylistSources(board, rounds, () => 0)?.previous).toEqual(["2", "4", "3", "4"]);
  });
});
