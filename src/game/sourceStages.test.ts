import { describe, expect, it } from "vitest";
import {
  changeStageCount,
  evenlySpacedStages,
  getSourceStages,
  moveStage,
  removeStage,
  splitStage,
  stageLayout,
} from "./sourceStages";

describe("editing difficulty stages", () => {
  it("moves stage lengths and bounds together, preserving optional checkpoints", () => {
    const stages = evenlySpacedStages(100, 4);
    stages[1].endIndex = 50;
    const moved = moveStage(stages, 3, 0);
    expect(moved.map((s) => s.minDifficulty)).toEqual([4, 1, 2, 3]);
    expect(moved.map((s) => s.endIndex - s.startIndex + 1)).toEqual([25, 24, 25, 24]);
    expect(stageLayout(moved).safePointIndices).toEqual([26, 76]);
    expect(moveStage(moved, 0, 3)).toEqual(stages);
    expect(getSourceStages(stageLayout(moved))).toEqual(moved);
  });

  it("merges the first or middle stage without moving unrelated checkpoints", () => {
    const stages = evenlySpacedStages(100, 4);
    expect(removeStage(stages, 0)).toEqual([{ ...stages[1], startIndex: 1 }, ...stages.slice(2)]);
    expect(removeStage(stages, 2)).toEqual([stages[0], { ...stages[1], endIndex: 74 }, stages[3]]);
    expect(stageLayout(removeStage(stages, 2)).safePointIndices).toEqual([25, 75]);
  });

  it("preserves custom bounds and supports adjacent stages on a small board", () => {
    const stages = evenlySpacedStages(6, 2);
    stages[0].maxDifficulty = 5;
    const expanded = changeStageCount(stages, 5);
    expect(expanded).toHaveLength(5);
    expect(stageLayout(expanded).safePointIndices).toEqual([3]);
    expect(getSourceStages(stageLayout(expanded))).toEqual(expanded);
    expect(changeStageCount(expanded, 1)).toEqual([{ ...stages[0], endIndex: 6 }]);
    expect(splitStage(expanded, 0)).toEqual(expanded);
    expect(removeStage([stages[0]], 0)).toEqual([stages[0]]);
  });
});
