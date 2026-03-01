import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { debugLog } from "./debugLogging";
import { fromLocalMediaUri, resolveExistingLocalMediaPath } from "./localMedia";
import { resolvePhashBinaries } from "./phash/binaries";
import { isChromiumPlayableStream } from "./playableVideo";
import { resolveDefaultStoragePath } from "./storagePaths";

// The file health service answers "why won't this video play?" in terms a player can act
// on. Damaged files are common: an interrupted download leaves a file whose index is
// missing or whose end is cut off, and a torrent client pre-allocates files, so pieces
// that never arrived read back as zeros. Chromium stops playback for good at the first
// undecodable packet.
//
// Nothing here writes to or copies the video. The fix is a "damage map": a short list of
// time ranges the player jumps over while it plays (see damagedMediaSkip.ts in the
// renderer). It is filled by a full check here and by every skip the player makes, and it
// is kept in a small JSON file so the patch still applies after a restart. An entry is
// tied to the file's size and modification time, so replacing the file drops it.

export type MediaHealthVerdict =
  "healthy" | "needs_conversion" | "damaged" | "unplayable" | "missing";

export type MediaHealthIssueCode =
  | "missing"
  | "empty_file"
  | "index_missing"
  | "unreadable"
  | "no_video_stream"
  | "needs_conversion"
  | "damaged_sections"
  | "empty_sections"
  | "ends_early"
  | "playback_damage";

export type MediaTimeRange = { startSec: number; endSec: number };

export type MediaHealthIssue = {
  code: MediaHealthIssueCode;
  severity: "info" | "warning" | "error";
  ranges?: MediaTimeRange[];
  /** For ends_early: where decodable content stops. */
  atSec?: number;
  /** Raw tool output, kept short, for the technical details view. */
  detail?: string;
};

export type MediaHealthReport = {
  filePath: string;
  checkedAt: string;
  deep: boolean;
  verdict: MediaHealthVerdict;
  sizeBytes: number | null;
  durationSec: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  issues: MediaHealthIssue[];
};

export type MediaHealthJob = {
  state: "running" | "done" | "error" | "cancelled";
  /** 0..1, or null while the duration is unknown. */
  progress: number | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
};

export type MediaHealthStatus = {
  filePath: string;
  report: MediaHealthReport | null;
  inspectJob: MediaHealthJob | null;
  /** Ranges the player skips while playing this exact file. */
  skipRanges: MediaTimeRange[];
};

type ProbeInfo = {
  durationSec: number | null;
  /** Where the file's timestamps start; decoded frame times are shifted to start at 0. */
  formatStartSec: number;
  /** The video track the decode scan reads (cover art excluded). */
  videoStreamIndex: number | null;
  /** The video stream's own length; Matroska files often leave it out. */
  videoEndSec: number | null;
  videoCodec: string | null;
  videoPixFmt: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
};

type JobEntry = MediaHealthJob & {
  child: ChildProcess | null;
  /** Set once results are being saved; a cancel after that point no longer applies. */
  saving?: boolean;
};

type FileIdentity = { size: number; mtimeMs: number };

type DamageMapEntry = {
  sizeBytes: number;
  modifiedMs: number;
  ranges: MediaTimeRange[];
  updatedAt: string;
};

type DamageMapFile = { version: 1; entries: Record<string, DamageMapEntry> };

const DAMAGE_MAP_FILE_NAME = "media-damage-map.json";
const MAX_DAMAGE_MAP_ENTRIES = 500;
const MAX_RANGES_PER_FILE = 200;
const ZERO_SCAN_CHUNK_BYTES = 256 * 1024;
const ZERO_RANGE_MIN_BYTES = 1024 * 1024;
const DAMAGE_MERGE_GAP_SEC = 3;
const ENDS_EARLY_TOLERANCE_SEC = 2;
/** Without decode errors, the video must stop this many usual frame gaps before its end. */
const ENDS_EARLY_FRAME_INTERVALS = 10;
const ENDS_EARLY_WITHOUT_ERRORS_MIN_SEC = 5;
const MAX_DETAIL_CHARS = 600;
const MAX_PLAYBACK_SKIP_SEC = 30;
/** A single bad frame is usually concealed by the decoder and plays fine. */
const MIN_DAMAGED_SPOTS_PER_RANGE = 2;
/** Bad spots this close together count as one damaged stretch. */
const DAMAGE_SPOT_CLUSTER_SEC = 1;
/** Longer than a couple of frames at any common frame rate. */
const MIN_DAMAGE_GAP_SEC = 0.2;
/** Frame-time jumps longer than this, right after decode errors, count as a lost stretch. */
const FRAME_JUMP_AFTER_ERROR_SEC = 1;
const RECENT_ERROR_WINDOW_SEC = 2;
/**
 * FFmpeg reads ahead of the decoder, so a read error can be logged this many frames before
 * the last good frame; at a low frame rate that is longer than RECENT_ERROR_WINDOW_SEC.
 */
const RECENT_ERROR_WINDOW_FRAMES = 32;
/**
 * A jump counts only if it also stands out from the video's own frame rhythm; in a slideshow
 * every frame is more than FRAME_JUMP_AFTER_ERROR_SEC apart.
 */
const FRAME_JUMP_INTERVALS = 3;

// A report describes one version of a file; it is dropped once the file changes.
const reportsByPath = new Map<
  string,
  { report: MediaHealthReport; identity: FileIdentity | null }
>();
const inspectJobsByPath = new Map<string, JobEntry>();
let damageMapLoad: Promise<DamageMapFile> | null = null;
let damageMapQueue: Promise<void> = Promise.resolve();
let damageMapPathOverride: string | null = null;

export function __resetMediaHealthForTests(damageMapPath?: string): void {
  reportsByPath.clear();
  inspectJobsByPath.clear();
  damageMapLoad = null;
  damageMapQueue = Promise.resolve();
  damageMapPathOverride = damageMapPath ?? null;
}

export function resolveMediaHealthPath(videoUri: string): string {
  const localPath = fromLocalMediaUri(videoUri);
  if (!localPath) {
    throw new Error("File health checks are only available for local video files.");
  }
  return path.normalize(resolveExistingLocalMediaPath(localPath));
}

function truncateDetail(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  return trimmed.length > MAX_DETAIL_CHARS ? `${trimmed.slice(0, MAX_DETAIL_CHARS)}…` : trimmed;
}

/** Merges ranges that overlap or sit within `gapSec` of each other. */
export function mergeTimeRanges(
  ranges: MediaTimeRange[],
  gapSec = DAMAGE_MERGE_GAP_SEC
): MediaTimeRange[] {
  const sorted = ranges
    .filter(
      (range) =>
        Number.isFinite(range.startSec) &&
        Number.isFinite(range.endSec) &&
        range.endSec >= range.startSec
    )
    .map((range) => ({ startSec: Math.max(0, range.startSec), endSec: range.endSec }))
    .sort((a, b) => a.startSec - b.startSec);
  const merged: MediaTimeRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.startSec - last.endSec <= gapSec) {
      last.endSec = Math.max(last.endSec, range.endSec);
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

/**
 * Turns decode gaps (last good frame → next good frame, with errors in between) into ranges
 * a player can jump over. One bad frame is usually concealed and plays fine, so a range
 * counts only if it lost more than a frame or two, or holds several separate bad spots.
 */
export function damageGapsToRanges(gaps: MediaTimeRange[]): MediaTimeRange[] {
  // Group spots that sit right next to each other first; two isolated glitches seconds apart
  // are each concealed and play fine, so they must not add up to one skip.
  const sorted = [...gaps].sort((a, b) => a.startSec - b.startSec);
  const clusters: Array<{ range: MediaTimeRange; spots: number; longest: number }> = [];
  for (const gap of sorted) {
    const length = gap.endSec - gap.startSec;
    const last = clusters.at(-1);
    if (last && gap.startSec - last.range.endSec <= DAMAGE_SPOT_CLUSTER_SEC) {
      last.range.endSec = Math.max(last.range.endSec, gap.endSec);
      last.spots += 1;
      last.longest = Math.max(last.longest, length);
    } else {
      clusters.push({ range: { ...gap }, spots: 1, longest: length });
    }
  }
  return mergeTimeRanges(
    clusters
      .filter(
        (cluster) =>
          cluster.spots >= MIN_DAMAGED_SPOTS_PER_RANGE || cluster.longest >= MIN_DAMAGE_GAP_SEC
      )
      .map(({ range }) => ({
        startSec: Math.floor(range.startSec),
        endSec: Math.ceil(range.endSec),
      }))
  );
}

export function byteRangesToTimeRanges(
  byteRanges: Array<{ start: number; end: number }>,
  totalBytes: number,
  durationSec: number | null
): MediaTimeRange[] {
  if (!durationSec || totalBytes <= 0) return [];
  return byteRanges.map((range) => ({
    startSec: Math.max(0, Math.floor((range.start / totalBytes) * durationSec)),
    endSec: Math.min(Math.ceil(durationSec), Math.ceil((range.end / totalBytes) * durationSec)),
  }));
}

// ─── Damage map persistence ───────────────────────────────────────────────────

function resolveDamageMapPath(): string {
  if (damageMapPathOverride) return damageMapPathOverride;
  try {
    return resolveDefaultStoragePath(DAMAGE_MAP_FILE_NAME);
  } catch {
    return path.join(os.tmpdir(), "f-land", DAMAGE_MAP_FILE_NAME);
  }
}

function loadDamageMap(): Promise<DamageMapFile> {
  // One shared load, so concurrent first callers mutate the same object.
  damageMapLoad ??= (async () => {
    try {
      const parsed = JSON.parse(await fs.readFile(resolveDamageMapPath(), "utf8")) as DamageMapFile;
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === "object") {
        return parsed;
      }
    } catch {
      // Missing or unreadable: start empty.
    }
    return { version: 1, entries: {} } satisfies DamageMapFile;
  })();
  return damageMapLoad;
}

/** Runs load → change → save strictly one at a time, so no update overwrites another. */
function mutateDamageMap(change: (map: DamageMapFile) => boolean): Promise<void> {
  const filePath = resolveDamageMapPath();
  damageMapQueue = damageMapQueue
    .catch(() => {})
    .then(async () => {
      const map = await loadDamageMap();
      if (!change(map)) return;
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      await fs.writeFile(tempPath, JSON.stringify(map), "utf8");
      await fs.rename(tempPath, filePath);
    })
    .catch((error) => {
      debugLog.warn("mediaHealth", "Failed to save the media damage map", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  return damageMapQueue;
}

async function statFile(filePath: string): Promise<FileIdentity | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() ? { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) } : null;
  } catch {
    return null;
  }
}

function sameIdentity(a: FileIdentity | null, b: FileIdentity | null): boolean {
  return Boolean(a && b && a.size === b.size && a.mtimeMs === b.mtimeMs);
}

/** Ranges to skip for this exact version of the file. */
export async function getSkipRanges(filePath: string): Promise<MediaTimeRange[]> {
  return (await getSkipRangesForPlayback(filePath)).ranges;
}

function toFileKey(identity: FileIdentity): string {
  return `${identity.size}:${identity.mtimeMs}`;
}

/**
 * The ranges plus a key for the file version they belong to. The player sends the key back
 * with damage it runs into, so errors from a file replaced since are not pinned on the new one.
 */
export async function getSkipRangesForPlayback(
  filePath: string
): Promise<{ ranges: MediaTimeRange[]; fileKey: string | null }> {
  const stat = await statFile(filePath);
  if (!stat) return { ranges: [], fileKey: null };
  await damageMapQueue.catch(() => {});
  const entry = (await loadDamageMap()).entries[filePath];
  const fileKey = toFileKey(stat);
  if (!entry || entry.sizeBytes !== stat.size || entry.modifiedMs !== stat.mtimeMs) {
    return { ranges: [], fileKey };
  }
  return { ranges: entry.ranges.map((range) => ({ ...range })), fileKey };
}

/**
 * Adds ranges for the file version `identity` describes. If the file has changed since
 * (e.g. it was replaced by a fresh download while a check ran), the ranges are dropped.
 */
async function addSkipRanges(
  filePath: string,
  ranges: MediaTimeRange[],
  identity: FileIdentity,
  options?: { replace?: boolean; job?: JobEntry }
): Promise<void> {
  const replace = options?.replace ?? false;
  if (ranges.length === 0 && !replace) return;
  if (!sameIdentity(await statFile(filePath), identity)) return;
  await mutateDamageMap((map) => {
    // A check cancelled while this write waited its turn must not change the map. Once the
    // map is changed, the check can no longer be cancelled; with nothing to change it still can.
    if (options?.job?.state === "cancelled") return false;
    const markSaving = () => {
      if (options?.job) options.job.saving = true;
    };
    const existing = map.entries[filePath];
    if (replace && ranges.length === 0) {
      if (!existing) return false;
      markSaving();
      delete map.entries[filePath];
      return true;
    }
    const sameFile =
      !replace &&
      existing &&
      existing.sizeBytes === identity.size &&
      existing.modifiedMs === identity.mtimeMs;
    const merged = mergeTimeRanges([...(sameFile ? existing.ranges : []), ...ranges], 1).slice(
      0,
      MAX_RANGES_PER_FILE
    );
    markSaving();
    delete map.entries[filePath];
    map.entries[filePath] = {
      sizeBytes: identity.size,
      modifiedMs: identity.mtimeMs,
      ranges: merged,
      updatedAt: new Date().toISOString(),
    };
    const keys = Object.keys(map.entries);
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DAMAGE_MAP_ENTRIES))) {
      delete map.entries[key];
    }
    return true;
  });
}

/** Called by the player each time it had to jump over a spot it could not decode. */
export async function recordPlaybackDamage(
  filePath: string,
  range: MediaTimeRange,
  expectedFileKey: string | undefined
): Promise<void> {
  if (!Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) return;
  if (range.endSec <= range.startSec || range.startSec < 0) return;
  // The player sends a long skipped stretch in pieces (splitForReport); a single report
  // longer than this is not one the player makes.
  if (range.endSec - range.startSec > MAX_PLAYBACK_SKIP_SEC) return;
  const identity = await statFile(filePath);
  if (!identity) return;
  // Replaced since the player opened it: the error came from the old bytes, not this file.
  // Without a key the version that played is unknown, so the report is not trusted either.
  if (expectedFileKey !== toFileKey(identity)) return;
  await addSkipRanges(filePath, [range], identity);
  // A cached "healthy" verdict no longer matches what playback just found.
  reportsByPath.delete(filePath);
}

// ─── Inspection ───────────────────────────────────────────────────────────────

/**
 * A command that could not run to the end (it did not start, or was killed by a signal or
 * its timeout), as opposed to one that read the file and exited with an error.
 */
class CommandStoppedError extends Error {}

/**
 * The operating system failed to read the file (a failing disk, a dropped network share).
 * FFmpeg may still exit normally with what it read so far, which is not the whole file; a
 * damaged file itself never produces this wording. Only FFmpeg's own messages match (a whole
 * "Read error…" message after its "[module] " prefix, or an EIO description ending the line),
 * not a file name or title that merely contains the words.
 */
const STORAGE_READ_ERROR =
  /(?:^|\] )(?:Read error(?:\.| at pos\. \d+.*)?|URL read error: .*)$|: Input\/output error\.?$/m;
/** FFmpeg output without the file paths among the given arguments, line endings normalized. */
function withoutArgs(text: string, args: readonly string[]): string {
  let result = text;
  for (const arg of args) {
    if (path.isAbsolute(arg)) result = result.split(arg).join("");
  }
  return result.replace(/\r/g, "");
}

class StorageReadError extends CommandStoppedError {
  constructor() {
    super("The video could not be read from its drive. Check the drive or share and try again.");
  }
}

/** Runs a command as the job's child, so cancelling or quitting stops it too. */
function runJobCommand(
  job: JobEntry,
  command: string,
  args: string[],
  timeoutMs: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (job.state === "cancelled") {
      reject(new MediaHealthCancelledError());
      return;
    }
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    job.child = child;
    const stdout: Buffer[] = [];
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    // Every message is checked for a drive read error (the tail kept for error text may
    // start mid-message); with the paths taken out, a file name cannot pass for one.
    let fullStderr = "";
    // A character (e.g. of a non-ASCII path) may be split between chunks.
    const stderrDecoder = new StringDecoder("utf8");
    child.stderr.on("data", (chunk: Buffer) => {
      const text = stderrDecoder.write(chunk);
      stderr = (stderr + text).slice(-4000);
      if (fullStderr.length < 1_000_000) fullStderr += text;
    });
    const readFailed = () => STORAGE_READ_ERROR.test(withoutArgs(fullStderr, args));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new CommandStoppedError(`${path.basename(command)} could not run: ${error.message}`));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (job.child === child) job.child = null;
      if (job.state === "cancelled") reject(new MediaHealthCancelledError());
      else if (readFailed()) reject(new StorageReadError());
      else if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      // A crash (a Windows NTSTATUS code such as 0xC0000005) is not an answer about the file.
      else if (signal !== null || code === null || code < 0 || code > 255) {
        reject(
          new CommandStoppedError(
            `${path.basename(command)} stopped unexpectedly (${signal ?? code})`
          )
        );
      } else reject(new Error(stderr.trim() || `${path.basename(command)} exited with ${code}`));
    });
  });
}

async function probeMedia(
  ffprobePath: string,
  filePath: string,
  job: JobEntry
): Promise<{ info: ProbeInfo } | { error: string }> {
  try {
    const stdout = await runJobCommand(
      job,
      ffprobePath,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration,start_time:stream=index,codec_type,codec_name,pix_fmt,start_time,duration:stream_disposition=attached_pic",
        "-of",
        "json",
        // After -i, a path that starts with "-" can never be read as an option.
        "-i",
        filePath,
      ],
      60_000
    );
    const payload = JSON.parse(stdout) as {
      format?: { duration?: string | number; start_time?: string | number };
      streams?: Array<{
        index?: number;
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        start_time?: string | number;
        duration?: string | number;
        disposition?: { attached_pic?: number };
      }>;
    };
    const streams = payload.streams ?? [];
    // Cover art is stored as a one-picture video stream; it is not the video.
    const video = streams.find(
      (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1
    );
    const audio = streams.find((stream) => stream.codec_type === "audio");
    const toSeconds = (value: unknown) => {
      const seconds = Number(value);
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    };
    const videoDurationSec = toSeconds(video?.duration);
    // FFmpeg shifts decoded timestamps to start at the file start, so a video track that
    // begins later (e.g. after an audio intro) ends at its offset plus its own length.
    const startOf = (value: unknown) => {
      const seconds = Number(value);
      return Number.isFinite(seconds) ? seconds : 0;
    };
    const videoOffsetSec = Math.max(
      0,
      startOf(video?.start_time) - startOf(payload.format?.start_time)
    );
    return {
      info: {
        durationSec: toSeconds(payload.format?.duration),
        formatStartSec: startOf(payload.format?.start_time),
        videoStreamIndex: typeof video?.index === "number" ? video.index : null,
        videoEndSec: videoDurationSec === null ? null : videoOffsetSec + videoDurationSec,
        videoCodec: video?.codec_name?.toLowerCase() ?? null,
        videoPixFmt: video?.pix_fmt?.toLowerCase() ?? null,
        audioCodec: audio?.codec_name?.toLowerCase() ?? null,
        hasVideo: Boolean(video),
        hasAudio: Boolean(audio),
      },
    };
  } catch (error) {
    // A stopped probe says nothing about the file; only a real read error makes it unreadable.
    if (error instanceof MediaHealthCancelledError || error instanceof CommandStoppedError) {
      throw error;
    }
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Finds runs of zero bytes, which is what a never-downloaded part of a file looks like. */
export async function scanZeroFilledByteRanges(
  filePath: string,
  options?: { onProgress?: (fraction: number) => void; isCancelled?: () => boolean }
): Promise<Array<{ start: number; end: number }>> {
  const handle = await fs.open(filePath, "r");
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(ZERO_SCAN_CHUNK_BYTES);
    const zero = Buffer.alloc(ZERO_SCAN_CHUNK_BYTES);
    const ranges: Array<{ start: number; end: number }> = [];
    let runStart: number | null = null;
    let offset = 0;
    let chunkIndex = 0;

    const closeRun = (end: number) => {
      if (runStart !== null && end - runStart >= ZERO_RANGE_MIN_BYTES) {
        ranges.push({ start: runStart, end });
      }
      runStart = null;
    };

    while (offset < size) {
      if (options?.isCancelled?.()) break;
      const { bytesRead } = await handle.read(buffer, 0, ZERO_SCAN_CHUNK_BYTES, offset);
      if (bytesRead <= 0) break;
      const isZero =
        bytesRead === ZERO_SCAN_CHUNK_BYTES
          ? buffer.equals(zero)
          : buffer.subarray(0, bytesRead).equals(zero.subarray(0, bytesRead));
      if (isZero) {
        if (runStart === null) runStart = offset;
      } else {
        closeRun(offset);
      }
      offset += bytesRead;
      chunkIndex += 1;
      if (chunkIndex % 64 === 0) options?.onProgress?.(offset / size);
    }
    closeRun(offset);
    return ranges;
  } finally {
    await handle.close();
  }
}

type DecodeScanResult = {
  /** From the last good frame before errors to the next good frame. */
  damageGaps: MediaTimeRange[];
  errorCount: number;
  lastDecodedSec: number;
  /** Where the last decoded frame stops showing; a held final frame can last many seconds. */
  lastFrameEndSec: number;
  /** Median spacing of recent frames; a slideshow has long gaps between frames by design. */
  typicalFrameIntervalSec: number | null;
  sampleErrors: string[];
  /** False when not a single video frame could be decoded. */
  decodedAnyFrame: boolean;
  /** Older FFmpeg builds do not log frame durations; then a held last frame looks short. */
  knowsFrameDurations: boolean;
};

export function parseProgressTimeSec(line: string): number | null {
  const match = /^out_time_us=(\d+)$/.exec(line.trim());
  if (!match) return null;
  const micros = Number(match[1]);
  return Number.isFinite(micros) ? micros / 1_000_000 : null;
}

class MediaHealthCancelledError extends Error {
  constructor() {
    super("Cancelled.");
  }
}

function throwIfCancelled(job: JobEntry): void {
  if (job.state === "cancelled") throw new MediaHealthCancelledError();
}

/**
 * A showinfo frame record, e.g. "[Parsed_showinfo_0 @ …] [info] n: 12 pts: … pts_time:0.4 …".
 * Anchored to the record's start, so a title or comment holding "pts_time:" is no frame.
 */
const SHOWINFO_FRAME_RECORD = /^\[Parsed_showinfo_\d+ @ [^\]]*\] (?:\[info\] )?n:\s*\d+ /;

/** The pts_time of a showinfo frame line. */
export function parseShowinfoFrameTimeSec(line: string): number | null {
  if (!SHOWINFO_FRAME_RECORD.test(line)) return null;
  const match = /\bpts_time:(-?[0-9.]+)/.exec(line);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) ? seconds : null;
}

/** How long a frame stays on screen; older FFmpeg builds do not log it (then 0). */
export function parseShowinfoFrameDurationSec(line: string): number {
  if (!SHOWINFO_FRAME_RECORD.test(line)) return 0;
  const match = /\bduration_time:([0-9.]+)/.exec(line);
  const seconds = match ? Number(match[1]) : 0;
  return Number.isFinite(seconds) ? seconds : 0;
}

/**
 * With -loglevel level+…, every log record starts with its level, after the module if any,
 * e.g. "[h264 @ 0x…] [error] …". Only that position counts: metadata (a title, a comment) is
 * printed inside an [info] record and may hold any text.
 */
export function isFfmpegErrorLine(line: string): boolean {
  return /^(?:\[(?!(?:trace|debug|verbose|info|warning|error|fatal|panic)\])[^\]]*\] )?\[(?:error|fatal|panic)\] /.test(
    line
  );
}

/** FFmpeg's own record of being told to quit (not a title that mentions a signal). */
const SHUTDOWN_RECORD =
  /^(?:\[[a-z]+\] )?(?:Exiting normally, received signal \d+|Received > ?\d+ system signals)/;

/**
 * Decodes the whole file like a player would and records where decoding failed. FFmpeg does
 * not timestamp its errors, so a showinfo filter logs every decoded frame to the same stream:
 * each error then sits right after the frame it followed, which places it to within a frame.
 */
function runDecodeScan(
  ffmpegPath: string,
  filePath: string,
  probe: ProbeInfo,
  job: JobEntry,
  onProgressSec: (seconds: number) => void,
  options: { cheapShowinfo: boolean } = { cheapShowinfo: true }
): Promise<DecodeScanResult> {
  return new Promise((resolve, reject) => {
    // -nostats: the status line would share a record with whatever FFmpeg logs next.
    const args = [
      "-hide_banner",
      "-nostdin",
      "-nostats",
      "-loglevel",
      "level+info",
      "-progress",
      "pipe:1",
    ];
    // Video only: audio errors cannot be placed on the video timeline, and a skip exists to
    // get past frames the player cannot show. Playback still skips live on any decode error.
    args.push("-i", filePath, "-map", "0:V:0");
    // checksum=0 skips hashing every frame; older FFmpeg builds lack the option.
    args.push("-vf", options.cheapShowinfo ? "showinfo=checksum=0" : "showinfo", "-f", "null", "-");

    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    job.child = child;
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Best effort only.
    }

    const result: DecodeScanResult = {
      damageGaps: [],
      errorCount: 0,
      lastDecodedSec: 0,
      lastFrameEndSec: 0,
      typicalFrameIntervalSec: null,
      sampleErrors: [],
      decodedAnyFrame: false,
      knowsFrameDurations: false,
    };
    let lastFrameSec = 0;
    let gapStartSec: number | null = null;
    // Where the latest frame stops showing (its own duration; not a running maximum, so one
    // bogus duration cannot hide later holes). A frame held on screen on purpose is no hole.
    let prevFrameEndSec = 0;
    let lastErrorFrameSec: number | null = null;
    let sawFrame = false;
    let errorsBeforeFirstFrame = 0;
    const recentIntervals: number[] = [];
    const typicalIntervalSec = () => {
      if (recentIntervals.length === 0) return 0;
      const sorted = [...recentIntervals].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)]!;
    };
    let stderrTail = "";
    let readFailed = false;
    let stdoutRemainder = "";
    let stderrPending = "";
    let shutdownRequested = false;

    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (stdoutRemainder + chunk.toString("utf8")).split(/\r?\n/);
      stdoutRemainder = lines.pop() ?? "";
      for (const line of lines) {
        const seconds = parseProgressTimeSec(line);
        if (seconds !== null) onProgressSec(seconds);
      }
    });

    const handleLine = (line: string) => {
      if (SHUTDOWN_RECORD.test(line)) shutdownRequested = true;
      if (isFfmpegErrorLine(line) && STORAGE_READ_ERROR.test(line.trimEnd())) readFailed = true;
      const frameSec = parseShowinfoFrameTimeSec(line);
      if (frameSec !== null) {
        const isFirstFrame = !sawFrame;
        if (isFirstFrame && errorsBeforeFirstFrame > 0 && frameSec > FRAME_JUMP_AFTER_ERROR_SEC) {
          // The opening could not be decoded: playback would fail right at the start.
          result.errorCount += errorsBeforeFirstFrame;
          result.damageGaps.push({ startSec: 0, endSec: frameSec });
        }
        sawFrame = true;
        // Inside a never-downloaded hole no frames come out at all, so the damage runs
        // from the last good frame up to this one, not just where the errors were logged.
        const shownUntilSec = Math.max(lastFrameSec, prevFrameEndSec);
        if (gapStartSec !== null) {
          // Still one bad spot when no time went missing (a concealed frame).
          if (result.damageGaps.length < 20_000) {
            result.damageGaps.push({
              startSec: gapStartSec,
              endSec: Math.max(gapStartSec, frameSec),
            });
          }
          gapStartSec = null;
        } else if (
          lastErrorFrameSec !== null &&
          frameSec - shownUntilSec >
            Math.max(FRAME_JUMP_AFTER_ERROR_SEC, FRAME_JUMP_INTERVALS * typicalIntervalSec()) &&
          lastFrameSec - lastErrorFrameSec <=
            Math.max(RECENT_ERROR_WINDOW_SEC, RECENT_ERROR_WINDOW_FRAMES * typicalIntervalSec())
        ) {
          // A torn file can decode a few frames past the errors and then go silent until
          // the hole ends, so a big jump in frame time right after errors is damage too.
          if (result.damageGaps.length < 20_000) {
            result.damageGaps.push({ startSec: shownUntilSec, endSec: frameSec });
          }
        }
        if (!isFirstFrame && frameSec > lastFrameSec) {
          recentIntervals.push(frameSec - lastFrameSec);
          if (recentIntervals.length > 64) recentIntervals.shift();
        }
        const isLatestFrame = frameSec >= lastFrameSec;
        lastFrameSec = Math.max(lastFrameSec, frameSec);
        result.lastDecodedSec = lastFrameSec;
        prevFrameEndSec = frameSec + parseShowinfoFrameDurationSec(line);
        // The end of the latest frame, not the largest end seen: one early frame with a
        // bogus long duration must not hide a cut-off end.
        if (isLatestFrame) result.lastFrameEndSec = prevFrameEndSec;
        if (/\bduration_time:/.test(line)) result.knowsFrameDurations = true;
        return;
      }
      if (!isFfmpegErrorLine(line)) return;
      if (result.sampleErrors.length < 5) result.sampleErrors.push(line.trim());
      // Errors right before a first frame near 0 s are stream-start noise (e.g. a clip cut
      // from a broadcast); they only count if the first frame comes much later (see above).
      if (!sawFrame) {
        errorsBeforeFirstFrame += 1;
        return;
      }
      result.errorCount += 1;
      gapStartSec ??= Math.max(lastFrameSec, prevFrameEndSec);
      lastErrorFrameSec = lastFrameSec;
    };
    // The path (in the input header, and in some errors) may hold any text, even line breaks,
    // so it comes out before the text is split into records. A path with a line break could
    // span chunks: that much text waits for the next chunk.
    const holdBackChars = /[\r\n]/.test(filePath) ? filePath.length : 0;
    const consumeStderr = (final: boolean) => {
      stderrPending = stderrPending.split(filePath).join("");
      let cut = stderrPending.length;
      if (!final) {
        const searchable = stderrPending.slice(
          0,
          Math.max(0, stderrPending.length - holdBackChars)
        );
        cut = Math.max(searchable.lastIndexOf("\n"), searchable.lastIndexOf("\r")) + 1;
      }
      const complete = stderrPending.slice(0, cut);
      stderrPending = stderrPending.slice(cut);
      // A lone \r ends FFmpeg's status lines too, so it ends a record as well.
      for (const line of complete.split(/\r\n|\r|\n/)) {
        if (line) handleLine(line);
      }
    };
    const stderrDecoder = new StringDecoder("utf8");
    child.stderr.on("data", (chunk: Buffer) => {
      const text = stderrDecoder.write(chunk);
      stderrTail = (stderrTail + text).slice(-2000);
      stderrPending += text;
      consumeStderr(false);
    });

    child.on("error", reject);
    child.on("close", (code, signal) => {
      job.child = null;
      consumeStderr(true);
      if (job.state === "cancelled") {
        reject(new MediaHealthCancelledError());
        return;
      }
      // Stopped from outside (killed, e.g. out of memory, or told to quit) or crashed: the
      // frames so far are not the whole file, so they must not turn the rest into a skip.
      // FFmpeg's own error exits are small codes; a Windows crash is a large NTSTATUS code.
      const stoppedFromOutside =
        signal !== null || code === null || code < 0 || code > 255 || shutdownRequested;
      if (stoppedFromOutside) {
        reject(new Error(`FFmpeg stopped unexpectedly (${signal ?? code})`));
        return;
      }
      // The frames so far are not the whole file either.
      if (readFailed) {
        reject(new StorageReadError());
        return;
      }
      if (gapStartSec !== null) {
        // Errors after the last frame: a cut-off end, which ends_early covers.
        result.damageGaps.push({
          startSec: gapStartSec,
          endSec: Math.max(gapStartSec, lastFrameSec),
        });
      }
      if (code !== 0 && !sawFrame) {
        if (options.cheapShowinfo && /checksum/i.test(stderrTail)) {
          runDecodeScan(ffmpegPath, filePath, probe, job, onProgressSec, {
            cheapShowinfo: false,
          }).then(resolve, reject);
          return;
        }
        // This FFmpeg build cannot decode the codec (or lacks a filter): a problem of the
        // tool, not of the file.
        const setupFailure = stderrTail.match(
          /decoder \(codec [^)]*\) not found|no decoder found for[^\n]*|error while opening decoder|unknown decoder|no such filter[^\n]*/i
        );
        if (setupFailure) {
          reject(new Error(`FFmpeg could not check this video: ${setupFailure[0]}`));
          return;
        }
        if (result.sampleErrors.length === 0 && stderrTail.trim()) {
          result.sampleErrors.push(stderrTail.trim().split(/\r?\n/).slice(-3).join("\n"));
        }
      }
      result.decodedAnyFrame = sawFrame;
      if (recentIntervals.length > 0) {
        const sorted = [...recentIntervals].sort((a, b) => a - b);
        result.typicalFrameIntervalSec = sorted[Math.floor(sorted.length / 2)]!;
      }
      // A damaged file can make FFmpeg exit non-zero; what it decoded so far is still the answer.
      resolve(result);
    });
  });
}

/**
 * Where the data of every other track (all audio, subtitles, further video tracks) actually
 * ends, in the file's own timestamps, from the packet list (no decoding). A cut-off file
 * ends early on every track; a video that simply stops before a longer track does not.
 * Returns null when there is no other track; throws when the packets could not all be read.
 */
async function readOtherTracksEndSec(
  ffprobePath: string,
  filePath: string,
  skipStreamIndex: number | null,
  job: JobEntry
): Promise<number | null> {
  try {
    const stdout = await runJobCommand(
      job,
      ffprobePath,
      [
        "-v",
        "error",
        "-show_entries",
        "packet=stream_index,pts_time,duration_time",
        "-of",
        "compact=p=0",
        "-i",
        filePath,
      ],
      10 * 60_000
    );
    let endSec: number | null = null;
    for (const line of stdout.split(/\r?\n/)) {
      const fields = new Map(
        line.split("|").map((field) => field.split("=", 2) as [string, string | undefined])
      );
      const streamIndex = Number(fields.get("stream_index"));
      if (!Number.isFinite(streamIndex) || streamIndex === skipStreamIndex) continue;
      const start = Number(fields.get("pts_time"));
      if (!Number.isFinite(start)) continue;
      const length = Number(fields.get("duration_time"));
      const packetEnd = start + (Number.isFinite(length) ? length : 0);
      endSec = endSec === null ? packetEnd : Math.max(endSec, packetEnd);
    }
    return endSec;
  } catch (error) {
    // No answer means no verdict either (whether the read was stopped or ended in a read
    // error): a healthy result here could clear a valid skip for a cut-off end.
    if (error instanceof MediaHealthCancelledError || error instanceof CommandStoppedError) {
      throw error;
    }
    throw new Error(
      `FFprobe could not finish reading this video: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export function decideVerdict(issues: MediaHealthIssue[]): MediaHealthVerdict {
  const codes = new Set(issues.map((issue) => issue.code));
  if (codes.has("missing")) return "missing";
  if (
    codes.has("empty_file") ||
    codes.has("index_missing") ||
    codes.has("unreadable") ||
    codes.has("no_video_stream")
  ) {
    return "unplayable";
  }
  if (
    codes.has("damaged_sections") ||
    codes.has("empty_sections") ||
    codes.has("ends_early") ||
    codes.has("playback_damage")
  ) {
    return "damaged";
  }
  if (codes.has("needs_conversion")) return "needs_conversion";
  return "healthy";
}

async function buildReport(
  filePath: string,
  deep: boolean,
  job: JobEntry
): Promise<MediaHealthReport> {
  const issues: MediaHealthIssue[] = [];
  const base = {
    filePath,
    checkedAt: new Date().toISOString(),
    deep,
    sizeBytes: null as number | null,
    durationSec: null as number | null,
    videoCodec: null as string | null,
    audioCodec: null as string | null,
  };

  const finish = async (): Promise<MediaHealthReport> => {
    // A full check is the authority on damage (it replaced the damage map); a quick check
    // only probes the file, so it reports what playback ran into.
    if (!deep) {
      const known = await getSkipRanges(filePath);
      if (known.length > 0) {
        issues.push({ code: "playback_damage", severity: "warning", ranges: known });
      }
    }
    return { ...base, verdict: decideVerdict(issues), issues };
  };

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    issues.push({ code: "missing", severity: "error" });
    return finish();
  }
  if (!stat.isFile()) {
    issues.push({ code: "missing", severity: "error" });
    return finish();
  }
  base.sizeBytes = stat.size;
  // Everything found below belongs to this version of the file; if it is replaced while the
  // check runs, the results are dropped instead of being attached to the new file.
  const identity: FileIdentity = { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) };
  if (stat.size === 0) {
    issues.push({ code: "empty_file", severity: "error" });
    return finish();
  }

  const binaries = await resolvePhashBinaries();
  throwIfCancelled(job);
  const probed = await probeMedia(binaries.ffprobePath, filePath, job);
  throwIfCancelled(job);
  if ("error" in probed) {
    const indexMissing = /moov atom not found/i.test(probed.error);
    issues.push({
      code: indexMissing ? "index_missing" : "unreadable",
      severity: "error",
      detail: truncateDetail(probed.error),
    });
    return finish();
  }

  const probe = probed.info;
  base.durationSec = probe.durationSec;
  base.videoCodec = probe.videoCodec;
  base.audioCodec = probe.audioCodec;

  if (!probe.hasVideo) {
    issues.push({ code: "no_video_stream", severity: "error" });
    return finish();
  }

  if (!isChromiumPlayableStream({ codecName: probe.videoCodec, pixFmt: probe.videoPixFmt })) {
    issues.push({ code: "needs_conversion", severity: "info" });
  }

  if (!deep) return finish();

  // The zero scan and the decode each take half of the progress bar.
  job.progress = 0;
  const zeroByteRanges = await scanZeroFilledByteRanges(filePath, {
    onProgress: (fraction) => {
      job.progress = Math.min(0.5, fraction * 0.5);
    },
    isCancelled: () => job.state === "cancelled",
  });
  throwIfCancelled(job);

  const decode = await runDecodeScan(binaries.ffmpegPath, filePath, probe, job, (seconds) => {
    if (probe.durationSec) {
      job.progress = 0.5 + Math.min(0.5, (seconds / probe.durationSec) * 0.5);
    }
  });

  if (!decode.decodedAnyFrame) {
    issues.push({
      code: "unreadable",
      severity: "error",
      detail: truncateDetail(decode.sampleErrors.join("\n")),
    });
    // The saved skips stay: a file nothing can play has no use for them either way, and
    // keeping them loses nothing if the scan itself was what went wrong.
    return finish();
  }

  const scanRanges: MediaTimeRange[] = [];
  const damagedRanges = damageGapsToRanges(decode.damageGaps);
  if (damagedRanges.length > 0) {
    scanRanges.push(...damagedRanges);
    issues.push({
      code: "damaged_sections",
      severity: "warning",
      ranges: damagedRanges,
      detail: truncateDetail(decode.sampleErrors.join("\n")),
    });
    // Zero-filled regions explain why (never downloaded), but their times are only a
    // bitrate-based estimate and can be container padding, so they never become skips.
    if (zeroByteRanges.length > 0) {
      issues.push({
        code: "empty_sections",
        severity: "warning",
        ranges: byteRangesToTimeRanges(zeroByteRanges, stat.size, probe.durationSec),
      });
    }
  }
  // Compare with the video track's own length: audio often runs past the last frame. Without
  // a video length (common in Matroska) the container length stands in when there is no audio
  // that could be the longer track, or when the file's data ran out while the video still ran.
  let videoLengthSec = probe.videoEndSec;
  if (videoLengthSec === null && probe.durationSec !== null) {
    const otherTracksEndSec = await readOtherTracksEndSec(
      binaries.ffprobePath,
      filePath,
      probe.videoStreamIndex,
      job
    );
    throwIfCancelled(job);
    // Work in the file's own timestamps: decoded frame times start at 0, packet times and
    // a Matroska duration (its end time) include the file's start offset.
    const videoEndAbsSec =
      Math.max(decode.lastDecodedSec, decode.lastFrameEndSec) + probe.formatStartSec;
    const dataEndAbsSec = Math.max(otherTracksEndSec ?? 0, videoEndAbsSec);
    // Most containers state a length, Matroska an end time; data past a stated "end"
    // shows it was a length. A length-style file that starts at most ~2 s after zero
    // reads as an end time, so its skip may end up to ~2 s early (harmless: the next
    // error just skips on).
    const declaredEndAbsSec =
      dataEndAbsSec > probe.durationSec + ENDS_EARLY_TOLERANCE_SEC
        ? probe.formatStartSec + probe.durationSec
        : probe.durationSec;
    const dataRanOut = dataEndAbsSec < declaredEndAbsSec - ENDS_EARLY_TOLERANCE_SEC;
    // Cut off only if the video ran right up to where the data stops; a video that simply
    // ends before a longer track is complete.
    if (dataRanOut && videoEndAbsSec >= dataEndAbsSec - RECENT_ERROR_WINDOW_SEC) {
      videoLengthSec = declaredEndAbsSec - probe.formatStartSec;
    }
  }
  const missingTailSec = videoLengthSec
    ? videoLengthSec - Math.max(decode.lastDecodedSec, decode.lastFrameEndSec)
    : 0;
  // A long last frame (e.g. a slideshow) is not missing video. Frames that stop far sooner
  // than their usual spacing are, even if a cut landed cleanly on a packet and no error came.
  // A still ending in a variable-frame-rate recording also has no frames, so this needs a
  // clearly missing tail.
  // (A single decoded frame has no spacing; its own on-screen time is already counted.)
  const tailFarPastFrameSpacing =
    decode.knowsFrameDurations &&
    missingTailSec >
      Math.max(
        ENDS_EARLY_WITHOUT_ERRORS_MIN_SEC,
        (decode.typicalFrameIntervalSec ?? 0) * ENDS_EARLY_FRAME_INTERVALS
      );
  if (
    videoLengthSec &&
    missingTailSec > ENDS_EARLY_TOLERANCE_SEC &&
    (decode.errorCount > 0 || tailFarPastFrameSpacing)
  ) {
    const atSec = Math.floor(decode.lastDecodedSec);
    // Past this point there is nothing to play, so the player jumps straight to the end.
    scanRanges.push({ startSec: atSec, endSec: Math.ceil(videoLengthSec) });
    issues.push({ code: "ends_early", severity: "warning", atSec });
  }
  throwIfCancelled(job);
  // A file that plays through a conversion is not skipped (the converter decodes around the
  // damage), so its ranges are only reported, not saved for the player.
  const playsConverted = issues.some((issue) => issue.code === "needs_conversion");
  await addSkipRanges(filePath, playsConverted ? [] : scanRanges, identity, {
    replace: true,
    job,
  });
  return finish();
}

async function getCurrentReport(filePath: string): Promise<MediaHealthReport | null> {
  const entry = reportsByPath.get(filePath);
  if (!entry) return null;
  const current = await statFile(filePath);
  // Also drops a "missing" report (no identity) once the file is back, e.g. a drive reconnected.
  const unchanged = entry.identity ? sameIdentity(entry.identity, current) : current === null;
  if (!unchanged) {
    reportsByPath.delete(filePath);
    return null;
  }
  return entry.report;
}

/** Keeps a report only if the file is still the version that was checked. */
async function storeReport(
  filePath: string,
  report: MediaHealthReport,
  checkedIdentity: FileIdentity | null,
  job?: JobEntry
): Promise<void> {
  const current = await statFile(filePath);
  // A check cancelled while the file was being looked at stays cancelled.
  if (job) throwIfCancelled(job);
  // The file changed since it was checked, or appeared after it was found missing.
  if (checkedIdentity ? !sameIdentity(checkedIdentity, current) : current !== null) return;
  // Missing while it was checked but back now (e.g. a drive reconnected): no stale verdict.
  if (report.verdict === "missing" && current !== null) return;
  // Checked right before writing (no await in between): a quick probe never replaces the
  // findings of a full check of the same file version.
  const existing = reportsByPath.get(filePath);
  if (!report.deep && existing?.report.deep && sameIdentity(existing.identity, current)) return;
  reportsByPath.set(filePath, { report, identity: current });
}

export function startMediaHealthInspection(filePath: string): Promise<MediaHealthStatus> {
  const existing = inspectJobsByPath.get(filePath);
  // A full check decodes the whole video on every core; never run two at once. The newest
  // request wins: the previous file's panel may be gone (e.g. its round was deleted).
  for (const [otherPath, job] of inspectJobsByPath) {
    if (otherPath !== filePath && job.state === "running") {
      void cancelMediaHealthInspection(otherPath);
    }
  }
  if (existing?.state !== "running") {
    const job: JobEntry = {
      state: "running",
      progress: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      child: null,
    };
    inspectJobsByPath.set(filePath, job);
    void statFile(filePath)
      .then(async (checkedIdentity) => ({
        report: await buildReport(filePath, true, job),
        checkedIdentity,
      }))
      .then(async ({ report, checkedIdentity }) => {
        if (job.state !== "running") return;
        await storeReport(filePath, report, checkedIdentity, job);
        job.state = "done";
        job.progress = 1;
      })
      .catch((error) => {
        if (job.state === "cancelled" || error instanceof MediaHealthCancelledError) {
          job.state = "cancelled";
          return;
        }
        job.state = "error";
        job.error = error instanceof Error ? error.message : String(error);
        debugLog.warn("mediaHealth", "File health check failed", { filePath, error: job.error });
      })
      .finally(() => {
        job.finishedAt = new Date().toISOString();
        job.child = null;
      });
  }
  return getMediaHealthStatus(filePath);
}

/** A quick check (no full decode); keeps an earlier full report when there is one. */
export async function inspectMediaHealthQuick(filePath: string): Promise<MediaHealthReport> {
  const previous = await getCurrentReport(filePath);
  if (previous?.deep) return previous;
  const job: JobEntry = {
    state: "running",
    progress: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    child: null,
  };
  const checkedIdentity = await statFile(filePath);
  const report = await buildReport(filePath, false, job);
  // A full check may have finished while this probe ran; its findings win.
  const latest = await getCurrentReport(filePath);
  if (latest?.deep) return latest;
  await storeReport(filePath, report, checkedIdentity);
  return report;
}

export function cancelMediaHealthInspection(filePath: string): Promise<MediaHealthStatus> {
  const job = inspectJobsByPath.get(filePath);
  if (job?.state === "running" && !job.saving) {
    job.state = "cancelled";
    job.child?.kill("SIGKILL");
  }
  return getMediaHealthStatus(filePath);
}

/** Stops every running check, e.g. when the app quits, so no FFmpeg process outlives it. */
export function cancelAllMediaHealthInspections(): void {
  for (const job of inspectJobsByPath.values()) {
    if (job.state !== "running") continue;
    job.state = "cancelled";
    job.child?.kill("SIGKILL");
  }
}

export async function getMediaHealthStatus(filePath: string): Promise<MediaHealthStatus> {
  const job = inspectJobsByPath.get(filePath);
  const publicJob: MediaHealthJob | null = job
    ? {
        state: job.state,
        progress: job.progress,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        error: job.error,
      }
    : null;
  return {
    filePath,
    report: await getCurrentReport(filePath),
    inspectJob: publicJob,
    skipRanges: await getSkipRanges(filePath),
  };
}
