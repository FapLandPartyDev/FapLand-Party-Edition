import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { detectHits, sampleMs, type Detector } from "../../src/utils/beatSync";

export async function scanBeatWindow(
  ffmpeg: string,
  file: string,
  start: number,
  duration: number,
  box: Detector,
  signal?: AbortSignal
) {
  // Use presentation timestamps for the sampling grid, including VFR sources.
  const side = "min(iw\\,ih)*" + box.size;
  const crop = `crop=${side}:${side}:iw*${box.x}-ow/2:ih*${box.y}-oh/2`;
  const { stdout, stderr } = await promisify(execFile)(
    ffmpeg,
    [
      "-nostdin",
      "-v",
      "info",
      "-ss",
      String(start / 1000),
      "-protocol_whitelist",
      "file",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-i",
      file,
      "-t",
      String(duration / 1000),
      "-an",
      "-sn",
      "-vf",
      `${crop},scale=4:4:flags=area,showinfo=checksum=0,fps=${1000 / sampleMs}:start_time=0`,
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { signal, encoding: "buffer", timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024 }
  );
  const pts = Array.from(
    stderr.toString().matchAll(/pts_time:\s*([\d.e+-]+)/g),
    (m) => Number(m[1]) * 1000
  );
  const gaps = pts
    .slice(1)
    .map((t, i) => t - pts[i])
    .sort((a, b) => a - b);
  const variable =
    gaps.length > 10 &&
    gaps[Math.floor(gaps.length * 0.95)] - gaps[Math.floor(gaps.length * 0.05)] > 3;
  return { variable, start, end: start + duration, hits: detectHits(stdout, start) };
}
