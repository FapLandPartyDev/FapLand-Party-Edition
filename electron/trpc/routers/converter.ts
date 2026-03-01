import { TRPCError } from "@trpc/server";
import * as z from "zod";
import { saveConvertedRounds } from "../../services/converter";
import { massTrimHeroes } from "../../services/converterMassTrim";
import { publicProcedure, router } from "../trpc";
import {
  ZInspectFrames,
  ZInspectFunscript,
  ZAutoDetect,
  inspectVideoFrames,
  inspectFunscript,
  autoDetectRounds,
} from "../../services/converterInspection";

const ZRoundType = z.enum(["Normal", "Interjection", "Cum"]);
const ZRoundCutRange = z.object({
  startTimeMs: z.number().int().nonnegative(),
  endTimeMs: z.number().int().nonnegative(),
});

export const converterRouter = router({
  inspectFrames: publicProcedure
    .input(ZInspectFrames)
    .query(({ input }) => inspectVideoFrames(input)),
  inspectFunscript: publicProcedure
    .input(ZInspectFunscript)
    .query(({ input }) => inspectFunscript(input)),
  autoDetect: publicProcedure.input(ZAutoDetect).query(({ input }) => autoDetectRounds(input)),
  massTrimHeroes: publicProcedure
    .input(
      z.object({
        heroIds: z.array(z.string().trim().min(1)).min(1).max(200),
        allowanceMs: z.number().int().min(0).optional(),
      })
    )
    .mutation(async ({ input }) => {
      try {
        return await massTrimHeroes(input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Failed to mass trim heroes.",
        });
      }
    }),

  saveSegments: publicProcedure
    .input(
      z.object({
        hero: z.object({
          name: z.string().trim().min(1),
          author: z.string().optional().nullable(),
          description: z.string().optional().nullable(),
        }),
        source: z.object({
          videoUri: z.string().trim().min(1),
          funscriptUri: z.string().optional().nullable(),
          funscriptOffsetMs: z.number().int().min(-2000).max(2000).nullish(),
          invertFunscript: z.boolean().optional(),
          sourceRoundId: z.string().trim().min(1).optional().nullable(),
          sourceRoundIds: z.array(z.string().trim().min(1)).optional().nullable(),
          removeSourceRound: z.boolean().optional(),
        }),
        allowOverlaps: z.boolean().optional(),
        segments: z
          .array(
            z.object({
              startTimeMs: z.number().finite(),
              endTimeMs: z.number().finite(),
              type: ZRoundType,
              customName: z.string().optional().nullable(),
              excludeFromNumbering: z.boolean().optional(),
              bpm: z.number().finite().min(1).max(400).optional().nullable(),
              difficulty: z.number().int().min(1).max(5).optional().nullable(),
              cutRanges: z.array(ZRoundCutRange).optional().nullable(),
            })
          )
          .min(1),
      })
    )
    .mutation(async ({ input }) => {
      try {
        return await saveConvertedRounds(input);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Failed to save converted rounds.",
        });
      }
    }),
});
