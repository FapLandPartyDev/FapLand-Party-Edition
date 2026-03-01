// @vitest-environment node

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => os.tmpdir()) },
}));

function findTool(name: string): string | null {
  try {
    const command = process.platform === "win32" ? "where" : "which";
    return execFileSync(command, [name], { encoding: "utf8" }).split(/\r?\n/)[0]?.trim() || null;
  } catch {
    return null;
  }
}

const systemFfmpeg = findTool("ffmpeg");
const systemFfprobe = findTool("ffprobe");
const hasFfmpeg = Boolean(systemFfmpeg && systemFfprobe);
/** Set by a test to run a stand-in instead of FFmpeg. */
const binaryOverride = vi.hoisted(() => ({
  ffmpegPath: null as string | null,
  ffprobePath: null as string | null,
}));

vi.mock("./phash/binaries", () => ({
  resolvePhashBinaries: vi.fn(async () => ({
    ffmpegPath: binaryOverride.ffmpegPath ?? systemFfmpeg ?? "ffmpeg",
    ffprobePath: binaryOverride.ffprobePath ?? systemFfprobe ?? "ffprobe",
    source: "system",
    ffmpegVersion: null,
    ffprobeVersion: null,
  })),
}));

vi.mock("./playableVideo", () => ({
  isChromiumPlayableStream: ({ codecName }: { codecName: string | null }) =>
    codecName === "h264" || codecName === "vp9" || codecName === "av1",
}));

import {
  __resetMediaHealthForTests,
  byteRangesToTimeRanges,
  damageGapsToRanges,
  decideVerdict,
  getMediaHealthStatus,
  getSkipRanges,
  getSkipRangesForPlayback,
  mergeTimeRanges,
  parseProgressTimeSec,
  recordPlaybackDamage,
  scanZeroFilledByteRanges,
  startMediaHealthInspection,
  type MediaHealthStatus,
} from "./mediaHealth";

let workDir: string;

/** Like the player: reports carry the key of the file version they were played from. */
async function recordForCurrentFile(filePath: string, range: { startSec: number; endSec: number }) {
  const { fileKey } = await getSkipRangesForPlayback(filePath);
  await recordPlaybackDamage(filePath, range, fileKey ?? undefined);
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), "f-land-media-health-"));
});

afterAll(async () => {
  await fs.rm(workDir, { recursive: true, force: true });
});

beforeEach(() => {
  __resetMediaHealthForTests(path.join(workDir, `damage-map-${Math.random()}.json`));
});

describe("range helpers", () => {
  it("merges nearby damage into one range", () => {
    expect(
      mergeTimeRanges([
        { startSec: 10, endSec: 11 },
        { startSec: 12, endSec: 13 },
        { startSec: 40, endSec: 41 },
      ])
    ).toEqual([
      { startSec: 10, endSec: 13 },
      { startSec: 40, endSec: 41 },
    ]);
  });

  it("turns decode gaps into skippable ranges and ignores one concealed bad frame", () => {
    expect(
      damageGapsToRanges([
        // One bad frame at 30 fps: concealed by the decoder, plays fine.
        { startSec: 12.0, endSec: 12.033 },
        // A never-downloaded hole: no frames from 47.1 s to 70.2 s.
        { startSec: 47.1, endSec: 70.2 },
        // Several small bad spots close together.
        { startSec: 90.0, endSec: 90.04 },
        { startSec: 91.0, endSec: 91.04 },
      ])
    ).toEqual([
      { startSec: 47, endSec: 71 },
      { startSec: 90, endSec: 92 },
    ]);
  });

  it("does not add up two isolated glitches seconds apart", () => {
    expect(
      damageGapsToRanges([
        { startSec: 10.5, endSec: 10.53 },
        { startSec: 12.9, endSec: 12.93 },
      ])
    ).toEqual([]);
  });

  it("maps empty byte ranges to approximate times", () => {
    expect(byteRangesToTimeRanges([{ start: 400, end: 600 }], 1000, 100)).toEqual([
      { startSec: 40, endSec: 60 },
    ]);
    expect(byteRangesToTimeRanges([{ start: 400, end: 600 }], 1000, null)).toEqual([]);
  });

  it("reads FFmpeg progress lines", () => {
    expect(parseProgressTimeSec("out_time_us=35250000")).toBe(35.25);
    expect(parseProgressTimeSec("frame=12")).toBeNull();
  });

  it("ranks the verdict by the worst problem", () => {
    expect(decideVerdict([])).toBe("healthy");
    expect(decideVerdict([{ code: "needs_conversion", severity: "info" }])).toBe(
      "needs_conversion"
    );
    expect(
      decideVerdict([
        { code: "needs_conversion", severity: "info" },
        { code: "damaged_sections", severity: "warning" },
      ])
    ).toBe("damaged");
    expect(decideVerdict([{ code: "index_missing", severity: "error" }])).toBe("unplayable");
  });
});

describe("scanZeroFilledByteRanges", () => {
  it("finds a never-downloaded hole", async () => {
    const filePath = path.join(workDir, "hole.bin");
    const data = Buffer.alloc(8 * 1024 * 1024, 7);
    data.fill(0, 2 * 1024 * 1024, 5 * 1024 * 1024);
    await fs.writeFile(filePath, data);

    expect(await scanZeroFilledByteRanges(filePath)).toEqual([
      { start: 2 * 1024 * 1024, end: 5 * 1024 * 1024 },
    ]);
  });

  it("ignores small zero runs that are normal inside video files", async () => {
    const filePath = path.join(workDir, "small-zeros.bin");
    const data = Buffer.alloc(4 * 1024 * 1024, 7);
    data.fill(0, 1024 * 1024, 1024 * 1024 + 512 * 1024);
    await fs.writeFile(filePath, data);

    expect(await scanZeroFilledByteRanges(filePath)).toEqual([]);
  });
});

describe("damage map", () => {
  it("remembers playback damage for the same file and forgets it when the file changes", async () => {
    const filePath = path.join(workDir, "remembered.mp4");
    await fs.writeFile(filePath, "first version");

    await recordForCurrentFile(filePath, { startSec: 34.9, endSec: 35.9 });
    await recordForCurrentFile(filePath, { startSec: 35.9, endSec: 37.9 });
    expect(await getSkipRanges(filePath)).toEqual([{ startSec: 34.9, endSec: 37.9 }]);

    // A replaced file (e.g. downloaded again) must play straight through.
    await fs.writeFile(filePath, "second, complete version");
    expect(await getSkipRanges(filePath)).toEqual([]);
  });

  it("survives a restart because it is saved to disk", async () => {
    const mapPath = path.join(workDir, "persisted-map.json");
    __resetMediaHealthForTests(mapPath);
    const filePath = path.join(workDir, "persisted.mp4");
    await fs.writeFile(filePath, "content");
    await recordForCurrentFile(filePath, { startSec: 10, endSec: 12 });

    __resetMediaHealthForTests(mapPath);
    expect(await getSkipRanges(filePath)).toEqual([{ startSec: 10, endSec: 12 }]);
  });

  it("drops a playback report about a file replaced since the player opened it", async () => {
    const filePath = path.join(workDir, "replaced-while-playing.mp4");
    await fs.writeFile(filePath, "old download");
    const { fileKey: oldKey } = await getSkipRangesForPlayback(filePath);
    // Replaced by a copy with an older timestamp, e.g. renamed into place.
    await fs.writeFile(filePath, "new, longer download");
    await fs.utimes(filePath, new Date(2020, 0, 1), new Date(2020, 0, 1));

    await recordPlaybackDamage(filePath, { startSec: 10, endSec: 12 }, oldKey!);
    // The player had not learned the key yet: which version played is unknown.
    await recordPlaybackDamage(filePath, { startSec: 10, endSec: 12 }, undefined);
    expect(await getSkipRanges(filePath)).toEqual([]);

    const { fileKey: newKey } = await getSkipRangesForPlayback(filePath);
    await recordPlaybackDamage(filePath, { startSec: 10, endSec: 12 }, newKey!);
    expect(await getSkipRanges(filePath)).toEqual([{ startSec: 10, endSec: 12 }]);
  });

  it("ignores impossible or implausibly long ranges", async () => {
    const filePath = path.join(workDir, "invalid.mp4");
    await fs.writeFile(filePath, "content");
    await recordForCurrentFile(filePath, { startSec: 12, endSec: 10 });
    await recordForCurrentFile(filePath, { startSec: 0, endSec: 600 });
    expect(await getSkipRanges(filePath)).toEqual([]);
  });

  it("keeps every report when several arrive at once", async () => {
    const filePath = path.join(workDir, "concurrent.mp4");
    await fs.writeFile(filePath, "content");
    await Promise.all([
      recordForCurrentFile(filePath, { startSec: 10, endSec: 11 }),
      recordForCurrentFile(filePath, { startSec: 50, endSec: 51 }),
      recordForCurrentFile(filePath, { startSec: 90, endSec: 91 }),
    ]);
    expect(await getSkipRanges(filePath)).toHaveLength(3);
  });
});

async function waitForCheck(filePath: string): Promise<MediaHealthStatus> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const status = await getMediaHealthStatus(filePath);
    if (status.inspectJob && status.inspectJob.state !== "running") return status;
    if (Date.now() > deadline) throw new Error("Health check timed out.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe.skipIf(!hasFfmpeg)("full check with FFmpeg", () => {
  let goodPath: string;

  beforeAll(async () => {
    goodPath = path.join(workDir, "good.mp4");
    // No faststart: like most downloads, the index sits at the end of the file.
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440",
      "-t",
      "20",
      "-c:v",
      "libx264",
      "-g",
      "30",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      goodPath,
    ]);
  }, 60_000);

  it("reports a clean file as healthy", async () => {
    await startMediaHealthInspection(goodPath);
    const status = await waitForCheck(goodPath);
    expect(status.inspectJob?.state).toBe("done");
    expect(status.report?.verdict).toBe("healthy");
    expect(status.report?.deep).toBe(true);
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("finds the damaged middle of a file and maps it for skipping", async () => {
    const damagedPath = path.join(workDir, "zero-hole.mp4");
    const data = await fs.readFile(goodPath);
    data.fill(0, Math.floor(data.length * 0.4), Math.floor(data.length * 0.6));
    await fs.writeFile(damagedPath, data);

    await startMediaHealthInspection(damagedPath);
    const status = await waitForCheck(damagedPath);

    expect(status.report?.verdict).toBe("damaged");
    const codes = status.report?.issues.map((issue) => issue.code) ?? [];
    expect(codes).toContain("damaged_sections");
    expect(status.skipRanges.length).toBeGreaterThan(0);
    // The zeroed bytes sit at roughly 8–12 s of a 20 s clip. No frames come out of the
    // hole itself, so the skip must span all of it, not just where errors were logged.
    expect(status.skipRanges).toHaveLength(1);
    const first = status.skipRanges[0]!;
    expect(first.startSec).toBeGreaterThanOrEqual(5);
    expect(first.startSec).toBeLessThanOrEqual(8);
    expect(first.endSec).toBeGreaterThanOrEqual(12);
    expect(first.endSec).toBeLessThanOrEqual(16);
  }, 60_000);

  it("finds a zero-filled hole in a low frame rate Matroska file", async () => {
    const sourcePath = path.join(workDir, "low-fps.mkv");
    const damagedPath = path.join(workDir, "low-fps-hole.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=6",
      "-t",
      "40",
      "-c:v",
      "libx264",
      "-g",
      "6",
      "-pix_fmt",
      "yuv420p",
      sourcePath,
    ]);
    const data = await fs.readFile(sourcePath);
    data.fill(0, Math.floor(data.length * 0.3), Math.floor(data.length * 0.7));
    await fs.writeFile(damagedPath, data);

    await startMediaHealthInspection(damagedPath);
    const status = await waitForCheck(damagedPath);

    expect(status.report?.issues.map((issue) => issue.code)).toContain("damaged_sections");
    expect(status.skipRanges.length).toBeGreaterThan(0);
    const longest = Math.max(...status.skipRanges.map((range) => range.endSec - range.startSec));
    expect(longest).toBeGreaterThan(8);
  }, 60_000);

  it("finds damage at the very start of a file", async () => {
    const damagedPath = path.join(workDir, "broken-opening.mp4");
    const data = await fs.readFile(goodPath);
    // Media data starts right after the small header: this wipes roughly the first 4 s.
    data.fill(0, 64, Math.floor(data.length * 0.2));
    await fs.writeFile(damagedPath, data);

    await startMediaHealthInspection(damagedPath);
    const status = await waitForCheck(damagedPath);

    expect(status.report?.verdict).toBe("damaged");
    expect(status.skipRanges[0]?.startSec).toBe(0);
    expect(status.skipRanges[0]?.endSec).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("calls a file with no decodable frame unplayable", async () => {
    const damagedPath = path.join(workDir, "all-zero-media.mp4");
    const data = await fs.readFile(goodPath);
    const moov = data.indexOf("moov");
    // Keep the header and index, wipe every media byte in between.
    data.fill(0, 64, moov - 4);
    await fs.writeFile(damagedPath, data);

    await startMediaHealthInspection(damagedPath);
    const status = await waitForCheck(damagedPath);

    expect(status.inspectJob?.state).toBe("done");
    expect(status.report?.verdict).toBe("unplayable");
    expect(status.report?.issues.map((issue) => issue.code)).toContain("unreadable");
  }, 60_000);

  it("notices a file that was cut off cleanly, without any decode error", async () => {
    const cleanCutPath = path.join(workDir, "clean-cut.mp4");
    const fastStartPath = path.join(workDir, "good-faststart.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      goodPath,
      "-map",
      "0:v",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      fastStartPath,
    ]);
    // Cut exactly where a packet starts (~8 s in): the decoder simply runs out of data and
    // logs no error, while the index up front still promises 20 s.
    const cutAt = execFileSync(
      systemFfprobe!,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time,pos",
        "-of",
        "csv=p=0",
        fastStartPath,
      ],
      { encoding: "utf8" }
    )
      .split(/\r?\n/)
      .map((line) => line.split(",").map(Number))
      .find(([ptsTime]) => ptsTime! >= 8)![1]!;
    const data = await fs.readFile(fastStartPath);
    await fs.writeFile(cleanCutPath, data.subarray(0, cutAt));

    await startMediaHealthInspection(cleanCutPath);
    const status = await waitForCheck(cleanCutPath);

    expect(status.report?.issues.map((issue) => issue.code)).toContain("ends_early");
    expect(status.skipRanges.at(-1)?.endSec).toBe(20);
  }, 60_000);

  it("does not call a healthy file with a long-held last frame cut off", async () => {
    const twoSecondsPath = path.join(workDir, "two-seconds.mp4");
    const heldLastFramePath = path.join(workDir, "held-last-frame.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      goodPath,
      "-t",
      "2",
      "-map",
      "0:v",
      "-c:v",
      "libx264",
      "-bf",
      "0",
      "-pix_fmt",
      "yuv420p",
      twoSecondsPath,
    ]);
    // The 60th and last frame stays on screen for 10 s (timescale 15360 at 30 fps).
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      twoSecondsPath,
      "-c",
      "copy",
      "-bsf:v",
      "setts=duration=if(eq(N\\,59)\\,153600\\,DURATION)",
      heldLastFramePath,
    ]);

    await startMediaHealthInspection(heldLastFramePath);
    const status = await waitForCheck(heldLastFramePath);

    expect(status.report?.durationSec).toBeGreaterThan(11);
    expect(status.report?.verdict).toBe("healthy");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("notices a file cut off right after its first frame", async () => {
    const fastStartPath = path.join(workDir, "good-faststart-first-frame.mp4");
    const cutPath = path.join(workDir, "first-frame-only.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      goodPath,
      "-map",
      "0:v",
      "-c:v",
      "libx264",
      "-bf",
      "0",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      fastStartPath,
    ]);
    const positions = execFileSync(
      systemFfprobe!,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pos",
        "-of",
        "csv=p=0",
        fastStartPath,
      ],
      { encoding: "utf8" }
    )
      .split(/\r?\n/)
      .map(Number)
      .filter((value) => value > 0);
    const data = await fs.readFile(fastStartPath);
    // Keep exactly the first frame of a 20 s video.
    await fs.writeFile(cutPath, data.subarray(0, positions[1]));

    await startMediaHealthInspection(cutPath);
    const status = await waitForCheck(cutPath);

    expect(status.report?.issues.map((issue) => issue.code)).toContain("ends_early");
  }, 60_000);

  it("reports damage in a converted file without saving skips the player would not use", async () => {
    // MPEG-2 video is not played directly by Chromium, in production as in the mock above.
    const convertedPath = path.join(workDir, "damaged-mpeg2.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      goodPath,
      "-map",
      "0:v",
      "-c:v",
      "mpeg2video",
      "-q:v",
      "5",
      convertedPath,
    ]);
    const data = await fs.readFile(convertedPath);
    data.fill(0, Math.floor(data.length * 0.4), Math.floor(data.length * 0.6));
    await fs.writeFile(convertedPath, data);

    await startMediaHealthInspection(convertedPath);
    const status = await waitForCheck(convertedPath);

    const codes = status.report?.issues.map((issue) => issue.code) ?? [];
    expect(codes).toContain("needs_conversion");
    expect(codes).toContain("damaged_sections");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("notices a cut-off Matroska file with audio, whose video length is not stored", async () => {
    const mkvPath = path.join(workDir, "full.mkv");
    const cutPath = path.join(workDir, "cut.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440",
      "-t",
      "12",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      mkvPath,
    ]);
    const data = await fs.readFile(mkvPath);
    await fs.writeFile(cutPath, data.subarray(0, Math.floor(data.length * 0.3)));

    await startMediaHealthInspection(cutPath);
    const status = await waitForCheck(cutPath);

    expect(status.report?.issues.map((issue) => issue.code)).toContain("ends_early");
    expect(status.skipRanges.at(-1)?.endSec).toBe(13);
  }, 60_000);

  it.skipIf(process.platform === "win32")(
    "keeps a cut-off skip when the packet pass is stopped or fails",
    async () => {
      const mkvPath = path.join(workDir, "full-for-stopped-probe.mkv");
      const cutPath = path.join(workDir, "cut-for-stopped-probe.mkv");
      execFileSync(systemFfmpeg!, [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=320x180:rate=30",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440",
        "-t",
        "12",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        mkvPath,
      ]);
      const data = await fs.readFile(mkvPath);
      await fs.writeFile(cutPath, data.subarray(0, Math.floor(data.length * 0.3)));
      await startMediaHealthInspection(cutPath);
      const before = (await waitForCheck(cutPath)).skipRanges;
      expect(before.length).toBeGreaterThan(0);

      // The packet pass (the only ffprobe call listing packets) is killed, e.g. by its
      // timeout, cannot start because ffprobe vanished after the first probe, fails outright,
      // or reports a read error and still exits normally.
      const stopScripts = [
        `case "$*" in *packet=*) kill -KILL $$ ;; esac`,
        `case "$*" in *packet=*) ;; *) rm -f "$0" ;; esac`,
        `case "$*" in *packet=*) echo "Input/output error" >&2; exit 1 ;; esac`,
        // A read error mid-list, after which ffprobe still exits normally.
        `case "$*" in *packet=*) echo "[matroska,webm @ 0x0] Read error at pos. 1234 (0x4d2)" >&2 ;; esac`,
      ];
      for (const [index, stopScript] of stopScripts.entries()) {
        const standIn = path.join(workDir, `stopped-ffprobe-${index}.sh`);
        await fs.writeFile(standIn, `#!/bin/sh\n${stopScript}\nexec "${systemFfprobe}" "$@"\n`, {
          mode: 0o755,
        });
        binaryOverride.ffprobePath = standIn;
        try {
          await startMediaHealthInspection(cutPath);
          const status = await waitForCheck(cutPath);
          expect(status.inspectJob?.state).toBe("error");
          expect(status.skipRanges).toEqual(before);
        } finally {
          binaryOverride.ffprobePath = null;
        }
      }
    },
    60_000
  );

  it("does not call a complete Matroska file cut off for a glitch near its video end", async () => {
    const mkvPath = path.join(workDir, "long-audio.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=12",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      mkvPath,
    ]);
    const packet = execFileSync(
      systemFfprobe!,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time,pos,size",
        "-of",
        "csv=p=0",
        mkvPath,
      ],
      { encoding: "utf8" }
    )
      .split(/\r?\n/)
      .map((line) => line.split(",").map(Number))
      .find(([ptsTime]) => ptsTime! >= 3)!;
    // Scramble one video packet about 1 s before the video ends; the audio runs on to 12 s.
    const data = await fs.readFile(mkvPath);
    let seed = 12345;
    // ffprobe prints the fields in its own order: pts_time, size, pos.
    const [, size, pos] = packet as [number, number, number];
    for (let index = pos + 8; index < pos + size; index += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[index] = seed & 255;
    }
    await fs.writeFile(mkvPath, data);

    await startMediaHealthInspection(mkvPath);
    const status = await waitForCheck(mkvPath);

    expect(status.report?.issues.map((issue) => issue.code)).not.toContain("ends_early");
    expect(status.skipRanges.every((range) => range.endSec <= 5)).toBe(true);
  }, 60_000);

  it("does not cut off a complete video when only the audio tail of the file is missing", async () => {
    const mkvPath = path.join(workDir, "audio-tail.mkv");
    const cutPath = path.join(workDir, "audio-tail-cut.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=12",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      mkvPath,
    ]);
    // Cut near the end: all 4 s of video are there, only audio after ~10 s is lost.
    const data = await fs.readFile(mkvPath);
    await fs.writeFile(cutPath, data.subarray(0, Math.floor(data.length * (11 / 12))));

    await startMediaHealthInspection(cutPath);
    const status = await waitForCheck(cutPath);

    expect(status.report?.issues.map((issue) => issue.code)).not.toContain("ends_early");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("does not call a complete Matroska file cut off when a second audio track runs longer", async () => {
    const mkvPath = path.join(workDir, "two-audio.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:duration=12",
      "-map",
      "0",
      "-map",
      "1",
      "-map",
      "2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      mkvPath,
    ]);

    await startMediaHealthInspection(mkvPath);
    const status = await waitForCheck(mkvPath);

    expect(status.report?.issues.map((issue) => issue.code)).not.toContain("ends_early");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("measures Matroska files whose timestamps start later, e.g. a stream capture", async () => {
    const videoOnlyPath = path.join(workDir, "offset-video-only.mkv");
    const withAudioPath = path.join(workDir, "offset-with-audio.mkv");
    const cutPath = path.join(workDir, "offset-cut.mkv");
    const encode = (output: string, withAudio: boolean) =>
      execFileSync(systemFfmpeg!, [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=320x180:rate=30:duration=20",
        ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=20"] : []),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        ...(withAudio ? ["-c:a", "aac"] : []),
        "-output_ts_offset",
        "10",
        output,
      ]);
    encode(videoOnlyPath, false);
    encode(withAudioPath, true);
    const data = await fs.readFile(withAudioPath);
    await fs.writeFile(cutPath, data.subarray(0, Math.floor(data.length * 0.5)));

    await startMediaHealthInspection(videoOnlyPath);
    const healthy = await waitForCheck(videoOnlyPath);
    expect(healthy.report?.verdict).toBe("healthy");
    expect(healthy.skipRanges).toEqual([]);

    await startMediaHealthInspection(cutPath);
    const cut = await waitForCheck(cutPath);
    expect(cut.report?.issues.map((issue) => issue.code)).toContain("ends_early");
    // 20 s of video (rounded up; the audio starts a few ms before the video).
    expect(cut.skipRanges.at(-1)?.endSec).toBeGreaterThanOrEqual(20);
    expect(cut.skipRanges.at(-1)?.endSec).toBeLessThanOrEqual(21);
  }, 60_000);

  it("does not call a Matroska file cut off when a second video track runs longer", async () => {
    const mkvPath = path.join(workDir, "two-video.mkv");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=30:duration=12",
      "-map",
      "0",
      "-map",
      "1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      mkvPath,
    ]);

    await startMediaHealthInspection(mkvPath);
    const status = await waitForCheck(mkvPath);

    expect(status.report?.issues.map((issue) => issue.code)).not.toContain("ends_early");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("explains a download that was cut off before its index", async () => {
    const truncatedPath = path.join(workDir, "truncated.mp4");
    const data = await fs.readFile(goodPath);
    await fs.writeFile(truncatedPath, data.subarray(0, Math.floor(data.length * 0.6)));

    await startMediaHealthInspection(truncatedPath);
    const status = await waitForCheck(truncatedPath);

    expect(status.report?.verdict).toBe("unplayable");
    expect(status.report?.issues[0]?.code).toBe("index_missing");
  }, 60_000);

  it("does not take a file name or title for a drive read error", async () => {
    // FFmpeg prints the path and the title in its normal output, and ffprobe the path next to
    // its diagnostics.
    const healthyPath = path.join(workDir, "Read error - Input: Input-output error.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-i",
      goodPath,
      "-c",
      "copy",
      "-metadata",
      "title=Read error",
      "-metadata",
      "comment=x: Input/output error",
      healthyPath,
    ]);
    await startMediaHealthInspection(healthyPath);
    const healthy = await waitForCheck(healthyPath);
    expect(healthy.inspectJob?.state).toBe("done");
    expect(healthy.report?.verdict).toBe("healthy");

    const truncatedPath = path.join(workDir, "Read error.mp4");
    const data = await fs.readFile(goodPath);
    await fs.writeFile(truncatedPath, data.subarray(0, Math.floor(data.length * 0.6)));
    await startMediaHealthInspection(truncatedPath);
    const truncated = await waitForCheck(truncatedPath);
    expect(truncated.report?.issues[0]?.code).toBe("index_missing");
  }, 60_000);

  it("does not call a clip short when only its audio runs longer", async () => {
    const longAudioPath = path.join(workDir, "long-audio.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=10",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      longAudioPath,
    ]);

    await startMediaHealthInspection(longAudioPath);
    const status = await waitForCheck(longAudioPath);
    expect(status.report?.verdict).toBe("healthy");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("drops results when the file is replaced while it is being checked", async () => {
    const replacedPath = path.join(workDir, "replaced.mp4");
    const data = await fs.readFile(goodPath);
    data.fill(0, Math.floor(data.length * 0.4), Math.floor(data.length * 0.6));
    await fs.writeFile(replacedPath, data);

    await startMediaHealthInspection(replacedPath);
    // A fresh, complete download lands under the same name mid-check.
    await fs.copyFile(goodPath, replacedPath);
    await fs.utimes(replacedPath, new Date(), new Date(Date.now() + 5_000));
    await waitForCheck(replacedPath);

    expect(await getSkipRanges(replacedPath)).toEqual([]);
    expect((await getMediaHealthStatus(replacedPath)).report).toBeNull();
  }, 60_000);

  it("lets a clean full check clear a wrong skip recorded during playback", async () => {
    const hiccupPath = path.join(workDir, "hiccup.mp4");
    await fs.copyFile(goodPath, hiccupPath);
    // e.g. a GPU decoder reset made Chromium report a decode error on a healthy file.
    await recordForCurrentFile(hiccupPath, { startSec: 5, endSec: 6 });
    expect(await getSkipRanges(hiccupPath)).toHaveLength(1);

    await startMediaHealthInspection(hiccupPath);
    const status = await waitForCheck(hiccupPath);
    expect(status.report?.verdict).toBe("healthy");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("does not call a slideshow with a long last frame cut off", async () => {
    const slideshowPath = path.join(workDir, "slideshow.mp4");
    execFileSync(systemFfmpeg!, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=0.25:duration=20",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      slideshowPath,
    ]);
    await startMediaHealthInspection(slideshowPath);
    const status = await waitForCheck(slideshowPath);
    expect(status.report?.issues.map((issue) => issue.code)).not.toContain("ends_early");
    expect(status.skipRanges).toEqual([]);
  }, 60_000);

  it("lets a new full check replace one that is still running on another file", async () => {
    const firstPath = path.join(workDir, "first-of-two.mp4");
    const secondPath = path.join(workDir, "second-of-two.mp4");
    await fs.copyFile(goodPath, firstPath);
    await fs.copyFile(goodPath, secondPath);

    await startMediaHealthInspection(firstPath);
    await startMediaHealthInspection(secondPath);

    expect((await waitForCheck(firstPath)).inspectJob?.state).toBe("cancelled");
    expect((await waitForCheck(secondPath)).inspectJob?.state).toBe("done");
  }, 60_000);

  // Like FFmpeg being killed (e.g. out of memory) or told to quit right after its first frame.
  it.skipIf(process.platform === "win32").each([
    {
      name: "killed",
      script:
        'echo "[Parsed_showinfo_0 @ 0x0] n:   0 pts:      0 pts_time:0 duration_time:0.0333" >&2\nkill -KILL $$',
    },
    {
      name: "missing a decoder",
      script:
        'echo "[vist#0:0/h264] Decoder (codec h264) not found for input stream #0:0" >&2\nexit 1',
    },
    {
      name: "missing a decoder (FFmpeg 6.1+)",
      script:
        'echo "[vist#0:0/none @ 0x0] [error] Decoding requested, but no decoder found for: hevc" >&2\nexit 234',
    },
    {
      name: "told to quit",
      script:
        'echo "[Parsed_showinfo_0 @ 0x0] n:   0 pts:      0 pts_time:0 duration_time:0.0333" >&2\necho "Exiting normally, received signal 15." >&2\nexit 255',
    },
    {
      // The drive failed mid-read; FFmpeg still exits normally with the frames so far.
      name: "cut short by a drive read error",
      script:
        'echo "[Parsed_showinfo_0 @ 0x0] n:   0 pts:      0 pts_time:0 duration_time:0.0333" >&2\necho "[in#0/mp4 @ 0x0] [error] Error during demuxing: Input/output error" >&2\nexit 0',
    },
  ])(
    "keeps the damage map when FFmpeg is $name mid-check",
    async ({ name, script }) => {
      const stoppedPath = path.join(workDir, `stopped-${name.replace(/\W+/g, "-")}.mp4`);
      await fs.copyFile(goodPath, stoppedPath);
      await recordForCurrentFile(stoppedPath, { startSec: 5, endSec: 6 });
      const before = await getSkipRanges(stoppedPath);
      expect(before).toHaveLength(1);
      const standIn = path.join(workDir, `stopped-ffmpeg-${name.replace(/\W+/g, "-")}.sh`);
      await fs.writeFile(standIn, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      binaryOverride.ffmpegPath = standIn;
      try {
        await startMediaHealthInspection(stoppedPath);
        const status = await waitForCheck(stoppedPath);
        expect(status.inspectJob?.state).toBe("error");
        expect(status.skipRanges).toEqual(before);
      } finally {
        binaryOverride.ffmpegPath = null;
      }
    },
    60_000
  );

  /** Runs a full check of the 20 s clip while FFmpeg reports exactly these frames and errors. */
  async function checkWithDecodeLog(name: string, log: string[]): Promise<MediaHealthStatus> {
    const filePath = path.join(workDir, `${name}.mp4`);
    await fs.copyFile(goodPath, filePath);
    const logPath = path.join(workDir, `${name}.log`);
    await fs.writeFile(logPath, `${log.join("\n")}\n`);
    const standIn = path.join(workDir, `${name}-ffmpeg.sh`);
    await fs.writeFile(standIn, `#!/bin/sh\ncat "${logPath}" >&2\n`, { mode: 0o755 });
    binaryOverride.ffmpegPath = standIn;
    try {
      await startMediaHealthInspection(filePath);
      return await waitForCheck(filePath);
    } finally {
      binaryOverride.ffmpegPath = null;
    }
  }
  const frameLine = (sec: number, durationSec: number) =>
    `[Parsed_showinfo_0 @ 0x0] [info] n: 0 pts: 0 pts_time:${sec} duration_time:${durationSec}`;
  const errorLine = "[h264 @ 0x0] [error] Invalid NAL unit size (0 > 2026).";

  it.skipIf(process.platform === "win32")(
    "does not turn one lost slideshow frame into a long skip",
    async () => {
      // 0.5 fps: every frame is 2 s apart; the frame at 12 s is lost.
      const log: string[] = [];
      for (let sec = 0; sec < 20; sec += 2) {
        if (sec === 12) {
          log.push(errorLine);
          continue;
        }
        log.push(frameLine(sec, 2));
      }
      const status = await checkWithDecodeLog("slideshow-lost-frame", log);
      expect(status.inspectJob?.state).toBe("done");
      for (const range of status.skipRanges) {
        expect(range.endSec - range.startSec).toBeLessThanOrEqual(6);
      }
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "does not call a frame held on screen on purpose missing footage",
    async () => {
      // 6 fps; one bad frame at 3.33 s, and the frame at 6.5 s stays up until 16.67 s.
      const log: string[] = [];
      for (let frame = 0; frame <= 39; frame += 1) {
        const sec = Number((frame / 6).toFixed(4));
        if (frame === 20) {
          log.push(errorLine);
          continue;
        }
        log.push(frameLine(sec, frame === 39 ? 10.1667 : 0.1667));
      }
      for (let frame = 100; frame < 120; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), 0.1667));
      }
      const status = await checkWithDecodeLog("held-frame", log);
      expect(status.inspectJob?.state).toBe("done");
      for (const range of status.skipRanges) {
        expect(range.endSec).toBeLessThan(8);
      }
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "does not call a held frame missing footage when an error follows it",
    async () => {
      // 6 fps; the frame at 6.5 s stays up until 16.67 s and the next packet is slightly off.
      const log: string[] = [];
      for (let frame = 0; frame <= 39; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), frame === 39 ? 10.1667 : 0.1667));
      }
      log.push(errorLine);
      for (let frame = 100; frame < 120; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), 0.1667));
      }
      const status = await checkWithDecodeLog("held-frame-then-error", log);
      expect(status.inspectJob?.state).toBe("done");
      expect(status.skipRanges).toEqual([]);
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "notices a cut-off end even after an early frame with a bogus long duration",
    async () => {
      // 6 fps; the frame at 1 s claims to last 19 s, and decoding stops at 12 s of 20 s.
      const log: string[] = [];
      for (let frame = 0; frame <= 72; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), frame === 6 ? 19 : 0.1667));
      }
      const status = await checkWithDecodeLog("bogus-duration-cut", log);
      expect(status.inspectJob?.state).toBe("done");
      expect(status.report?.issues.map((issue) => issue.code)).toContain("ends_early");
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "ignores frame and error look-alikes in a title or comment",
    async () => {
      // Metadata is printed in [info] records and may hold any text; decoding stops at 12 s.
      const log = [
        "[info]     title           : pts_time:100",
        "[info]     comment         : [Parsed_showinfo_0 @ 0x0] [info] n: 9 pts: 0 pts_time:100",
        "[info]     artist          : [error] sample: Input/output error",
      ];
      for (let frame = 0; frame <= 72; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), 0.1667));
      }
      const status = await checkWithDecodeLog("metadata-look-alikes", log);
      expect(status.inspectJob?.state).toBe("done");
      expect(status.report?.issues.map((issue) => issue.code)).toContain("ends_early");
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "reads a record that follows FFmpeg's status line on the same line",
    async () => {
      // A status line ends in a lone \r; a drive read error after a stalled read follows one.
      const log: string[] = [];
      for (let frame = 0; frame <= 48; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), 0.1667));
      }
      log.push(
        "[info] frame=   49 fps=0.0 q=-0.0 size=N/A time=00:00:08.00 bitrate=N/A speed=16x    \r[in#0/mp4 @ 0x0] [error] Error during demuxing: Input/output error"
      );
      const status = await checkWithDecodeLog("status-line-then-read-error", log);
      expect(status.inspectJob?.state).toBe("error");
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "does not take a title that mentions a signal for FFmpeg being told to quit",
    async () => {
      const log = ["[info]     title           : The worker received signal 15"];
      for (let frame = 0; frame <= 120; frame += 1) {
        log.push(frameLine(Number((frame / 6).toFixed(4)), 0.1667));
      }
      const status = await checkWithDecodeLog("signal-title", log);
      expect(status.inspectJob?.state).toBe("done");
    },
    60_000
  );

  it.skipIf(process.platform === "win32")(
    "does not read records out of a file name with line breaks",
    async () => {
      // FFmpeg prints the path verbatim in its input header.
      const oddPath = path.join(
        workDir,
        "x\n[error] Read error\n[Parsed_showinfo_0 @ 0x1] [info] n: 0 pts: 0 pts_time:500 \n.mp4"
      );
      await fs.copyFile(goodPath, oddPath);
      await startMediaHealthInspection(oddPath);
      const status = await waitForCheck(oddPath);
      expect(status.inspectJob?.state).toBe("done");
      expect(status.report?.verdict).toBe("healthy");
    },
    60_000
  );

  it("says a missing file is missing", async () => {
    const missingPath = path.join(workDir, "does-not-exist.mp4");
    await startMediaHealthInspection(missingPath);
    const status = await waitForCheck(missingPath);
    expect(status.report?.verdict).toBe("missing");
  });
});
