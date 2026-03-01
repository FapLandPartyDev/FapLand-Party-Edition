import fs from "node:fs";
import { app } from "electron";
import Store from "electron-store";
import {
  FFMPEG_GPU_PREFERENCE_KEY,
  normalizeFfmpegGpuPreference,
} from "../../src/constants/debugSettings";
import {
  DEFAULT_GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_GPU_VSYNC_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_WEBGL2_ENABLED,
  DEFAULT_GRAPHICS_DISABLE_ZERO_COPY_ENABLED,
  DEFAULT_GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED,
  DEFAULT_GRAPHICS_SAFE_MODE_ENABLED,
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
  normalizeGraphicsBoolean,
} from "../../src/constants/graphicsSettings";

export type GraphicsCompatibilitySettings = {
  safeModeEnabled: boolean;
  disableZeroCopyEnabled: boolean;
  disableGpuBlocklistOverrideEnabled: boolean;
  disableGpuRasterizationEnabled: boolean;
  disableGpuCompositingEnabled: boolean;
  disableAcceleratedVideoDecodeEnabled: boolean;
  disableGpuShaderDiskCacheEnabled: boolean;
  disableAcceleratedVideoEncodeEnabled: boolean;
  disableGpuVsyncEnabled: boolean;
  forceAngleOpenGL: boolean;
  disableWebgl2: boolean;
};

export type GraphicsCompatibilityAppliedFlags = GraphicsCompatibilitySettings & {
  appendedSwitches: string[];
  hardwareAccelerationDisabled: boolean;
};

type ElectronAppLike = {
  disableHardwareAcceleration: () => void;
  commandLine: {
    appendSwitch: (switchName: string, value?: string) => void;
    getSwitchValue?: (switchName: string) => string;
  };
};

function removeFeature(list: string, feature: string): string {
  return list
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry && entry !== feature)
    .join(",");
}

export function mergeFeatureList(existing: string, added: string): string {
  const features = [...existing.split(","), ...added.split(",")]
    .map((feature) => feature.trim())
    .filter(Boolean);
  return [...new Set(features)].join(",");
}

type StoreLike = {
  get: (key: string) => unknown;
  set?: (key: string, value: unknown) => void;
};

const graphicsCompatibilityKeys = new Set([
  GRAPHICS_SAFE_MODE_ENABLED_KEY,
  GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED_KEY,
  GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED_KEY,
  GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED_KEY,
  GRAPHICS_DISABLE_GPU_VSYNC_ENABLED_KEY,
  GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED_KEY,
  GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY,
]);

let cachedGraphicsStore: Store<Record<string, unknown>> | null = null;

export function getStartupGraphicsStore(): Store<Record<string, unknown>> {
  if (cachedGraphicsStore) return cachedGraphicsStore;
  try {
    cachedGraphicsStore = new Store<Record<string, unknown>>({ name: "graphics-startup" });
  } catch (error) {
    console.warn("Falling back to cwd graphics startup store", error);
    cachedGraphicsStore = new Store<Record<string, unknown>>({
      cwd: process.cwd(),
      name: "graphics-startup",
    });
  }
  return cachedGraphicsStore;
}

export function createStartupGraphicsStore(): Store<Record<string, unknown>> {
  return getStartupGraphicsStore();
}

export function readGraphicsCompatibilitySettings(
  store: StoreLike = getStartupGraphicsStore()
): GraphicsCompatibilitySettings {
  return {
    safeModeEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_SAFE_MODE_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_SAFE_MODE_ENABLED,
    disableZeroCopyEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_ZERO_COPY_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_ZERO_COPY_ENABLED,
    disableGpuBlocklistOverrideEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_GPU_BLOCKLIST_OVERRIDE_ENABLED,
    disableGpuRasterizationEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_GPU_RASTERIZATION_ENABLED,
    disableGpuCompositingEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_GPU_COMPOSITING_ENABLED,
    disableAcceleratedVideoDecodeEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_ACCELERATED_VIDEO_DECODE_ENABLED,
    disableGpuShaderDiskCacheEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_GPU_SHADER_DISK_CACHE_ENABLED,
    disableAcceleratedVideoEncodeEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_ACCELERATED_VIDEO_ENCODE_ENABLED,
    disableGpuVsyncEnabled:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_GPU_VSYNC_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_GPU_VSYNC_ENABLED,
    forceAngleOpenGL:
      normalizeGraphicsBoolean(store.get(GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_FORCE_ANGLE_OPENGL_ENABLED,
    disableWebgl2:
      normalizeGraphicsBoolean(store.get(GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY)) ||
      DEFAULT_GRAPHICS_DISABLE_WEBGL2_ENABLED,
  };
}

export function persistGraphicsCompatibilityStartupSetting(
  key: string,
  value: unknown,
  store?: StoreLike
): boolean {
  if (!graphicsCompatibilityKeys.has(key) && key !== FFMPEG_GPU_PREFERENCE_KEY) {
    return false;
  }

  const resolvedStore = store ?? getStartupGraphicsStore();
  if (!resolvedStore.set) {
    return false;
  }

  if (graphicsCompatibilityKeys.has(key)) {
    resolvedStore.set(key, normalizeGraphicsBoolean(value));
    return true;
  }

  if (key === FFMPEG_GPU_PREFERENCE_KEY) {
    resolvedStore.set(key, normalizeFfmpegGpuPreference(value));
    return true;
  }

  return false;
}

export const LINUX_VAAPI_DECODE_FEATURES = "AcceleratedVideoDecodeLinuxGL";
// Zero-copy presentation of decoded frames; follows the "Disable Zero-Copy Rendering" setting.
export const LINUX_VAAPI_ZERO_COPY_FEATURE = "AcceleratedVideoDecodeLinuxZeroCopyGL";

const PCI_VENDOR_AMD = "0x1002";
const PCI_VENDOR_INTEL = "0x8086";

type VaapiDetectionOptions = {
  platform?: NodeJS.Platform;
  readGpuVendors?: () => string[];
};

export function readLinuxGpuVendors(): string[] {
  try {
    return fs
      .readdirSync("/sys/class/drm")
      .filter((entry) => /^card\d+$/.test(entry))
      .map((entry) => {
        try {
          return fs
            .readFileSync(`/sys/class/drm/${entry}/device/vendor`, "utf8")
            .trim()
            .toLowerCase();
        } catch {
          return "";
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function shouldEnableLinuxVaapiDecode(options: VaapiDetectionOptions = {}): boolean {
  const platform = options.platform ?? process.platform;
  if (platform !== "linux") return false;
  const vendors = (options.readGpuVendors ?? readLinuxGpuVendors)();
  if (vendors.length === 0) return false;
  return vendors.every((vendor) => vendor === PCI_VENDOR_AMD || vendor === PCI_VENDOR_INTEL);
}

export function applyGraphicsCompatibilityFlags(
  electronApp: ElectronAppLike = app,
  settings: GraphicsCompatibilitySettings = readGraphicsCompatibilitySettings(),
  options: VaapiDetectionOptions = {}
): GraphicsCompatibilityAppliedFlags {
  const appendedSwitches: string[] = [];
  const appendSwitch = (switchName: string, value?: string) => {
    electronApp.commandLine.appendSwitch(switchName, value);
    appendedSwitches.push(value ? `${switchName}=${value}` : switchName);
  };

  if (settings.safeModeEnabled) {
    electronApp.disableHardwareAcceleration();
  }

  if (!settings.disableGpuRasterizationEnabled) {
    appendSwitch("enable-gpu-rasterization");
  }

  if (!settings.disableZeroCopyEnabled) {
    appendSwitch("enable-zero-copy");
  }

  if (!settings.disableGpuBlocklistOverrideEnabled) {
    appendSwitch("ignore-gpu-blocklist");
  }

  if (settings.disableGpuCompositingEnabled) {
    appendSwitch("disable-gpu-compositing");
  }

  if (settings.disableAcceleratedVideoDecodeEnabled) {
    appendSwitch("disable-accelerated-video-decode");
  } else if (!settings.safeModeEnabled && shouldEnableLinuxVaapiDecode(options)) {
    // Chromium decodes video in software on Linux unless VA-API is enabled explicitly.
    // A 4K round otherwise costs most of a CPU core. NVIDIA has no VA-API path in
    // Chromium, so this is only turned on when every GPU is AMD or Intel.
    // Chromium keeps only the last value of a repeated switch, so merge with any
    // features a launcher or earlier code already enabled instead of replacing them.
    const existing = electronApp.commandLine.getSwitchValue?.("enable-features") ?? "";
    if (settings.disableZeroCopyEnabled) {
      // "Disable Zero-Copy Rendering" must win over a launcher flag and over newer
      // Chromium builds that enable zero-copy video by default.
      appendSwitch(
        "enable-features",
        mergeFeatureList(
          removeFeature(existing, LINUX_VAAPI_ZERO_COPY_FEATURE),
          LINUX_VAAPI_DECODE_FEATURES
        )
      );
      const disabled = electronApp.commandLine.getSwitchValue?.("disable-features") ?? "";
      appendSwitch("disable-features", mergeFeatureList(disabled, LINUX_VAAPI_ZERO_COPY_FEATURE));
    } else {
      appendSwitch(
        "enable-features",
        mergeFeatureList(
          existing,
          `${LINUX_VAAPI_DECODE_FEATURES},${LINUX_VAAPI_ZERO_COPY_FEATURE}`
        )
      );
    }
  }

  if (settings.disableGpuShaderDiskCacheEnabled) {
    appendSwitch("disable-gpu-shader-disk-cache");
  }

  if (settings.disableAcceleratedVideoEncodeEnabled) {
    appendSwitch("disable-accelerated-video-encode");
  }

  if (settings.disableGpuVsyncEnabled) {
    appendSwitch("disable-gpu-vsync");
  }

  if (settings.forceAngleOpenGL) {
    appendSwitch("use-angle", "gl");
  }

  if (settings.disableWebgl2) {
    appendSwitch("disable-webgl2");
  }

  return {
    ...settings,
    appendedSwitches,
    hardwareAccelerationDisabled: settings.safeModeEnabled,
  };
}
