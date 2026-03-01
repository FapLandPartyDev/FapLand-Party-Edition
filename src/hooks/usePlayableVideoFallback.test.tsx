import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayableVideoFallback } from "./usePlayableVideoFallback";

function FallbackHarness(props: {
  videoUri: string;
  resolver: (
    videoUri: string
  ) => Promise<{ videoUri: string; transcoded: boolean; cacheHit: boolean }>;
}) {
  const { getVideoSrc, ensurePlayableVideo, handleVideoError } = usePlayableVideoFallback(
    props.resolver
  );
  return (
    <div>
      <span data-testid="src">{getVideoSrc(props.videoUri) ?? ""}</span>
      <button onClick={() => void ensurePlayableVideo(props.videoUri)} type="button">
        ensure
      </button>
      <button onClick={() => void handleVideoError(props.videoUri)} type="button">
        trigger
      </button>
    </div>
  );
}

describe("usePlayableVideoFallback", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps a natively decoded local video through activation and metadata", async () => {
    const uri = "app://media/%2Ftmp%2Fhevc.mp4";
    const resolver = vi.fn();
    const { result } = renderHook(() => usePlayableVideoFallback(resolver));
    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { value: 1920 });
    Object.defineProperty(video, "videoHeight", { value: 1080 });
    await result.current.ensurePlayableVideo(uri);
    await result.current.ensurePlayableVideo(uri, video);
    expect(resolver).not.toHaveBeenCalled();
    expect(result.current.getVideoSrc(uri)).toBe(uri);
  });

  it("falls back when Chromium accepts only the audio track", async () => {
    const uri = "app://media/%2Ftmp%2Fhevc.mp4";
    const resolver = vi.fn(async () => ({
      videoUri: uri + "?transcode=1",
      transcoded: true,
      cacheHit: false,
    }));
    const { result } = renderHook(() => usePlayableVideoFallback(resolver));
    await act(async () => {
      await result.current.ensurePlayableVideo(uri, document.createElement("video"));
    });
    expect(result.current.getVideoSrc(uri)).toBe(uri + "?transcode=1");
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it("resolves fallback once for local sources and swaps src", async () => {
    const resolver = vi.fn(async () => ({
      videoUri: "app://media/%2Ftmp%2Fcached.mp4",
      transcoded: true,
      cacheHit: false,
    }));

    render(<FallbackHarness resolver={resolver} videoUri="app://media/%2Ftmp%2Fsource.hevc" />);
    expect(screen.getByTestId("src").textContent).toBe("app://media/%2Ftmp%2Fsource.hevc");

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));
    await waitFor(() => {
      expect(screen.getByTestId("src").textContent).toBe("app://media/%2Ftmp%2Fcached.mp4");
    });

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));
    await waitFor(() => {
      expect(resolver).toHaveBeenCalledTimes(1);
    });
  });

  it("forces a transcode uri when a local app media source still has no replacement on error", async () => {
    const resolver = vi.fn(async () => ({
      videoUri: "app://media/%2Ftmp%2Fsource.mp4",
      transcoded: false,
      cacheHit: false,
    }));

    render(<FallbackHarness resolver={resolver} videoUri="app://media/%2Ftmp%2Fsource.mp4" />);
    expect(screen.getByTestId("src").textContent).toBe("app://media/%2Ftmp%2Fsource.mp4");

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));

    await waitFor(() => {
      expect(screen.getByTestId("src").textContent).toBe(
        "app://media/%2Ftmp%2Fsource.mp4?transcode=1"
      );
    });
  });

  it("does not resolve fallback for remote sources", async () => {
    const resolver = vi.fn(async () => ({
      videoUri: "https://cdn.example.com/video.mp4",
      transcoded: false,
      cacheHit: false,
    }));

    render(<FallbackHarness resolver={resolver} videoUri="https://cdn.example.com/video.hevc" />);
    fireEvent.click(screen.getByRole("button", { name: "trigger" }));

    await waitFor(() => {
      expect(resolver).not.toHaveBeenCalled();
    });
    expect(screen.getByTestId("src").textContent).toBe("https://cdn.example.com/video.hevc");
  });

  it("resolves fallback for website proxy sources", async () => {
    const resolver = vi.fn(async () => ({
      videoUri: "app://media/%2Ftmp%2Fcached-website.mp4",
      transcoded: false,
      cacheHit: true,
    }));

    render(
      <FallbackHarness
        resolver={resolver}
        videoUri="app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1"
      />
    );
    expect(screen.getByTestId("src").textContent).toBe(
      "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1"
    );
    fireEvent.click(screen.getByRole("button", { name: "trigger" }));

    await waitFor(() => {
      expect(resolver).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("src").textContent).toBe("app://media/%2Ftmp%2Fcached-website.mp4");
    });
  });

  it("resolves fallback for raw website video page urls", async () => {
    const resolver = vi.fn(async () => ({
      videoUri: "app://external/web-url?target=https%3A%2F%2Fwww.xhamster.com%2Fvideos%2Ftest-123",
      transcoded: false,
      cacheHit: false,
    }));

    render(
      <FallbackHarness resolver={resolver} videoUri="https://www.xhamster.com/videos/test-123" />
    );
    expect(screen.getByTestId("src").textContent).toBe(
      "app://external/web-url?target=https%3A%2F%2Fwww.xhamster.com%2Fvideos%2Ftest-123"
    );

    fireEvent.click(screen.getByRole("button", { name: "ensure" }));
    await waitFor(() => {
      expect(resolver).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));

    await waitFor(() => {
      expect(screen.getByTestId("src").textContent).toBe(
        "app://external/web-url?target=https%3A%2F%2Fwww.xhamster.com%2Fvideos%2Ftest-123"
      );
    });
  });

  it("keeps raw stash stream urls unchanged before playback starts", async () => {
    const resolver = vi.fn(async () => ({
      videoUri:
        "app://external/stash?sourceId=source-123&purpose=video&target=http%3A%2F%2Flocalhost%3A9999%2Fscene%2F123%2Fstream",
      transcoded: false,
      cacheHit: true,
    }));

    render(
      <FallbackHarness resolver={resolver} videoUri="http://localhost:9999/scene/123/stream" />
    );

    expect(screen.getByTestId("src").textContent).toBe("http://localhost:9999/scene/123/stream");
  });

  it("retries website sources until a cached local replacement becomes available", async () => {
    const resolver = vi
      .fn()
      .mockResolvedValueOnce({
        videoUri: "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1",
        transcoded: false,
        cacheHit: false,
      })
      .mockResolvedValueOnce({
        videoUri: "app://media/%2Ftmp%2Fcached-website.mp4",
        transcoded: false,
        cacheHit: true,
      });

    render(
      <FallbackHarness
        resolver={resolver}
        videoUri="app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1"
      />
    );
    expect(screen.getByTestId("src").textContent).toBe(
      "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1"
    );

    fireEvent.click(screen.getByRole("button", { name: "ensure" }));
    await waitFor(() => {
      expect(resolver).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("src").textContent).toBe(
        "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "trigger" }));
    await waitFor(() => {
      expect(resolver).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("src").textContent).toBe("app://media/%2Ftmp%2Fcached-website.mp4");
    });
  });
});

it("keeps Stash requests on one playback ID until the round changes", () => {
  const uri = "app://external/stash?sourceId=a&target=stream";
  const { result, rerender } = renderHook(
    (key: string) => usePlayableVideoFallback(undefined, key),
    { initialProps: "first" }
  );
  const first = result.current.getVideoSrc(uri);
  expect(first).toContain("&playback=");
  rerender("first");
  expect(result.current.getVideoSrc(uri)).toEqual(first);
  rerender("second");
  expect(result.current.getVideoSrc(uri)).not.toEqual(first);
});

it("restarts a failed Stash stream once with a separate local URL", async () => {
  const uri = "app://external/stash?sourceId=a&target=stream";
  const { result } = renderHook(() => usePlayableVideoFallback());
  const first = result.current.getVideoSrc(uri);
  await act(async () => {
    expect(await result.current.handleVideoError(uri)).toBe(first + "&retryLocal=1");
  });
  expect(result.current.getVideoSrc(uri)).toBe(first + "&retryLocal=1");
  expect(await result.current.handleVideoError(uri)).toBeNull();
});
