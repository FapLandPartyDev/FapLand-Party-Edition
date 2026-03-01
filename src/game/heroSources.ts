import { getSourceStages, type DifficultyStage } from "./sourceStages";
import type { LinearBoardConfig } from "./playlistSchema";
import {
  createPortableRoundRefResolver,
  type PlaylistResolutionRoundLike,
} from "./playlistResolution";
import { groupRoundsByHero } from "../utils/heroGrouping";

export type HeroSource = NonNullable<LinearBoardConfig["heroSources"]>[number];
type SourceRound = PlaylistResolutionRoundLike & {
  heroId?: string | null;
  tags?: string[];
  hero?: { id: string; name: string; author?: string | null; tags?: string[] } | null;
  excludeFromRandom?: boolean | null;
  isDisabled?: boolean;
};

export function getHeroSources(rounds: readonly SourceRound[]) {
  const eligible = rounds.filter(
    (round) =>
      (round.type ?? "Normal") === "Normal" &&
      !round.excludeFromRandom &&
      !round.isDisabled &&
      round.resources.length > 0 &&
      round.difficulty != null &&
      round.difficulty >= 1 &&
      round.difficulty <= 5
  );
  const groups = groupRoundsByHero(eligible);
  const byId = new Map(eligible.map((round) => [round.id, round]));
  const resolver = createPortableRoundRefResolver(eligible);
  function options(source: HeroSource) {
    const local = groups.find((group) => group.heroId === source.heroId);
    if (local) return local.rounds;
    const matches = groups.filter((group) => group.heroName === source.heroName);
    return matches.length === 1 ? matches[0].rounds : [];
  }
  function selected(source: HeroSource) {
    const available = options(source);
    if (!source.specific && available.length) return available;
    return source.roundRefs.flatMap((ref) => {
      const match = (ref.idHint && byId.get(ref.idHint)) || resolver.resolve(ref);
      return match && (!available.length || available.includes(match)) ? [match] : [];
    });
  }
  return { groups, options, selected };
}

export function playableSpaces(total: number, safe: number[]) {
  return total - new Set(safe.filter((index) => index >= 1 && index < total)).size;
}

export function planSourceDraw(
  stages: DifficultyStage[],
  sources: HeroSource[],
  catalog: ReturnType<typeof getHeroSources>
) {
  const selections = sources.map(catalog.selected);
  return stages.map((stage) => {
    const bySource = selections.map((rounds) =>
      rounds
        .filter(
          (r) =>
            r.difficulty != null &&
            r.difficulty >= stage.minDifficulty &&
            r.difficulty <= stage.maxDifficulty
        )
        .map((r) => r.id)
    );
    const ids = [...new Set(bySource.flat())].sort();
    return { stage, ids, bySource };
  });
}

export type SourcePlan = ReturnType<typeof planSourceDraw>;

export function drawSourcePlan(plan: SourcePlan, random = Math.random, history?: DrawHistory) {
  const candidates: string[][] = [];
  const preferences: string[][] = [];
  for (const { stage, ids, bySource } of plan) {
    for (let i = stage.startIndex; i <= stage.endIndex; i++) {
      preferences.push(bySource[candidates.length % bySource.length] ?? []);
      candidates.push(ids);
    }
  }
  return drawHeroQueue(candidates, candidates.length, random, history, preferences);
}

export type DrawHistory = { previous: string[]; remaining: Record<string, string[]> };

// Every draw consumes the round in all overlapping pools. Only refill a pool
// when its next slot needs a round and there are no unused matches left.
export function drawHeroQueue(
  candidates: readonly string[][],
  count: number,
  random = Math.random,
  history?: DrawHistory,
  preferences: readonly string[][] = []
) {
  if (!candidates.length || candidates.some((pool) => !pool.length))
    throw new Error(
      "A playlist source has no matching rounds. Check Sources in Playlist Workshop."
    );
  const pools = new Map<string, Set<string>>();
  const keys = new Map<string[], string>();
  const slots = candidates.map((ids) => {
    const key = keys.get(ids) ?? JSON.stringify(ids);
    keys.set(ids, key);
    if (!pools.has(key)) {
      const saved = history?.remaining[key];
      pools.set(key, new Set(saved ? ids.filter((id) => saved.includes(id)) : ids));
    }
    return pools.get(key)!;
  });
  const result: string[] = [];
  let same = true;
  for (let i = 0; i < count; i++) {
    const index = i % slots.length;
    const pool = slots[index];
    if (!pool.size) candidates[index].forEach((id) => pool.add(id));
    // Prefer the scheduled source, falling back to unused matches from the same stage.
    const preferred = preferences[i]?.filter((id) => pool.has(id));
    let choices = preferred?.length ? preferred : [...pool];
    const avoid = (id?: string) => {
      if (id && choices.length > 1) choices = choices.filter((choice) => choice !== id);
    };
    const next = preferences[i + 1] ?? candidates[(i + 1) % slots.length];
    if (i + 1 < count && next.length === 1) avoid(next[0]);
    if (same) avoid(history?.previous[i]);
    avoid(result.at(-1) ?? history?.previous.at(-1));
    const id = choices[Math.floor(random() * choices.length)];
    same &&= id === history?.previous[i];
    result.push(id);
    for (const remaining of pools.values()) remaining.delete(id);
  }
  return {
    previous: result,
    remaining: Object.fromEntries([...pools].map(([key, pool]) => [key, [...pool]])),
  };
}

export function drawPlaylistSources(
  board: LinearBoardConfig,
  rounds: readonly SourceRound[],
  random = Math.random,
  history?: DrawHistory
) {
  if (!board.heroSources) return;
  const catalog = getHeroSources(rounds);
  return drawSourcePlan(
    planSourceDraw(getSourceStages(board), board.heroSources, catalog),
    random,
    history
  );
}
