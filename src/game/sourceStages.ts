import type { LinearBoardConfig } from "./playlistSchema";

export type DifficultyStage = NonNullable<LinearBoardConfig["difficultySections"]>[number];
export type StageLayout = Pick<
  LinearBoardConfig,
  "totalIndices" | "safePointIndices" | "difficultySections"
>;

function progressiveBounds(index: number, count: number) {
  if (count === 1) return { minDifficulty: 1, maxDifficulty: 5 };
  const minDifficulty = 1 + Math.round((3 * index) / (count - 1));
  return { minDifficulty, maxDifficulty: minDifficulty + 1 };
}

// Board positions are one-based. A checkpoint occupies a field but never draws a round.
export function getSourceStages({
  totalIndices,
  safePointIndices,
  difficultySections = [],
}: StageLayout): DifficultyStage[] {
  const safe = new Set(safePointIndices.filter((i) => i >= 1 && i < totalIndices));
  const result: DifficultyStage[] = [];
  let previous: DifficultyStage | undefined;
  for (let index = 1; index <= totalIndices; index++) {
    if (safe.has(index)) continue;
    const configured = difficultySections.find((s) => s.startIndex <= index && index <= s.endIndex);
    const last = result.at(-1);
    if (last && last.endIndex === index - 1 && previous === configured) {
      last.endIndex = index;
    } else {
      result.push({
        startIndex: index,
        endIndex: index,
        minDifficulty: configured?.minDifficulty ?? 0,
        maxDifficulty: configured?.maxDifficulty ?? 0,
      });
    }
    previous = configured;
  }
  return result.map((stage, i) =>
    stage.minDifficulty ? stage : { ...stage, ...progressiveBounds(i, result.length) }
  );
}

export function evenlySpacedStages(total: number, count: number): DifficultyStage[] {
  const size = Math.max(1, Math.min(count, Math.ceil(total / 2)));
  let startIndex = 1;
  return Array.from({ length: size }, (_, i) => {
    const boundary = Math.max(2 * (i + 1), Math.floor(((i + 1) * total) / size));
    const stage = {
      startIndex,
      endIndex: i === size - 1 ? total : boundary - 1,
      ...progressiveBounds(i, size),
    };
    startIndex = boundary + 1;
    return stage;
  });
}

// Scale the existing boundaries, preserving checkpoint switches and custom difficulty.
export function resizeStages(stages: DifficultyStage[], total: number) {
  const layout = stageLayout(stages);
  const minimum = stages.length + layout.safePointIndices.length;
  if (total < minimum) return evenlySpacedStages(total, stages.length);
  let startIndex = stages[0].startIndex;
  let reserved = minimum - startIndex;
  return stages.map((stage, i) => {
    const next = stages[i + 1];
    const gap = next ? next.startIndex - stage.endIndex - 1 : 0;
    const scaled = Math.round(((stage.endIndex + gap) * total) / layout.totalIndices) - gap;
    const endIndex = Math.max(startIndex, Math.min(scaled, total - reserved));
    const resized = { ...stage, startIndex, endIndex };
    startIndex = endIndex + gap + 1;
    reserved -= gap + 1;
    return resized;
  });
}

export function stageLayout(stages: DifficultyStage[]): StageLayout {
  const safePointIndices: number[] = [];
  let next = 1;
  for (const stage of stages) {
    while (next < stage.startIndex) safePointIndices.push(next++);
    next = stage.endIndex + 1;
  }
  return {
    totalIndices: stages[stages.length - 1].endIndex,
    safePointIndices,
    difficultySections: stages,
  };
}

// Both halves inherit the original bounds so splitting a valid stage stays playable.
export function splitStage(stages: DifficultyStage[], index: number, checkpoint = true) {
  const stage = stages[index];
  if (stage.startIndex === stage.endIndex) return stages;
  const gap = Number(checkpoint && stage.endIndex - stage.startIndex >= 2);
  const endIndex = Math.floor((stage.startIndex + stage.endIndex - gap) / 2);
  return [
    ...stages.slice(0, index),
    { ...stage, endIndex },
    { ...stage, startIndex: endIndex + gap + 1 },
    ...stages.slice(index + 1),
  ];
}

export function removeStage(stages: DifficultyStage[], index: number) {
  if (stages.length === 1) return stages;
  const result = stages.slice();
  const [removed] = result.splice(index, 1);
  if (index === 0) result[0] = { ...result[0], startIndex: removed.startIndex };
  else result[index - 1] = { ...result[index - 1], endIndex: removed.endIndex };
  return result;
}

export function changeStageCount(stages: DifficultyStage[], count: number) {
  const result = stages.slice();
  if (count < stages.length) {
    const keep = Math.max(1, count);
    result.length = keep;
    result[keep - 1] = { ...result[keep - 1], endIndex: stages[stages.length - 1].endIndex };
    return result;
  }
  let current = stages;
  let playable = stages.reduce((sum, s) => sum + s.endIndex - s.startIndex + 1, 0);
  while (current.length < count && current.length < playable) {
    const longest = current.reduce(
      (best, s, i) =>
        s.endIndex - s.startIndex >= current[best].endIndex - current[best].startIndex ? i : best,
      0
    );
    const stage = current[longest];
    const checkpoint = playable > count && stage.endIndex - stage.startIndex >= 2;
    current = splitStage(current, longest, checkpoint);
    if (checkpoint) playable--;
  }
  return current;
}

// Checkpoints separate slots. Move each stage's playable length and bounds together.
export function moveStage(stages: DifficultyStage[], from: number, to: number) {
  if (from === to || !stages[from] || !stages[to]) return stages;
  const ordered = stages.slice();
  ordered.splice(to, 0, ...ordered.splice(from, 1));
  let endIndex = 0;
  return ordered.map((stage, i) => {
    const startIndex = endIndex + stages[i].startIndex - (stages[i - 1]?.endIndex ?? 0);
    endIndex = startIndex + stage.endIndex - stage.startIndex;
    return { ...stage, startIndex, endIndex };
  });
}
