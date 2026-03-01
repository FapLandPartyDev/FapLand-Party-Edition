// Run with tsx scripts/validate-live-noise.ts. Fixed seed for repeatable noise and dropout tests.
import { matchLiveSection } from "../src/utils/liveBeatSync";
let seed = 3449;
const rand = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
for (const kind of ["irregular", "periodic", "unrelated", "long"]) {
  let good = 0,
    wait = 0,
    wrong = 0;
  for (let trial = 0; trial < 1000; trial++) {
    const end = kind === "long" ? 66000 : 18000;
    const beats: number[] = [];
    for (let at = 300; at < end + 3000; at += kind === "periodic" ? 500 : 240 + rand(36) * 20)
      beats.push(at);
    const script = beats.flatMap((at, i) => [
      { at: (at + (beats[i - 1] ?? 0)) / 2, pos: 100 },
      { at, pos: 0 },
    ]);
    const shift = 10 * (rand(401) - 200);
    const hits = beats
      .map((t) => t + shift + (rand(5) - 2) * 10)
      .filter((t) => t > 6000 && t < end && rand(100) >= 5);
    if (kind === "unrelated") {
      hits.length = 0;
      for (let t = 6200; t < end; t += 240 + rand(36) * 20) hits.push(t);
    }
    const extra = 6100 + rand(end - 6200);
    if (hits.every((t) => Math.abs(t - extra) > 120)) hits.push(extra);
    hits.sort((a, b) => a - b);
    const r = matchLiveSection({ start: 6000, end, hits }, script, "auto");
    if (!r) wait++;
    else if (
      kind !== "periodic" &&
      kind !== "unrelated" &&
      r.target === "low" &&
      Math.abs(r.shift - shift) <= 20
    )
      good++;
    else {
      wrong++;
      if (wrong < 3) console.log(kind, trial, shift, r);
    }
  }
  console.log({ kind, good, wait, wrong });
  if (wrong || ((kind === "irregular" || kind === "long") && good < 950)) process.exitCode = 1;
}
