import { describe, expect, it } from "vitest";
import { pickConverterVideoResource } from "./sourceResource";

describe("pickConverterVideoResource", () => {
  it("prefers the first enabled resource with a video", () => {
    const picked = pickConverterVideoResource([
      { id: "a", disabled: true, videoUri: "a.mp4" },
      { id: "b", disabled: false, videoUri: " " },
      { id: "c", disabled: false, videoUri: "c.mp4" },
    ]);
    expect(picked?.id).toBe("c");
  });

  it("falls back to a disabled resource with a video", () => {
    expect(pickConverterVideoResource([{ id: "a", disabled: true, videoUri: "a.mp4" }])?.id).toBe(
      "a"
    );
  });

  it("returns null when no resource has a video", () => {
    expect(pickConverterVideoResource([{ id: "a", disabled: false, videoUri: "" }])).toBeNull();
    expect(pickConverterVideoResource([])).toBeNull();
    expect(pickConverterVideoResource(null)).toBeNull();
  });
});
