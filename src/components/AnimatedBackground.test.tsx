import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  backgroundVideoEnabledQuery: vi.fn<() => Promise<boolean | undefined>>(async () => true),
  useSfwMode: vi.fn(() => false),
  getVideoSrc: vi.fn((src: string) => src),
  ensurePlayableVideo: vi.fn(async () => null),
  handleVideoError: vi.fn(async () => null),
}));

vi.mock("../hooks/useSfwMode", () => ({
  useSfwMode: mocks.useSfwMode,
}));

vi.mock("../hooks/usePlayableVideoFallback", () => ({
  usePlayableVideoFallback: () => ({
    getVideoSrc: mocks.getVideoSrc,
    ensurePlayableVideo: mocks.ensurePlayableVideo,
    handleVideoError: mocks.handleVideoError,
  }),
}));

vi.mock("../services/trpc", () => ({
  trpc: {
    store: {
      get: {
        query: mocks.backgroundVideoEnabledQuery,
      },
    },
  },
}));

import { AnimatedBackground } from "./AnimatedBackground";

describe("AnimatedBackground", () => {
  beforeEach(() => {
    mocks.backgroundVideoEnabledQuery.mockResolvedValue(true);
    mocks.useSfwMode.mockReturnValue(false);
    mocks.getVideoSrc.mockImplementation((src: string) => src);
    mocks.ensurePlayableVideo.mockClear();
    mocks.handleVideoError.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders at most one video in light mode when background videos are enabled", async () => {
    const { container } = render(
      <AnimatedBackground
        videoUris={["/video-1.mp4", "/video-2.mp4", "/video-3.mp4", "/video-4.mp4"]}
      />
    );

    await waitFor(() => expect(container.querySelectorAll("video")).toHaveLength(1));
    expect(screen.queryByTestId("animated-background-grid")).toBeNull();
    expect(screen.queryByTestId("animated-background-scanlines")).toBeNull();
  });

  it("renders videos by default when the setting is unset", async () => {
    mocks.backgroundVideoEnabledQuery.mockResolvedValue(undefined);

    const { container } = render(<AnimatedBackground videoUris={["/video-1.mp4"]} />);

    await waitFor(() => expect(mocks.backgroundVideoEnabledQuery).toHaveBeenCalled());
    expect(container.querySelectorAll("video")).toHaveLength(1);
  });

  it("handles empty video lists without rendering a video element", () => {
    const { container } = render(<AnimatedBackground videoUris={[]} />);

    expect(container.querySelectorAll("video")).toHaveLength(0);
    expect(screen.queryByTestId("animated-background-grid")).toBeNull();
    expect(screen.queryByTestId("animated-background-scanlines")).toBeNull();
  });

  it("keeps blur off the animated orb layers and filters off the video", async () => {
    const { container } = render(<AnimatedBackground videoUris={["/video-1.mp4"]} />);
    await waitFor(() => expect(container.querySelectorAll("video")).toHaveLength(1));

    const video = container.querySelector("video") as HTMLVideoElement;
    expect(video.style.filter).toBe("");

    const orbs = screen.getAllByTestId("animated-background-orb");
    expect(orbs).toHaveLength(2);
    for (const orb of orbs) {
      // The animated wrapper only animates transform/opacity keyframes and has no filter...
      expect(orb.style.filter).toBe("");
      expect(orb.style.animation).not.toMatch(/pulse-glow/);
      // ...while the static inner disc carries the blur.
      const disc = orb.firstElementChild as HTMLElement;
      expect(disc.style.filter).toMatch(/^blur\(\d+px\)$/);
      expect(disc.style.animation).toBe("");
    }
  });

  it("pauses the background video while the document is hidden and resumes afterwards", async () => {
    const { container } = render(<AnimatedBackground videoUris={["/video-1.mp4"]} />);
    await waitFor(() => expect(container.querySelectorAll("video")).toHaveLength(1));
    const video = container.querySelector("video") as HTMLVideoElement;

    let paused = false;
    Object.defineProperty(video, "paused", { configurable: true, get: () => paused });
    const pause = vi.fn(() => {
      paused = true;
    });
    const play = vi.fn(() => {
      paused = false;
      return Promise.resolve();
    });
    video.pause = pause;
    video.play = play;

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      expect(pause).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();

      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(play).toHaveBeenCalledTimes(1);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, "hidden", hiddenDescriptor);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
    }
  });

  it("pauses a video that starts playing while the document is hidden", async () => {
    const { container } = render(<AnimatedBackground videoUris={["/video-1.mp4"]} />);
    await waitFor(() => expect(container.querySelectorAll("video")).toHaveLength(1));
    const video = container.querySelector("video") as HTMLVideoElement;
    const pause = vi.fn();
    video.pause = pause;

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      video.dispatchEvent(new Event("play"));
      expect(pause).toHaveBeenCalledTimes(1);
      hidden = false;
      video.dispatchEvent(new Event("play"));
      expect(pause).toHaveBeenCalledTimes(1);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, "hidden", hiddenDescriptor);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
    }
  });
});
