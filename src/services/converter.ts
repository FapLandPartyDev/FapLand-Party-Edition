import { invalidateInstalledRoundCaches } from "./installedRoundsCache";
import { trpc } from "./trpc";

export type SaveConverterSegmentsInput = {
  hero: {
    name: string;
    author?: string | null;
    description?: string | null;
  };
  source: {
    videoUri: string;
    funscriptUri?: string | null;
    funscriptOffsetMs?: number | null;
    invertFunscript?: boolean;
    sourceRoundId?: string | null;
    sourceRoundIds?: string[] | null;
    removeSourceRound?: boolean;
  };
  allowOverlaps?: boolean;
  segments: Array<{
    startTimeMs: number;
    endTimeMs: number;
    type: "Normal" | "Interjection" | "Cum";
    customName?: string | null;
    excludeFromNumbering?: boolean;
    bpm?: number | null;
    difficulty?: number | null;
    cutRanges?: Array<{
      startTimeMs: number;
      endTimeMs: number;
    }> | null;
  }>;
};

async function refreshAfter<T>(mutation: Promise<T>) {
  const result = await mutation;
  invalidateInstalledRoundCaches();
  return result;
}
export const converter = {
  saveSegments: (input: SaveConverterSegmentsInput) =>
    refreshAfter(trpc.converter.saveSegments.mutate(input)),
  massTrimHeroes: (input: { heroIds: string[]; allowanceMs?: number }) =>
    refreshAfter(trpc.converter.massTrimHeroes.mutate(input)),
};
