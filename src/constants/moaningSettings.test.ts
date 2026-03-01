import { expect, it } from "vitest";
import { normalizeMoaningQueue, playableVoices } from "./moaningSettings";
it("preserves old voices and excludes a voice if any of its tags are muted", () => {
  const queue = normalizeMoaningQueue([
    { id: "a", filePath: "a", name: "a" },
    { id: "b", filePath: "b", name: "b", tags: [" Soft ", "soft", "laughing", 42] },
  ]);
  expect(queue[1]?.tags).toEqual(["soft", "laughing"]);
  expect(playableVoices(queue, undefined)).toEqual(queue);
  expect(playableVoices(queue, ["laughing"])).toEqual([queue[0]]);
  expect(playableVoices(queue, [""])).toEqual([queue[1]]);
  expect(playableVoices(queue, ["", "SOFT"])).toEqual([]);
});
