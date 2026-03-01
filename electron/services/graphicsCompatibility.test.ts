// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { FFMPEG_GPU_PREFERENCE_KEY } from "../../src/constants/debugSettings";
import {
  GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED_KEY,
  GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_VSYNC_ENABLED_KEY,
  GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY,
  GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY,
  GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED_KEY,
  GRAPHICS_SAFE_MODE_ENABLED_KEY,
} from "../../src/constants/graphicsSettings";
import {
  applyGraphicsCompatibilityFlags,
  LINUX_VAAPI_DECODE_FEATURES,
  LINUX_VAAPI_ZERO_COPY_FEATURE,
  mergeFeatureList,
  shouldEnableLinuxVaapiDecode,
  persistGraphicsCompatibilityStartupSetting,
  readGraphicsCompatibilitySettings,
} from "./graphicsCompatibility";

const NO_GPU_DETECTION = { readGpuVendors: () => [] as string[] };

const defaultSettings = {
  safeModeEnabled: false,
  disableZeroCopyEnabled: false,
  disableGpuBlocklistOverrideEnabled: false,
  disableGpuRasterizationEnabled: false,
  disableGpuCompositingEnabled: false,
  disableAcceleratedVideoDecodeEnabled: false,
  disableGpuShaderDiskCacheEnabled: false,
  disableAcceleratedVideoEncodeEnabled: false,
  disableGpuVsyncEnabled: false,
  forceAngleOpenGL: false,
  disableWebgl2: false,
};

describe("graphicsCompatibility", () => {
  it("keeps the fast GPU switches by default", () => {
    const appendSwitch = vi.fn();
    const disableHardwareAcceleration = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      { commandLine: { appendSwitch }, disableHardwareAcceleration },
      defaultSettings,
      NO_GPU_DETECTION
    );

    expect(disableHardwareAcceleration).not.toHaveBeenCalled();
    expect(applied.appendedSwitches).toEqual([
      "enable-gpu-rasterization",
      "enable-zero-copy",
      "ignore-gpu-blocklist",
    ]);
    expect(appendSwitch).toHaveBeenCalledWith("enable-gpu-rasterization", undefined);
    expect(appendSwitch).toHaveBeenCalledWith("enable-zero-copy", undefined);
    expect(appendSwitch).toHaveBeenCalledWith("ignore-gpu-blocklist", undefined);
  });

  it("omits zero-copy and GPU blocklist override when configured", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableZeroCopyEnabled: true,
        disableGpuBlocklistOverrideEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toEqual(["enable-gpu-rasterization"]);
    expect(appendSwitch).not.toHaveBeenCalledWith("enable-zero-copy", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("ignore-gpu-blocklist", undefined);
  });

  it("disables hardware acceleration before app ready when safe mode is enabled", () => {
    const disableHardwareAcceleration = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch: vi.fn() },
        disableHardwareAcceleration,
      },
      {
        ...defaultSettings,
        safeModeEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1);
    expect(applied.hardwareAccelerationDisabled).toBe(true);
  });

  it("omits gpu rasterization switch when disableGpuRasterizationEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableGpuRasterizationEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).not.toContain("enable-gpu-rasterization");
    expect(appendSwitch).not.toHaveBeenCalledWith("enable-gpu-rasterization", undefined);
  });

  it("appends disable-gpu-compositing when disableGpuCompositingEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableGpuCompositingEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-gpu-compositing");
    expect(appendSwitch).toHaveBeenCalledWith("disable-gpu-compositing", undefined);
  });

  it("appends disable-accelerated-video-decode when disableAcceleratedVideoDecodeEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableAcceleratedVideoDecodeEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-accelerated-video-decode");
    expect(appendSwitch).toHaveBeenCalledWith("disable-accelerated-video-decode", undefined);
  });

  it("does not append disable switches when all settings are false", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      defaultSettings,
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).not.toContain("disable-gpu-compositing");
    expect(applied.appendedSwitches).not.toContain("disable-accelerated-video-decode");
    expect(applied.appendedSwitches).not.toContain("disable-gpu-shader-disk-cache");
    expect(applied.appendedSwitches).not.toContain("disable-accelerated-video-encode");
    expect(applied.appendedSwitches).not.toContain("disable-gpu-vsync");
    expect(applied.appendedSwitches).not.toContain("use-angle=gl");
    expect(applied.appendedSwitches).not.toContain("disable-webgl2");
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-gpu-compositing", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-accelerated-video-decode", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-gpu-shader-disk-cache", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-accelerated-video-encode", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-gpu-vsync", undefined);
    expect(appendSwitch).not.toHaveBeenCalledWith("use-angle", "gl");
    expect(appendSwitch).not.toHaveBeenCalledWith("disable-webgl2", undefined);
  });

  it("reads settings from the store", () => {
    const values = new Map<string, unknown>([
      [GRAPHICS_SAFE_MODE_ENABLED_KEY, true],
      [GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY, "true"],
      [GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED_KEY, false],
      [GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED_KEY, "true"],
      [GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED_KEY, true],
      [GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED_KEY, false],
      [GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED_KEY, true],
      [GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED_KEY, "true"],
      [GRAPHICS_DISABLE_GPU_VSYNC_ENABLED_KEY, true],
      [GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED_KEY, false],
      [GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY, "true"],
    ]);

    expect(readGraphicsCompatibilitySettings({ get: (key) => values.get(key) })).toEqual({
      safeModeEnabled: true,
      disableZeroCopyEnabled: true,
      disableGpuBlocklistOverrideEnabled: false,
      disableGpuRasterizationEnabled: true,
      disableGpuCompositingEnabled: true,
      disableAcceleratedVideoDecodeEnabled: false,
      disableGpuShaderDiskCacheEnabled: true,
      disableAcceleratedVideoEncodeEnabled: true,
      disableGpuVsyncEnabled: true,
      forceAngleOpenGL: false,
      disableWebgl2: true,
    });
  });

  it("mirrors graphics settings and GPU preference into the startup store", () => {
    const set = vi.fn();

    expect(
      persistGraphicsCompatibilityStartupSetting(GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY, "true", {
        get: vi.fn(),
        set,
      })
    ).toBe(true);
    expect(set).toHaveBeenCalledWith(GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY, true);

    expect(
      persistGraphicsCompatibilityStartupSetting(FFMPEG_GPU_PREFERENCE_KEY, "gpu:2", {
        get: vi.fn(),
        set,
      })
    ).toBe(true);
    expect(set).toHaveBeenCalledWith(FFMPEG_GPU_PREFERENCE_KEY, "gpu:2");

    expect(
      persistGraphicsCompatibilityStartupSetting(FFMPEG_GPU_PREFERENCE_KEY, "invalid", {
        get: vi.fn(),
        set,
      })
    ).toBe(true);
    expect(set).toHaveBeenCalledWith(FFMPEG_GPU_PREFERENCE_KEY, "default");

    expect(
      persistGraphicsCompatibilityStartupSetting("unrelated.setting", true, {
        get: vi.fn(),
        set,
      })
    ).toBe(false);
  });

  it("appends disable-gpu-shader-disk-cache when disableGpuShaderDiskCacheEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableGpuShaderDiskCacheEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-gpu-shader-disk-cache");
    expect(appendSwitch).toHaveBeenCalledWith("disable-gpu-shader-disk-cache", undefined);
  });

  it("appends disable-accelerated-video-encode when disableAcceleratedVideoEncodeEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableAcceleratedVideoEncodeEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-accelerated-video-encode");
    expect(appendSwitch).toHaveBeenCalledWith("disable-accelerated-video-encode", undefined);
  });

  it("appends disable-gpu-vsync when disableGpuVsyncEnabled is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableGpuVsyncEnabled: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-gpu-vsync");
    expect(appendSwitch).toHaveBeenCalledWith("disable-gpu-vsync", undefined);
  });

  it("appends use-angle=gl when forceAngleOpenGL is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        forceAngleOpenGL: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("use-angle=gl");
    expect(appendSwitch).toHaveBeenCalledWith("use-angle", "gl");
  });

  it("appends disable-webgl2 when disableWebgl2 is true", () => {
    const appendSwitch = vi.fn();

    const applied = applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch },
        disableHardwareAcceleration: vi.fn(),
      },
      {
        ...defaultSettings,
        disableWebgl2: true,
      },
      NO_GPU_DETECTION
    );

    expect(applied.appendedSwitches).toContain("disable-webgl2");
    expect(appendSwitch).toHaveBeenCalledWith("disable-webgl2", undefined);
  });

  it("persists all new graphics keys into the startup store", () => {
    const set = vi.fn();
    const store = { get: vi.fn(), set };

    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED_KEY,
        true,
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED_KEY,
        "true",
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED_KEY,
        false,
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED_KEY,
        true,
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED_KEY,
        "true",
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_DISABLE_GPU_VSYNC_ENABLED_KEY,
        true,
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(
        GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED_KEY,
        false,
        store
      )
    ).toBe(true);
    expect(
      persistGraphicsCompatibilityStartupSetting(GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY, "true", store)
    ).toBe(true);

    expect(set).toHaveBeenCalledTimes(8);
  });
});

describe("Linux VA-API video decode", () => {
  const settings = {
    safeModeEnabled: false,
    disableZeroCopyEnabled: false,
    disableGpuBlocklistOverrideEnabled: false,
    disableGpuRasterizationEnabled: false,
    disableGpuCompositingEnabled: false,
    disableAcceleratedVideoDecodeEnabled: false,
    disableGpuShaderDiskCacheEnabled: false,
    disableAcceleratedVideoEncodeEnabled: false,
    disableGpuVsyncEnabled: false,
    forceAngleOpenGL: false,
    disableWebgl2: false,
  };
  const linuxWith = (vendors: string[]) => ({
    platform: "linux" as const,
    readGpuVendors: () => vendors,
  });
  const fakeApp = () => ({
    commandLine: { appendSwitch: vi.fn() },
    disableHardwareAcceleration: vi.fn(),
  });

  it("is enabled only on Linux when every GPU is AMD or Intel", () => {
    expect(shouldEnableLinuxVaapiDecode(linuxWith(["0x1002"]))).toBe(true);
    expect(shouldEnableLinuxVaapiDecode(linuxWith(["0x8086", "0x1002"]))).toBe(true);
    expect(shouldEnableLinuxVaapiDecode(linuxWith(["0x8086", "0x10de"]))).toBe(false);
    expect(shouldEnableLinuxVaapiDecode(linuxWith([]))).toBe(false);
    expect(
      shouldEnableLinuxVaapiDecode({ platform: "win32", readGpuVendors: () => ["0x1002"] })
    ).toBe(false);
  });

  it("appends the decode features on a supported GPU", () => {
    const electronApp = fakeApp();
    const applied = applyGraphicsCompatibilityFlags(electronApp, settings, linuxWith(["0x1002"]));
    expect(applied.appendedSwitches).toContain(
      `enable-features=${LINUX_VAAPI_DECODE_FEATURES},${LINUX_VAAPI_ZERO_COPY_FEATURE}`
    );
  });

  it("respects the disable-decode setting and Safe Mode", () => {
    const disabled = applyGraphicsCompatibilityFlags(
      fakeApp(),
      { ...settings, disableAcceleratedVideoDecodeEnabled: true },
      linuxWith(["0x1002"])
    );
    expect(disabled.appendedSwitches).toContain("disable-accelerated-video-decode");
    expect(disabled.appendedSwitches.some((s) => s.startsWith("enable-features"))).toBe(false);

    const safe = applyGraphicsCompatibilityFlags(
      fakeApp(),
      { ...settings, safeModeEnabled: true },
      linuxWith(["0x1002"])
    );
    expect(safe.appendedSwitches.some((s) => s.startsWith("enable-features"))).toBe(false);
  });

  it("merges with features that are already enabled", () => {
    const appendSwitch = vi.fn();
    const electronApp = {
      commandLine: {
        appendSwitch,
        getSwitchValue: () => "WaylandWindowDecorations,AcceleratedVideoDecodeLinuxGL",
      },
      disableHardwareAcceleration: vi.fn(),
    };
    applyGraphicsCompatibilityFlags(electronApp, settings, linuxWith(["0x1002"]));
    expect(appendSwitch).toHaveBeenCalledWith(
      "enable-features",
      "WaylandWindowDecorations,AcceleratedVideoDecodeLinuxGL,AcceleratedVideoDecodeLinuxZeroCopyGL"
    );
    expect(mergeFeatureList("", "A,B")).toBe("A,B");
  });

  it("keeps zero-copy video off when Disable Zero-Copy Rendering is on", () => {
    const applied = applyGraphicsCompatibilityFlags(
      fakeApp(),
      { ...settings, disableZeroCopyEnabled: true },
      linuxWith(["0x1002"])
    );
    expect(applied.appendedSwitches).toContain(`enable-features=${LINUX_VAAPI_DECODE_FEATURES}`);
    expect(applied.appendedSwitches).toContain(`disable-features=${LINUX_VAAPI_ZERO_COPY_FEATURE}`);
  });

  it("disables zero-copy video even when a launcher enabled it", () => {
    const appendSwitch = vi.fn();
    const switches: Record<string, string> = {
      "enable-features": `Foo,${LINUX_VAAPI_ZERO_COPY_FEATURE}`,
      "disable-features": "Bar",
    };
    applyGraphicsCompatibilityFlags(
      {
        commandLine: { appendSwitch, getSwitchValue: (name: string) => switches[name] ?? "" },
        disableHardwareAcceleration: vi.fn(),
      },
      { ...settings, disableZeroCopyEnabled: true },
      linuxWith(["0x1002"])
    );
    expect(appendSwitch).toHaveBeenCalledWith(
      "enable-features",
      `Foo,${LINUX_VAAPI_DECODE_FEATURES}`
    );
    expect(appendSwitch).toHaveBeenCalledWith(
      "disable-features",
      `Bar,${LINUX_VAAPI_ZERO_COPY_FEATURE}`
    );
  });
});
