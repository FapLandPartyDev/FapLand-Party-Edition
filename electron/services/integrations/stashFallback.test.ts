// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxyExternalRequest, resetStashPlaybackState } from "./index";
import { listStashFallbacks, setStashFallback } from "./stashFallback";

const { store, fetchMedia, rounds, source } = vi.hoisted(() => ({
  store: new Map(),
  fetchMedia: vi.fn(),
  rounds: vi.fn(),
  source: { id: "a", enabled: true, kind: "stash", baseUrl: "https://stash.test" },
}));
vi.mock("../store", () => ({ getStore: () => store }));
vi.mock("../db", () => ({ getDb: () => ({ query: { round: { findMany: rounds } } }) }));
vi.mock("../debugLogging", () => ({ debugLog: { debug: vi.fn(), warn: vi.fn() } }));
vi.mock("../phash/binaries", () => ({}));
vi.mock("../roundPreview", () => ({}));
vi.mock("../webVideo", () => ({}));
vi.mock("../playableVideo", () => ({
  resolvePlayableVideoUri: async (videoUri: string) => ({ videoUri }),
  toLocalVideoPath: () => null,
}));
vi.mock("./store", () => ({
  getExternalSourceById: () => source,
  normalizeBaseUrl: (s: string) => s,
}));
vi.mock("./stashClient", () => ({ fetchStashMediaWithAuth: fetchMedia }));

const target = "https://stash.test/scene/42/";
const scene = { sourceId: "a", sceneId: "42" };
function request(endpoint = "stream", init?: RequestInit) {
  return new Request(
    "app://external/stash?sourceId=a&target=" +
      encodeURIComponent(target + endpoint) +
      (endpoint.startsWith("stream") ? "&playback=one" : ""),
    init
  );
}

describe("Stash local fallbacks", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    resetStashPlaybackState();
    store.clear();
    fetchMedia.mockReset();
    dir = await mkdtemp(path.join(os.tmpdir(), "stash-fallback-"));
    file = path.join(dir, "copy.mp4");
    await writeFile(file, "0123456789");
    await setStashFallback({ ...scene, kind: "video", file });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });
  it("pins local ranges across recovery and retries Stash on a new playback", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMedia
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response("online"));
    const response = await proxyExternalRequest(
      request("stream?cid=abc", { headers: { Range: "bytes=2-5" } })
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await response.text()).toBe("2345");
    expect(await (await proxyExternalRequest(request("stream?cid=other"))).text()).toBe(
      "0123456789"
    );
    vi.setSystemTime(Date.now() + 31_000);
    expect(
      await (
        await proxyExternalRequest(request("stream?cid=abc", { headers: { Range: "bytes=6-8" } }))
      ).text()
    ).toBe("678");
    expect(fetchMedia).toHaveBeenCalledTimes(1);
    expect(await (await proxyExternalRequest(request())).text()).toBe("online");
  });
  it("serves scripts independently and unlinks without deleting", async () => {
    const script = path.join(dir, "copy.funscript");
    await writeFile(script, "{}");
    await setStashFallback({ ...scene, kind: "funscript", file: script });
    fetchMedia.mockImplementation(async () => new Response(null, { status: 503 }));
    expect(await (await proxyExternalRequest(request("funscript"))).text()).toBe("{}");
    expect(await setStashFallback({ ...scene, kind: "funscript", file: null })).toEqual({
      video: file,
    });
    expect((await proxyExternalRequest(request("funscript"))).status).toBe(503);
    expect((await proxyExternalRequest(request("screenshot"))).status).toBe(503);
  });
  it("limits the wait for headers when a local copy is linked", async () => {
    vi.useFakeTimers();
    fetchMedia.mockImplementation(
      (_source, _target, req: Request) =>
        new Promise((_, reject) =>
          req.signal.addEventListener("abort", () => reject(new Error("timeout")))
        )
    );
    const pending = proxyExternalRequest(request("stream", { method: "HEAD" }));
    await vi.advanceTimersByTimeAsync(3000);
    expect((await pending).headers.get("content-length")).toBe("10");
  });
  it("groups signed and proxied links, isolates sources and detects moved files", async () => {
    rounds.mockResolvedValue([
      {
        name: "Round",
        acquisitionCandidates: [{ sourcePath: "collection/download.mp4" }],
        resources: [
          { videoUri: target + "stream?cid=1", funscriptUri: target + "funscript" },
          { videoUri: request().url },
          { videoUri: "https://other.test/scene/1/stream" },
        ],
      },
    ]);
    await rm(file);
    expect(await listStashFallbacks("a")).toEqual([
      {
        name: "Round",
        sceneId: "42",
        aliases: ["Round", "download"],
        kinds: ["video", "funscript"],
        files: { video: file },
        missing: ["video"],
      },
    ]);
    fetchMedia.mockResolvedValue(new Response(null, { status: 503 }));
    expect((await proxyExternalRequest(request())).status).toBe(503);
  });
  it("keeps a failed remote seek separate from a fresh local retry", async () => {
    fetchMedia
      .mockResolvedValueOnce(new Response("online"))
      .mockRejectedValueOnce(new Error("offline"));
    const first = request();
    expect(await (await proxyExternalRequest(first)).text()).toBe("online");
    expect(
      (await proxyExternalRequest(request("stream", { headers: { Range: "bytes=4-" } }))).status
    ).toBe(502);
    const retry = new Request(first.url + "&retryLocal=1");
    expect(await (await proxyExternalRequest(retry)).text()).toBe("0123456789");
    expect(fetchMedia).toHaveBeenCalledTimes(2);
  });
});
