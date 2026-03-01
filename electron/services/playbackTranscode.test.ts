// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { playbackEncoders } from "./playbackTranscode";

vi.mock("./ffmpegEnv", () => ({ resolveGpuIndex: () => null }));

const amd = { path: "/dev/dri/renderD129", vendor: "0x1002" };
const intel = { path: "/dev/dri/renderD128", vendor: "0x8086" };
const nvidia = { path: "/dev/dri/renderD130", vendor: "0x10de" };

describe.each(["live", "cache"] as const)("playback encoders (%s)", (mode) => {
  it("uses the chosen AMD device for both decode and encode", () => {
    const encoders = playbackEncoders(mode, "linux", 1, [intel, amd, nvidia]);
    expect(encoders.map((e) => e.name)).toEqual(["vaapi:" + amd.path, "software"]);
    expect(encoders[0].input).toContain(amd.path);
    expect(encoders[0].output).toContain("h264_vaapi");
    expect(encoders[1].input).toEqual([]);
    expect(encoders[1].output).toContain("libx264");
  });

  it("tries Intel Quick Sync and VA-API on Intel", () => {
    const encoders = playbackEncoders(mode, "linux", null, [intel]);
    expect(encoders.map((e) => e.name)).toEqual(["qsv", "vaapi:" + intel.path, "software"]);
    expect(encoders[0].input).toContain(intel.path);
  });

  it("keeps NVENC available even without DRM render nodes", () => {
    for (const devices of [[nvidia], []]) {
      const encoders = playbackEncoders(mode, "linux", null, devices);
      expect(encoders[0].output).toContain("h264_nvenc");
      expect(encoders.at(-1)?.name).toBe("software");
    }
  });

  it("tries NVENC, AMF and Quick Sync before CPU on Windows", () => {
    const encoders = playbackEncoders(mode, "win32", 1);
    expect(encoders.map((e) => e.name)).toEqual(["cuda", "amf", "qsv", "software"]);
    expect(encoders[1].input).toEqual(["-hwaccel", "d3d11va", "-hwaccel_device", "1"]);
    expect(encoders[1].output).toContain("h264_amf");
    expect(encoders[2].input).toContain("1");
  });
});
