import { expect, it } from "vitest";
import { extendEvidence, matchLiveSection, scanLiveSection } from "./liveBeatSync";

const beats = Array.from(
  { length: 90 },
  (_, i) => i * 500 + [0, 130, -70, 90, -120, 10, 70, -30, 0][i % 9]
);
const actions = beats.flatMap((at, i) => [
  { at: (at + (beats[i - 1] ?? -500)) / 2, pos: 100 },
  { at, pos: 0 },
]);
it.each([-2000, -700, 700, 2000])(
  "finds the right section at %i ms despite a missed and extra flash",
  (shift) => {
    const hits = beats
      .map((at, i) => at + shift + ((i % 3) - 1) * 10)
      .filter((at) => at >= 6000 && at < 18000);
    hits.splice(4, 1);
    hits.splice(10, 0, hits[9] + 170);
    const match = matchLiveSection({ start: 6000, end: 18000, hits }, actions, "auto");
    expect(match?.target).toBe("low");
    expect(match?.shift).toBe(shift);
  }
);

it("waits for more context when both sections match, without double counting the overlap", () => {
  const times = Array.from(
    { length: 80 },
    (_, i) => i * 500 + (i >= 35 ? [0, 120, -100, 60, -90][i % 5] : 0)
  );
  const script = times.map((at) => ({ at, pos: 0 }));
  const sample = (start: number) => ({
    start,
    end: start + 12000,
    hits: times.map((at) => at + 700).filter((at) => at >= start && at < start + 12000),
  });
  const first = sample(4000);
  expect(matchLiveSection(first, script, "all")).toBeNull();
  const combined = extendEvidence(first, sample(12000));
  expect(combined.hits).toEqual(times.map((t) => t + 700).filter((t) => t >= 4000 && t < 24000));
  expect(matchLiveSection(combined, script, "all")?.shift).toBe(700);
});

it("combines sparse scans that individually have too few beats", () => {
  const sparse = [1200, 2800, 4600, 6300, 8600, 10300, 12700, 14100, 16000, 18500];
  const script = sparse.map((at) => ({ at, pos: 0 }));
  const sample = (start: number) => ({
    start,
    end: start + 12000,
    hits: sparse.map((at) => at - 700).filter((at) => at >= start && at < start + 12000),
  });
  const first = sample(0),
    second = sample(8000);
  expect(matchLiveSection(first, script, "all")).toBeNull();
  expect(matchLiveSection(second, script, "all")).toBeNull();
  expect(matchLiveSection(extendEvidence(first, second), script, "all")?.shift).toBe(-700);
});

it("does not choose between equally plausible low and high beats", () => {
  const script = beats.flatMap((at) => [
    { at: at - 120, pos: 100 },
    { at, pos: 0 },
  ]);
  const sample = {
    start: 6000,
    end: 18000,
    hits: beats.map((at) => at + 700).filter((at) => at >= 6000 && at < 18000),
  };
  expect(matchLiveSection(sample, script, "auto")).toBeNull();
  expect(matchLiveSection(sample, script, "low")?.shift).toBe(700);
  expect(matchLiveSection(sample, script, "high")?.shift).toBe(820);
});

it.each([-700, 700])("limits both fresh and accumulated searches for a %i ms shift", (shift) => {
  const sample = (start: number) => ({
    start,
    end: start + 12000,
    hits: beats.map((at) => at + shift).filter((at) => at >= start && at < start + 12000),
  });
  expect(scanLiveSection(sample(0), sample(8000), actions, "auto", 500).match).toBeNull();
  expect(scanLiveSection(sample(0), sample(8000), actions, "auto", 700).match?.shift).toBe(shift);
});

it("resolves a repeating 1, 2, 1-2-3 passage by excluding the other cycle", () => {
  const times = Array.from(
    { length: 60 },
    (_, i) => Math.floor(i / 5) * 2600 + [0, 600, 1200, 1500, 1800][i % 5]
  );
  const script = times.map((at) => ({ at, pos: 0 }));
  const sample = {
    start: 5000,
    end: 17000,
    hits: times.map((at) => at + 700).filter((at) => at >= 5000 && at < 17000),
  };
  expect(scanLiveSection(null, sample, script, "all").ambiguous).toBe(true);
  expect(scanLiveSection(null, sample, script, "all", 1000).match?.shift).toBe(700);
});
