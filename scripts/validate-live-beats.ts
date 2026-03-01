// Run with tsx scripts/validate-live-beats.ts <new output directory>. Requires FFmpeg.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scanBeatWindow } from "../electron/services/beatSync";
import { scanLiveSection } from "../src/utils/liveBeatSync";
import type { BeatWindow } from "../src/utils/beatSync";

const dir = process.argv[2];
if (!dir) throw Error("Specify a new output directory");
mkdirSync(dir);
function pattern(gap: (i: number, t: number) => number) {
  const times: number[] = [];
  for (let t = 300; t < 27000; t += gap(times.length, t)) times.push(t);
  return times;
}
let seed = 137;
const random = pattern(() => 240 + 20 * ((seed = (seed * 16807) % 2147483647) % 36));
const groups = pattern((i) => [600, 600, 300, 300, 800][i % 5]);
const regular = pattern(() => 500);
const cases = [
  { name: "01-regular-ambiguous", beats: regular, shift: 700, wait: true },
  { name: "02-one-two-one-two-three", beats: groups, shift: 700, wait: true },
  {
    name: "03-syncopated",
    beats: pattern((i) => [240, 480, 720, 240, 480, 600, 960][i % 7]),
    shift: -700,
  },
  { name: "04-random", beats: random, shift: 0 },
  { name: "05-speed-up", beats: pattern((i) => Math.max(180, 900 - 20 * i)), shift: 480 },
  {
    name: "06-bursts-with-pauses",
    beats: pattern((i) => [180, 220, 140, 320, 480, 1600, 240, 240, 900][i % 9]),
    shift: -960,
  },
  { name: "07-late-limit", beats: random, shift: 2000 },
  { name: "08-early-limit", beats: random, shift: -2000 },
  { name: "09-missing-and-extra", beats: random, shift: 700, noisy: true },
  { name: "10-unrelated", beats: random, shift: 0, unrelated: true, wait: true },
  { name: "11-static", beats: random, shift: 0, blank: true, wait: true },
  {
    name: "12-repetition-then-change",
    beats: pattern((i, t) => (t < 13000 ? 500 : [240, 640, 420, 820, 360][i % 5])),
    shift: 700,
    initialWait: true,
  },
  { name: "13-portrait-vfr", beats: random, shift: -700, portrait: true },
  { name: "14-drift", beats: random, shift: 300, drift: true },
  {
    name: "15-sparse",
    beats: pattern((i) => [1600, 2200, 1840, 1460, 2000, 1720, 2100, 1820][i % 8]),
    shift: 700,
    initialWait: true,
  },
  {
    name: "16-one-two-one-two-three-break",
    beats: pattern((i) => [600, 600, 300, 300, i % 10 === 4 ? 800 : 1200][i % 5]),
    shift: 700,
  },
];
async function validate() {
  const report = [
    "Case | Expected shift (ms) | Measured at 0–12 / 8–20 / 12–24 s (ms) | Result",
    "---|---|---|---",
  ];
  for (const c of cases) {
    const base = join(dir, c.name);
    const actions = c.beats.flatMap((at, i) => [
      { at: (at + (c.beats[i - 1] ?? 0)) / 2, pos: 100 },
      { at, pos: 0 },
    ]);
    writeFileSync(
      base + ".funscript",
      JSON.stringify({ version: "1.0", inverted: false, range: 100, actions })
    );
    const hits = c.blank
      ? []
      : (c.unrelated ? groups : c.beats)
          .map((at) => at + c.shift + (c.drift ? Math.round(at / 8000) * 20 : 0))
          .filter((_, i) => !c.noisy || i % 12 !== 5);
    if (c.noisy) hits.push(7440, 17540);
    const on = hits.map((at) => `between(n,${at / 20 - 2},${at / 20 + 1})`).join("+") || "0";
    const [w, h] = c.portrait ? [270, 480] : [480, 270];
    const x = c.portrait ? 134 : 240,
      y = c.portrait ? 360 : 134;
    const filters = [
      `drawbox=x=${x - 19}:y=${y - 19}:w=38:h=38:color=0x638392:t=2`,
      `drawbox=x=${x - 11}:y=${y - 11}:w=22:h=22:color=0x63ffe5:t=fill:enable='${on}'`,
      "drawbox=x=0:y=ih-6:w=iw:h=6:color=0x345573:t=fill",
      "drawgrid=w=iw/24:h=ih:t=1:c=white@0.045",
    ];
    if (c.portrait) filters.push("select='if(lt(mod(t,6),3),1,not(mod(n,2)))'");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `color=c=0x101c32:s=${w}x${h}:r=50:d=24`,
      "-vf",
      filters.join(","),
      "-fps_mode",
      "vfr",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      base + ".mp4",
    ]);
    let evidence: BeatWindow | null = null;
    const measured = [];
    let ok = true;
    for (const start of [0, 8000, 12000]) {
      const sample = await scanBeatWindow("ffmpeg", base + ".mp4", start, 12000, {
        x: x / w,
        y: y / h,
        size: 0.05,
      });
      if (c.portrait && !sample.variable) throw Error("Expected variable timestamps");
      const scan = scanLiveSection(evidence, sample, actions, "auto");
      const result = scan.match;
      evidence = scan.evidence;
      measured.push(result?.shift ?? "wait");
      const expected = c.shift + (c.drift ? (start + 6000) / 400 : 0);
      ok &&=
        c.wait || (c.initialWait && start === 0)
          ? !result
          : !!result && Math.abs(result.shift - expected) <= 20 && result.target === "low";
    }
    const row = [
      c.name,
      c.wait ? "wait" : c.drift ? "300 to 360" : c.shift,
      measured.join(" / "),
      ok ? "PASS" : "FAIL",
    ].join(" | ");
    report.push(row);
    console.log(row);
    if (!ok) process.exitCode = 1;
  }
  writeFileSync(
    join(dir, "README.md"),
    [
      "# Live beat sync validation",
      "",
      "Each MP4 has a matching funscript. Use Auto with the default 5% box centered on the outlined square. The portrait target is at 50% across and 75% down. Positive means the script needs to play later. Cases 01 and 02 have multiple equally valid offsets. Case 16 breaks the tie by varying the pause between groups. The initial scan should wait in cases 12 and 15. The measurements below use overlapping FFmpeg scans. The tolerance is one 20 ms frame. No physical device is required.",
      "",
      ...report,
    ].join("\n")
  );
}
void validate();
