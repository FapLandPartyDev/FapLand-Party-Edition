// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { scanBeatWindow } from "./beatSync";
import { estimateSync } from "../../src/utils/beatSync";
import { matchLiveSection } from "../../src/utils/liveBeatSync";

const available = spawnSync("ffmpeg", ["-version"]).status === 0;
it.skipIf(!available).each([
  [
    "320x180",
    "drawbox=x=72:y=82:w=16:h=16:color=white:t=fill:enable='lt(mod(t,0.5),0.08)'",
    0.25,
    0.5,
    false,
  ],
  [
    "180x320",
    "geq=lum='if(lt(abs(Y-240),8)*lt(abs(X-90-(mod(T+0.21,0.5)-0.25)*400),8),235,16)':cb=128:cr=128,select='if(lt(t,6),1,mod(n,2))'",
    0.5,
    0.75,
    true,
  ],
] as const)(
  "measures off-center hits at actual presentation times in %s",
  async (size, filter, x, y, variable) => {
    const dir = mkdtempSync(path.join(tmpdir(), "beat-sync-"));
    try {
      const file = path.join(dir, "sample.mkv");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=black:s=${size}:r=50:d=14`,
        "-vf",
        filter,
        "-fps_mode",
        "vfr",
        "-c:v",
        "ffv1",
        file,
      ]);
      const sample = await scanBeatWindow("ffmpeg", file, 1230, 10000, { x, y, size: 0.08 });
      expect(sample.variable).toBe(variable);
      expect(sample.hits.length).toBeGreaterThanOrEqual(19);
      const actions = Array.from({ length: 50 }, (_, i) => ({
        at: i * 250 + 190,
        pos: i % 2 ? 0 : 100,
      }));
      const result = estimateSync([sample], actions, "low");
      expect(result?.shift).toBeGreaterThanOrEqual(80);
      expect(result?.shift).toBeLessThanOrEqual(120);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  20000
);

it.skipIf(!available)(
  "finds a 700 ms section shift from an irregular sequence of video flashes",
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "live-beat-"));
    try {
      const file = path.join(dir, "rhythm.mkv");
      const beats = [
        320, 920, 1520, 1820, 2120, 2960, 3320, 4040, 4860, 5120, 5580, 6260, 6660, 7460, 7940,
        8300, 9040, 9620, 10020, 10780,
      ];
      const flashes = beats
        .map((at) => `between(n,${(at + 660) / 20},${(at + 720) / 20})`)
        .join("+");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=black:s=160x90:r=50:d=12",
        "-vf",
        `drawbox=x=70:y=35:w=20:h=20:color=white:t=fill:enable='${flashes}'`,
        "-c:v",
        "ffv1",
        file,
      ]);
      const sample = await scanBeatWindow("ffmpeg", file, 0, 12000, { x: 0.5, y: 0.5, size: 0.1 });
      const script = beats.flatMap((at, i) => [
        { at: (at + (beats[i - 1] ?? 0)) / 2, pos: 100 },
        { at, pos: 0 },
      ]);
      script.push({ at: 11200, pos: 100 });
      expect(matchLiveSection(sample, script, "auto")).toMatchObject({ shift: 700, target: "low" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  20000
);
