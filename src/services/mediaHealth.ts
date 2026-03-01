import { trpc } from "./trpc";

export type MediaHealthStatus = Awaited<ReturnType<typeof trpc.media.getMediaHealth.query>>;
export type MediaHealthReport = NonNullable<MediaHealthStatus["report"]>;
export type MediaHealthIssue = MediaHealthReport["issues"][number];
export type MediaTimeRange = MediaHealthStatus["skipRanges"][number];
/** A round and, optionally, the resource of it to check (default: the one gameplay plays). */
export type MediaHealthTarget = { roundId: string; resourceId?: string };

export const mediaHealth = {
  getStatus: (target: MediaHealthTarget) => trpc.media.getMediaHealth.query(target),
  quickCheck: (target: MediaHealthTarget) => trpc.media.quickCheckMediaHealth.query(target),
  startCheck: (target: MediaHealthTarget) => trpc.media.startMediaHealthCheck.mutate(target),
  cancelCheck: (target: MediaHealthTarget) => trpc.media.cancelMediaHealthCheck.mutate(target),
  getSkipRanges: (videoUri: string) => trpc.media.getMediaSkipRanges.query({ videoUri }),
  /** fileKey comes from getSkipRanges and ties the report to the file version that played. */
  reportPlaybackDamage: (videoUri: string, range: MediaTimeRange, fileKey?: string) =>
    trpc.media.reportPlaybackDamage.mutate({ videoUri, ...range, fileKey }),
};

export function isNotLocalMediaError(error: unknown): boolean {
  return error instanceof Error && /only available for local video files/i.test(error.message);
}
