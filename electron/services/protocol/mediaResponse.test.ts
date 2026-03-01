// @vitest-environment node
import { createReadStream } from "node:fs";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaResponse } from "./mediaResponse";

const safeStoreGet = vi.hoisted(() => vi.fn());
vi.mock("../store", () => ({ safeStoreGet }));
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

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) };
});

describe("local round read-ahead", () => {
  const params = new URLSearchParams("readAhead=1");
  const url = "app://media/video.mp4?readAhead=1";
  let file: string;

  beforeEach(async () => {
    const dir = await mkdtemp(join(tmpdir(), "round-buffer-"));
    file = join(dir, "video.mp4");
    await writeFile(file, "0123456789");
    return () => rm(dir, { recursive: true, force: true });
  });

  it.each([
    [undefined, undefined, 30],
    [12, 48, 12],
    [30, 10, 10],
  ])(
    "buffers the requested time (%s seconds, %s MiB limit) and closes on cancellation",
    async (seconds, limit, expected) => {
      safeStoreGet.mockReturnValueOnce(seconds).mockReturnValueOnce(limit);
      const mib = 1024 * 1024;
      await truncate(file, 64 * mib);
      // 64 MiB in 64 seconds gives exactly 1 MiB/s.
      const response = await createMediaResponse(
        file,
        new Request(url),
        new URLSearchParams("readAhead=1&durationMs=64000")
      );
      const stream = vi.mocked(createReadStream).mock.results.at(-1)!.value;
      await vi.waitFor(() => {
        expect(stream.bytesRead).toBeGreaterThanOrEqual(expected * mib);
        expect(stream.isPaused()).toBe(true);
      });
      // The file stream can hold one additional read beyond the web queue.
      expect(stream.bytesRead).toBeLessThanOrEqual(expected * mib + 512 * 1024);
      await response.body!.cancel();
      await vi.waitFor(() => expect(stream.closed).toBe(true));
    }
  );

  it("honors inclusive seek boundaries", async () => {
    const request = new Request(url, { headers: { Range: "bytes=3-6" } });
    const response = await createMediaResponse(file, request, params);
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 3-6/10");
    expect(await response.text()).toBe("3456");
  });
});
