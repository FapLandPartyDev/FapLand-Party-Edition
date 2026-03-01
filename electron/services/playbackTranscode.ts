import { readdirSync, readFileSync } from "node:fs";
import { resolveGpuIndex } from "./ffmpegEnv";

type RenderDevice = { path: string; vendor: string };
export type PlaybackEncoder = {
  name: string;
  input: string[];
  output: string[];
};

function linuxRenderDevices(): RenderDevice[] {
  try {
    return readdirSync("/dev/dri")
      .filter((name) => /^renderD\d+$/.test(name))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .map((name) => {
        let vendor = "";
        try {
          vendor = readFileSync(`/sys/class/drm/${name}/device/vendor`, "utf8")
            .trim()
            .toLowerCase();
        } catch {
          // A container may expose the render node without PCI information.
        }
        return { path: `/dev/dri/${name}`, vendor };
      });
  } catch {
    return [];
  }
}

// An encoder listed by FFmpeg may lack a driver or reject this particular input.
// Both playback paths try these in order, always ending with a CPU decoder and encoder.
export function playbackEncoders(
  mode: "live" | "cache",
  platform = process.platform,
  index = resolveGpuIndex(),
  devices = platform === "linux" ? linuxRenderDevices() : []
): PlaybackEncoder[] {
  const encoders: PlaybackEncoder[] = [];
  const live = mode === "live";
  const cuda: PlaybackEncoder = {
    name: "cuda",
    input: ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"],
    output: [
      "-vf",
      "scale_cuda=format=nv12",
      "-c:v",
      "h264_nvenc",
      ...(live ? ["-preset", "p1", "-tune", "ull", "-zerolatency", "1"] : ["-preset", "p4"]),
      "-cq",
      "23",
      "-b:v",
      "0",
    ],
  };
  const qsv = (device?: string): PlaybackEncoder => ({
    name: "qsv",
    input: [
      ...(device ? ["-qsv_device", device] : []),
      "-hwaccel",
      "qsv",
      "-hwaccel_output_format",
      "qsv",
    ],
    output: [
      "-vf",
      "scale_qsv=format=nv12",
      "-c:v",
      "h264_qsv",
      "-preset",
      "veryfast",
      "-global_quality",
      "23",
    ],
  });

  if (platform === "win32") {
    encoders.push(
      cuda,
      {
        name: "amf",
        input: [
          "-hwaccel",
          "d3d11va",
          ...(index === null ? [] : ["-hwaccel_device", String(index)]),
        ],
        output: [
          "-c:v",
          "h264_amf",
          "-pix_fmt",
          "nv12",
          "-usage",
          live ? "lowlatency" : "transcoding",
          "-b:v",
          "6M",
        ],
      },
      qsv(index === null ? undefined : String(index))
    );
  } else if (platform === "linux") {
    const selected = index === null || !devices[index] ? devices : [devices[index]];
    // CUDA can also be available through /dev/nvidia* without a DRM node.
    if (!selected.length || selected.some(({ vendor }) => !vendor || vendor === "0x10de")) {
      encoders.push(cuda);
    }
    for (const { path, vendor } of selected) {
      if (vendor === "0x10de") continue;
      if (vendor === "0x8086") encoders.push(qsv(path));
      encoders.push({
        name: `vaapi:${path}`,
        input: ["-hwaccel", "vaapi", "-hwaccel_device", path, "-hwaccel_output_format", "vaapi"],
        output: ["-vf", "scale_vaapi=format=nv12", "-c:v", "h264_vaapi", "-qp", "23"],
      });
    }
  }

  encoders.push({
    name: "software",
    input: [],
    output: ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
  });
  return encoders;
}
