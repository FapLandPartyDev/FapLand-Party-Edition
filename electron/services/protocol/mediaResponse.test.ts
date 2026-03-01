// @vitest-environment node
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaResponse } from "./mediaResponse";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("../phash/binaries", () => ({
  resolvePhashBinaries: async () => ({ ffmpegPath: "ffmpeg" }),
}));
vi.mock("../debugLogging", () => ({
  debugLog: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../ffmpegEnv", () => ({ getFfmpegGpuEnv: () => undefined, resolveGpuIndex: () => null }));

vi.mock("../playbackTranscode", async (importOriginal) => {
  const { playbackEncoders } = await importOriginal<typeof import("../playbackTranscode")>();
  return {
    playbackEncoders: () =>
      playbackEncoders("live", "linux", null, [{ path: "/dev/dri/renderD128", vendor: "0x8086" }]),
  };
});

function attempt(code: number, output = "") {
  spawn.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    // Node drains stdout before reporting the process exit code.
    child.stdout.once("end", () => setImmediate(() => child.emit("close", code, null)));
    child.stdout.end(output);
    return child;
  });
}

async function liveResponse() {
  return createMediaResponse(
    "/video.mp4",
    new Request("app://media/video.mp4"),
    new URLSearchParams("transcode=1")
  );
}

describe("live playback", () => {
  beforeEach(() => {
    spawn.mockReset();
  });

  it("switches to VA-API before software when Quick Sync fails", async () => {
    attempt(1);
    attempt(0, "video");
    expect(await (await liveResponse()).text()).toBe("video");
    expect(spawn.mock.calls[0][1]).toContain("h264_qsv");
    expect(spawn.mock.calls[1][1]).toContain("h264_vaapi");
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it("retries empty GPU attempts and streams the software result", async () => {
    attempt(1);
    attempt(1);
    attempt(0, "video");
    expect(await (await liveResponse()).text()).toBe("video");
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(spawn.mock.calls[2][1]).toContain("libx264");
  });

  it("rejects an empty response after exhausting all strategies", async () => {
    attempt(1);
    attempt(1);
    attempt(0);
    await expect((await liveResponse()).text()).rejects.toThrow("FFmpeg");
  });

  it("never splices another MP4 into a partially delivered stream", async () => {
    attempt(1, "partial");
    await expect((await liveResponse()).text()).rejects.toThrow("FFmpeg");
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
