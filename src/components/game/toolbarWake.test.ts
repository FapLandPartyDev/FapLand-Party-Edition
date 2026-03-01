import { describe, expect, it } from "vitest";
import { shouldWakeToolbarOnKey } from "./toolbarWake";

describe("shouldWakeToolbarOnKey", () => {
  it("wakes a hidden, mounted toolbar when nothing modal is open", () => {
    expect(
      shouldWakeToolbarOnKey({ toolbarVisible: false, toolbarMounted: true, modalOpen: false })
    ).toBe(true);
  });

  it("never wakes (or consumes Tab) behind an open dialog such as Haptics Controls", () => {
    expect(
      shouldWakeToolbarOnKey({ toolbarVisible: false, toolbarMounted: true, modalOpen: true })
    ).toBe(false);
  });

  it("never consumes Tab when no toolbar is mounted (missing-video screen)", () => {
    expect(
      shouldWakeToolbarOnKey({ toolbarVisible: false, toolbarMounted: false, modalOpen: false })
    ).toBe(false);
  });

  it("does nothing while the toolbar is already visible", () => {
    expect(
      shouldWakeToolbarOnKey({ toolbarVisible: true, toolbarMounted: true, modalOpen: false })
    ).toBe(false);
  });
});
