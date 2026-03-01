import { TRPCError } from "@trpc/server";
import * as z from "zod";
import {
  cancelMediaHealthInspection,
  getMediaHealthStatus,
  getSkipRangesForPlayback,
  inspectMediaHealthQuick,
  recordPlaybackDamage,
  resolveMediaHealthPath,
  startMediaHealthInspection,
} from "../../services/mediaHealth";
import { fromLocalMediaUri } from "../../services/localMedia";
import { resolvePlayableVideoUri } from "../../services/playableVideo";
import { getDb } from "../../services/db";
import { resource, round } from "../../services/db/schema";
import { eq } from "drizzle-orm";
import { publicProcedure, router } from "../trpc";

const videoUriInput = z.object({ videoUri: z.string().trim().min(1) });
// Health checks name an installed round, so a renderer cannot point FFmpeg at arbitrary files.
const healthTargetInput = z.object({
  roundId: z.string().trim().min(1),
  resourceId: z.string().trim().min(1).optional(),
});

// The resource the caller shows (it must belong to the round), else the one gameplay plays
// (the first enabled), so the check covers the file the player opens.
async function resolveRoundVideoUri(roundId: string, resourceId?: string): Promise<string> {
  const entry = await getDb().query.round.findFirst({
    where: eq(round.id, roundId),
    with: { resources: true },
  });
  const primary = resourceId
    ? entry?.resources.find((candidate) => candidate.id === resourceId)
    : (entry?.resources.find((candidate) => !candidate.disabled) ?? entry?.resources[0]);
  if (!primary) {
    throw new TRPCError({ code: "NOT_FOUND", message: "This round has no video." });
  }
  return primary.videoUri;
}

async function toHealthPath(input: { roundId: string; resourceId?: string }): Promise<string> {
  const videoUri = await resolveRoundVideoUri(input.roundId, input.resourceId);
  try {
    return resolveMediaHealthPath(videoUri);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof Error ? error.message : "Not a local video file.",
    });
  }
}

export const mediaRouter = router({
  resolvePlayableVideoUri: publicProcedure
    .input(
      z.object({
        videoUri: z.string().trim().min(1),
      })
    )
    .query(async ({ input }) => {
      try {
        return await resolvePlayableVideoUri(input.videoUri);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            error instanceof Error ? error.message : "Failed to resolve a playable video URI.",
        });
      }
    }),

  getMediaHealth: publicProcedure
    .input(healthTargetInput)
    .query(async ({ input }) => getMediaHealthStatus(await toHealthPath(input))),

  quickCheckMediaHealth: publicProcedure
    .input(healthTargetInput)
    .query(async ({ input }) => inspectMediaHealthQuick(await toHealthPath(input))),

  startMediaHealthCheck: publicProcedure
    .input(healthTargetInput)
    .mutation(async ({ input }) => startMediaHealthInspection(await toHealthPath(input))),

  cancelMediaHealthCheck: publicProcedure
    .input(healthTargetInput)
    .mutation(async ({ input }) => cancelMediaHealthInspection(await toHealthPath(input))),

  // The player asks for these at the start of every round; non-local media has none.
  getMediaSkipRanges: publicProcedure.input(videoUriInput).query(async ({ input }) => {
    const none = { ranges: [], fileKey: null };
    if (!fromLocalMediaUri(input.videoUri)) return none;
    try {
      return await getSkipRangesForPlayback(resolveMediaHealthPath(input.videoUri));
    } catch {
      return none;
    }
  }),

  reportPlaybackDamage: publicProcedure
    .input(
      videoUriInput.extend({
        startSec: z.number().finite().min(0),
        endSec: z.number().finite().min(0),
        /** From getMediaSkipRanges; reports about an older version of the file are dropped. */
        fileKey: z.string().max(64).optional(),
      })
    )
    .mutation(async ({ input }) => {
      if (!fromLocalMediaUri(input.videoUri)) return { recorded: false };
      // Only the video of an installed round can be marked; a renderer cannot attach skips
      // to arbitrary files.
      const owned = await getDb().query.resource.findFirst({
        where: eq(resource.videoUri, input.videoUri),
        columns: { id: true },
      });
      if (!owned) return { recorded: false };
      await recordPlaybackDamage(
        resolveMediaHealthPath(input.videoUri),
        { startSec: input.startSec, endSec: input.endSec },
        input.fileKey
      );
      return { recorded: true };
    }),
});
