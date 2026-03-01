export const VIDEO_READ_AHEAD_KEY = "game.videoReadAheadSeconds";
export const DEFAULT_VIDEO_READ_AHEAD_SECONDS = 30;
export const MAX_VIDEO_READ_AHEAD_SECONDS = 120;

export function normalizeVideoReadAhead(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_VIDEO_READ_AHEAD_SECONDS, Math.round(value)))
    : DEFAULT_VIDEO_READ_AHEAD_SECONDS;
}

export const VIDEO_BUFFER_LIMIT_KEY = "game.videoBufferLimitMiB";
export const DEFAULT_VIDEO_BUFFER_MIB = 300;
export const MIN_VIDEO_BUFFER_MIB = 8;
export const MAX_VIDEO_BUFFER_MIB = 1024;

export function normalizeVideoBufferLimit(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(MIN_VIDEO_BUFFER_MIB, Math.min(MAX_VIDEO_BUFFER_MIB, Math.round(value)))
    : DEFAULT_VIDEO_BUFFER_MIB;
}
