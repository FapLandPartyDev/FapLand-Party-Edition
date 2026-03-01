import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ENHANCEMENT_PATTERNS } from "./haptics/enhancementPatterns";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("./trpc", () => ({
  trpc: { store: { get: { query: mocks.get }, set: { mutate: mocks.set } } },
}));
import {
  readScriptEnhancement,
  saveScriptEnhancement,
  readGlobalScriptEnhancementEnabled,
  saveGlobalScriptEnhancementEnabled,
  SCRIPT_ENHANCEMENT_ENABLED_KEY,
  readEnhancementSpeedProfile,
  saveEnhancementSpeedProfile,
  readEnhancementPatterns,
  saveEnhancementPattern,
  SCRIPT_ENHANCEMENT_PATTERNS_KEY,
  flattenScriptEnhancements,
} from "./scriptEnhancementSettings";

describe("per-script enhancement persistence", () => {
  it("saves delimited intensity and its toggle separately for each script", async () => {
    mocks.set.mockResolvedValue(undefined);
    const a = { enabled: true, wildness: 0, delimited: 35, delimitedEnabled: true };
    const b = { enabled: true, wildness: 0, delimited: 80, delimitedEnabled: false };
    await saveScriptEnhancement("delimited-a", a);
    await saveScriptEnhancement("delimited-b", b);
    expect(await readScriptEnhancement("delimited-a")).toEqual(a);
    expect(await readScriptEnhancement("delimited-b")).toEqual(b);
    await saveScriptEnhancement("delimited-a", { ...a, delimitedEnabled: false });
    expect(await readScriptEnhancement("delimited-a")).toEqual({ ...a, delimitedEnabled: false });
    expect(await readScriptEnhancement("delimited-b")).toEqual(b);
  });

  it("reads a saved legacy script with its original intensity and enable state", async () => {
    mocks.get.mockResolvedValue({ enabled: true, wildness: 70, engine: "legacy" });
    expect(await readScriptEnhancement("engine-choice")).toEqual({ enabled: true, wildness: 70 });
  });

  it("persists concurrent pattern changes without overwriting earlier choices", async () => {
    mocks.get.mockResolvedValue({ variation: false });
    mocks.set.mockResolvedValue(undefined);
    expect(await readEnhancementPatterns()).toEqual({
      ...DEFAULT_ENHANCEMENT_PATTERNS,
      variation: false,
    });
    await Promise.all([
      saveEnhancementPattern("beatPunch", false),
      saveEnhancementPattern("doubleRebound", true),
    ]);
    const value = {
      ...DEFAULT_ENHANCEMENT_PATTERNS,
      beatPunch: false,
      variation: false,
      doubleRebound: true,
    };
    expect(mocks.set).toHaveBeenLastCalledWith({ key: SCRIPT_ENHANCEMENT_PATTERNS_KEY, value });
    expect(await readEnhancementPatterns()).toEqual(value);
  });

  it("loads defaults once, then persists and caches each script independently", async () => {
    mocks.get.mockClear();
    mocks.get.mockResolvedValue(undefined);
    expect(await readScriptEnhancement("one.funscript")).toEqual({ enabled: false, wildness: 50 });
    await readScriptEnhancement("one.funscript");
    expect(mocks.get).toHaveBeenCalledTimes(2);
    mocks.set.mockResolvedValue(undefined);
    await saveScriptEnhancement("one.funscript", { enabled: true, wildness: 77 });
    expect(mocks.set).toHaveBeenCalledWith({
      key: expect.stringContaining("one%2Efunscript"),
      value: { enabled: true, wildness: 77 },
    });
    expect(await readScriptEnhancement("one.funscript")).toEqual({ enabled: true, wildness: 77 });
    expect(await readScriptEnhancement("two.funscript")).toEqual({ enabled: false, wildness: 50 });
  });

  it("retains the working settings if saving fails", async () => {
    mocks.get.mockResolvedValue({ enabled: true, wildness: 65 });
    await readScriptEnhancement("failed-save");
    mocks.set.mockRejectedValue(new Error("Disk unavailable"));
    await expect(
      saveScriptEnhancement("failed-save", { enabled: false, wildness: 10 })
    ).rejects.toThrow("Disk unavailable");
    expect(await readScriptEnhancement("failed-save")).toEqual({ enabled: true, wildness: 65 });
  });

  it("persists the global master switch independently from per-script settings", async () => {
    mocks.get.mockResolvedValue(undefined);
    mocks.set.mockResolvedValue(undefined);
    expect(await readGlobalScriptEnhancementEnabled()).toBe(true);
    await saveGlobalScriptEnhancementEnabled(false);
    expect(mocks.set).toHaveBeenLastCalledWith({
      key: SCRIPT_ENHANCEMENT_ENABLED_KEY,
      value: false,
    });
    expect(await readGlobalScriptEnhancementEnabled()).toBe(false);
    expect(await readScriptEnhancement("one.funscript")).toEqual({ enabled: true, wildness: 77 });
    await saveGlobalScriptEnhancementEnabled(true);
    expect(await readGlobalScriptEnhancementEnabled()).toBe(true);
  });

  it("persists independent controls and keeps device profiles separate", async () => {
    mocks.set.mockResolvedValue(undefined);
    const controls = {
      enabled: true,
      wildness: 50,
      beatPunch: 90,
      variation: 20,
      phraseLength: 16 as const,
    };
    await saveScriptEnhancement("independent", controls);
    expect(await readScriptEnhancement("independent")).toEqual(controls);
    mocks.get.mockResolvedValue(undefined);
    expect(await readEnhancementSpeedProfile("thehandy")).toEqual({
      preset: "automatic",
      customRate: 1600,
    });
    await saveEnhancementSpeedProfile("multifunplayer", { preset: "custom", customRate: 1250 });
    expect(await readEnhancementSpeedProfile("multifunplayer")).toEqual({
      preset: "custom",
      customRate: 1250,
    });
    expect(await readEnhancementSpeedProfile("thehandy")).toEqual({
      preset: "automatic",
      customRate: 1600,
    });
    mocks.set.mockRejectedValueOnce(new Error("disk"));
    await expect(
      saveEnhancementSpeedProfile("multifunplayer", { preset: "balanced", customRate: 1600 })
    ).rejects.toThrow("disk");
    expect(await readEnhancementSpeedProfile("multifunplayer")).toEqual({
      preset: "custom",
      customRate: 1250,
    });
  });
});

describe("per-script enhancement keys", () => {
  const hardMode =
    "app://media/%2Fhome%2Fuser%2F.config%2Ff-land%2Fhardmode-funscripts%2Ffunscript-hard-mode-1.funscript";
  const stash =
    "app://external/stash?sourceId=s1&purpose=funscript&target=https%3A%2F%2Fstash.example.org%2Fscene%2F9%2Ffunscript";

  it("stores each script under one key without dots", async () => {
    vi.resetModules();
    mocks.get.mockReset().mockResolvedValue(undefined);
    mocks.set.mockReset().mockResolvedValue(undefined);
    const settings = await import("./scriptEnhancementSettings");
    await settings.saveScriptEnhancement(stash, { enabled: true, wildness: 80 });
    const key = `${settings.SCRIPT_ENHANCEMENT_KEY}.${settings.scriptEnhancementEntry(stash)}`;
    expect(key.slice(settings.SCRIPT_ENHANCEMENT_KEY.length + 1)).not.toContain(".");
    expect(mocks.set).toHaveBeenLastCalledWith({ key, value: { enabled: true, wildness: 80 } });
  });

  it("moves split and orphaned entries to dot-free keys once, keeping the readable copy", async () => {
    vi.resetModules();
    const legacy = encodeURIComponent(hardMode);
    const [root, rest] = [
      legacy.slice(0, legacy.indexOf(".")),
      legacy.slice(legacy.indexOf(".") + 1),
    ];
    const [middle] = rest.split(".");
    const stashLegacy = encodeURIComponent(stash).split(".");
    const nested = (path: string[], value: unknown): Record<string, unknown> =>
      path.reduceRight<unknown>((child, key) => ({ [key]: child }), value) as Record<
        string,
        unknown
      >;
    const tree = {
      // An entry that kept the dot in ".config" and was never read again.
      [`${root}.${middle}`]: { funscript: { enabled: true, wildness: 100 } },
      // The same script as the store split it: what the app read and last saved.
      [root]: { [middle!]: { funscript: { enabled: true, wildness: 50, beatPunch: 90 } } },
      ...nested(stashLegacy, { enabled: true, wildness: 100, delimited: 100 }),
    };
    mocks.get.mockReset().mockImplementation(async ({ key }: { key: string }) => {
      if (key === "game.funscript.enhancement") return tree;
      return undefined;
    });
    mocks.set.mockReset().mockResolvedValue(undefined);
    const settings = await import("./scriptEnhancementSettings");

    await settings.readScriptEnhancement(hardMode);
    await settings.readScriptEnhancement(stash);

    expect(mocks.set).toHaveBeenCalledOnce();
    expect(mocks.set).toHaveBeenCalledWith({
      key: "game.funscript.enhancement",
      value: {
        [settings.scriptEnhancementEntry(hardMode)]: {
          enabled: true,
          wildness: 50,
          beatPunch: 90,
        },
        [settings.scriptEnhancementEntry(stash)]: { enabled: true, wildness: 100, delimited: 100 },
      },
    });
  });

  it("leaves already migrated settings untouched", () => {
    const flat = { entry: { enabled: true, wildness: 40 } };
    expect(flattenScriptEnhancements(flat)).toEqual(flat);
  });
});

it("updates inherited settings while keeping explicit opt-outs until reset", async () => {
  vi.resetModules();
  const settings = await import("./scriptEnhancementSettings");
  mocks.get.mockReset().mockResolvedValue(undefined);
  mocks.set.mockReset().mockResolvedValue(undefined);
  const defaults = {
    enabled: true,
    wildness: 50,
    beatPunch: 85,
    variation: 15,
    phraseLength: 4 as const,
  };
  const custom = { enabled: false, wildness: 20 };
  expect((await settings.readScriptEnhancement("existing")).enabled).toBe(false);
  await settings.saveScriptEnhancement("custom", custom);
  await settings.saveScriptEnhancementDefaults(defaults);
  expect(await settings.readScriptEnhancement("existing")).toEqual(defaults);
  expect(await settings.readScriptEnhancement("new")).toEqual(defaults);
  expect(await settings.readScriptEnhancement("custom")).toEqual(custom);
  expect(await settings.resetScriptEnhancement("custom")).toEqual(defaults);
  await settings.saveScriptEnhancement("another", custom);
  mocks.set.mockRejectedValueOnce(new Error("Disk unavailable"));
  await expect(settings.resetAllScriptEnhancements()).rejects.toThrow("Disk unavailable");
  expect(await settings.readScriptEnhancement("another")).toEqual(custom);
  await settings.resetAllScriptEnhancements();
  expect(mocks.set).toHaveBeenLastCalledWith({ key: settings.SCRIPT_ENHANCEMENT_KEY, value: {} });
  expect(await settings.readScriptEnhancement("another")).toEqual(defaults);
});
