import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useBlocker: vi.fn(),
  navigate: vi.fn(),
  saveSegments: vi.fn(),
  search: {
    sourceRoundId: "",
    heroName: "",
  },
  db: {
    hero: {
      findMany: vi.fn(),
    },
    round: {
      findInstalled: vi.fn(),
    },
  },
  storeGet: vi.fn(),
  ensureWebsiteVideoCachedForConverter: vi.fn(),
  getWebsiteVideoDownloadProgressForUrl: vi.fn(),
  cancelWebsiteVideoCache: vi.fn(),
  selectConverterVideoFile: vi.fn(),
  selectConverterFunscriptFile: vi.fn(),
  file: {
    convertFileSrc: vi.fn((path: string) => `app://media/${encodeURIComponent(path)}`),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  useBlocker: mocks.useBlocker,
  createFileRoute: () => (config: Record<string, unknown>) => ({
    ...config,
    useSearch: () => mocks.search,
  }),
  useNavigate: () => mocks.navigate,
}));

vi.mock("../services/db", () => ({
  db: mocks.db,
}));

vi.mock("../services/trpc", () => ({
  trpc: {
    store: {
      get: {
        query: mocks.storeGet,
      },
      set: {
        mutate: vi.fn().mockResolvedValue(null),
      },
    },
    db: {
      ensureWebsiteVideoCachedForConverter: {
        mutate: mocks.ensureWebsiteVideoCachedForConverter,
      },
      getWebsiteVideoDownloadProgressForUrl: {
        query: mocks.getWebsiteVideoDownloadProgressForUrl,
      },
      cancelWebsiteVideoCache: {
        mutate: mocks.cancelWebsiteVideoCache,
      },
    },
  },
}));

vi.mock("../utils/audio", () => ({
  playConverterAutoDetectSound: vi.fn(),
  playConverterMarkInSound: vi.fn(),
  playConverterMarkOutSound: vi.fn(),
  playConverterSaveSuccessSound: vi.fn(),
  playConverterSegmentAddSound: vi.fn(),
  playConverterSegmentDeleteSound: vi.fn(),
  playConverterValidationErrorSound: vi.fn(),
  playHoverSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

vi.mock("../components/AnimatedBackground", () => ({
  AnimatedBackground: () => null,
}));

vi.mock("../components/MenuButton", () => ({
  MenuButton: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

vi.mock("../services/converter", () => ({
  converter: {
    saveSegments: mocks.saveSegments,
  },
}));

vi.mock("../game/media/playback", () => ({
  loadFunscriptTimeline: vi.fn().mockResolvedValue(null),
}));

vi.mock("../features/converter/detection", () => ({
  buildDetectedSegments: vi.fn(() => []),
}));

vi.mock("../features/converter/metadata", () => ({
  applyAutoMetadataToSegments: vi.fn((segments: unknown) => segments),
}));

vi.mock("../hooks/usePlayableVideoFallback", () => ({
  usePlayableVideoFallback: () => ({
    getVideoSrc: (uri: string) => uri,
    ensurePlayableVideo: vi.fn(),
    handleVideoError: vi.fn(),
  }),
}));

vi.mock("../features/converter/HeroPanel", () => ({
  HeroPanel: ({
    heroName,
    heroAuthor,
    heroDescription,
  }: {
    heroName: string;
    heroAuthor: string;
    heroDescription: string;
  }) => (
    <div data-testid="hero-panel">
      <input defaultValue={heroName} />
      <input defaultValue={heroAuthor} />
      <textarea defaultValue={heroDescription} />
    </div>
  ),
  pickHeroPanelProps: (state: unknown) => state,
}));

vi.mock("../hooks/useForegroundVideoRegistration", () => ({
  useForegroundVideoRegistration: () => ({}),
}));
vi.mock("../features/converter/AutoDetectionPanel", () => ({
  AutoDetectionPanel: ({ funscriptUri }: { funscriptUri: string | null }) => (
    <div data-testid="auto-detection-panel" data-funscript-uri={funscriptUri ?? ""} />
  ),
  pickAutoDetectionPanelProps: (state: unknown) => state,
}));

vi.mock("../features/converter/HotkeyOverlay", () => ({
  HotkeyOverlay: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid="hotkey-overlay" /> : null,
}));

vi.mock("../components/EroScriptsFunscriptSearchDialog", () => ({
  EroScriptsFunscriptSearchDialog: ({
    open,
    onAttachFunscript,
  }: {
    open: boolean;
    onAttachFunscript?: (result: { funscriptUri: string; filename: string }) => void;
  }) =>
    open ? (
      <div data-testid="eroscripts-dialog">
        {onAttachFunscript ? (
          <button
            type="button"
            onClick={() =>
              onAttachFunscript({
                funscriptUri: "app://media/eroscripts/downloaded.funscript",
                filename: "downloaded.funscript",
              })
            }
          >
            Attach downloaded EroScripts funscript
          </button>
        ) : null}
      </div>
    ) : null,
}));

import { Route } from "./converter";

function makeRound(
  id: string,
  name: string,
  overrides: Partial<{
    videoUri: string;
    funscriptUri: string | null;
    heroId: string | null;
    hero: {
      id: string;
      name: string;
      author: string | null;
      description: string | null;
    } | null;
    startTime: number | null;
    endTime: number | null;
    createdAt: Date;
    updatedAt: Date;
    previewImage: string | null;
  }> = {}
) {
  return {
    id,
    name,
    description: null,
    author: null,
    type: "Normal" as const,
    difficulty: null,
    bpm: null,
    startTime: overrides.startTime ?? null,
    endTime: overrides.endTime ?? null,
    createdAt: overrides.createdAt ?? new Date("2026-03-03T11:00:00.000Z"),
    updatedAt: overrides.updatedAt ?? new Date("2026-03-03T11:00:00.000Z"),
    heroId: overrides.heroId ?? null,
    hero: overrides.hero ?? null,
    resources: [
      {
        id: `res-${id}`,
        roundId: id,
        videoUri: overrides.videoUri ?? "file:///tmp/test.mp4",
        funscriptUri: overrides.funscriptUri ?? null,
        phash: null,
        disabled: false,
        createdAt: new Date("2026-03-03T11:00:00.000Z"),
        updatedAt: new Date("2026-03-03T11:00:00.000Z"),
      },
    ],
    installSourceKey: null,
    previewImage: overrides.previewImage ?? null,
    phash: null,
  };
}

function createDeferredPromise<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  mocks.search.sourceRoundId = "";
  mocks.search.heroName = "";
  window.electronAPI = {
    file: {
      convertFileSrc: mocks.file.convertFileSrc,
    },
    dialog: {
      selectConverterVideoFile: mocks.selectConverterVideoFile,
      selectConverterFunscriptFile: mocks.selectConverterFunscriptFile,
    },
  } as unknown as typeof window.electronAPI;
  mocks.db.round.findInstalled.mockResolvedValue([makeRound("round-1", "Installed Round")]);
  mocks.db.hero.findMany.mockResolvedValue([
    {
      id: "hero-1",
      name: "Existing Hero",
      author: "Author A",
      description: "Loaded from library",
    },
  ]);
  mocks.storeGet.mockResolvedValue(null);
  mocks.ensureWebsiteVideoCachedForConverter.mockResolvedValue(null);
  mocks.getWebsiteVideoDownloadProgressForUrl.mockResolvedValue(null);
  mocks.cancelWebsiteVideoCache.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
  vi.clearAllMocks();
});

describe("ConverterPage", () => {
  describe("Selection Step", () => {
    it("shows sidebar navigation sections", () => {
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      expect(screen.getByRole("button", { name: /From Round/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /From Hero/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /From File/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /From URL/ })).toBeDefined();
    });

    it("shows back button in sidebar that navigates home", () => {
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: "← Back" }));

      expect(mocks.navigate).toHaveBeenCalledWith({ to: "/" });
    });

    it("shares source filters with the editor and restores them on return", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("first", "Laké 2", { videoUri: "file:///blue%20water.mp4", funscriptUri: null }),
        makeRound("second", "Lake 10", {
          videoUri: "file:///blue-water.mp4",
          funscriptUri: "file:///sound.funscript",
        }),
        makeRound("third", "Pine"),
      ]);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);
      await screen.findByRole("button", { name: /Laké 2/ });
      const field = screen.getByLabelText("Find standalone rounds");
      fireEvent.change(field, { target: { value: "water lake" } });
      fireEvent.change(screen.getByLabelText("Script availability"), { target: { value: "with" } });
      expect(screen.queryByRole("button", { name: /Laké 2/ })).toBeNull();
      expect(screen.getByRole("button", { name: /Lake 10/ })).toBeDefined();
      fireEvent.keyDown(field, { key: "Enter" });
      const next = await screen.findByRole("button", { name: "Next unconverted round" });
      expect((next as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Sources" }));
      expect(
        ((await screen.findByLabelText("Find standalone rounds")) as HTMLInputElement).value
      ).toBe("water lake");
      expect((screen.getByLabelText("Script availability") as HTMLSelectElement).value).toBe(
        "with"
      );
      fireEvent.click(screen.getByText("Reset filters"));
      await screen.findByRole("button", { name: /Pine/ });
    });
    it("shows round selection cards when on 'From Round' section", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-standalone", "Standalone Source"),
        makeRound("round-hero", "Hero Source", {
          heroId: "hero-1",
          hero: {
            id: "hero-1",
            name: "Existing Hero",
            author: "Author A",
            description: "Loaded from library",
          },
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(mocks.db.round.findInstalled).toHaveBeenCalledWith(true);
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Standalone Source/ })).toBeDefined();
      });

      expect(screen.queryByRole("button", { name: /Hero Source/ })).toBeNull();
    });

    it("shows a skeleton loader while installed rounds are still loading", async () => {
      const roundsDeferred = createDeferredPromise<ReturnType<typeof makeRound>[]>();
      mocks.db.round.findInstalled.mockReturnValue(roundsDeferred.promise);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      expect(screen.getByLabelText("Loading rounds")).toBeDefined();
      expect(screen.queryByText("Loading...")).toBeNull();

      roundsDeferred.resolve([makeRound("round-1", "Loaded Round")]);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Loaded Round/ })).toBeDefined();
      });
    });

    it("renders the round media preview in the converter picker", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-preview", "Preview Source", {
          videoUri: "file:///tmp/preview-source.mp4",
          previewImage: "data:image/png;base64,preview",
          startTime: 1000,
          endTime: 5000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Preview Source/ })).toBeDefined();
      });

      expect(screen.getByAltText("Preview Source preview")).toBeDefined();
    });

    it("replaces the converter picker preview with the safe mode guard", async () => {
      mocks.storeGet.mockResolvedValue(true);
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-preview", "Preview Source", {
          videoUri: "file:///tmp/preview-source.mp4",
          previewImage: "data:image/png;base64,preview",
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Preview Source/ })).toBeDefined();
      });

      await waitFor(() => {
        expect(screen.getByText("Preview hidden")).toBeDefined();
        expect(screen.queryByAltText("Preview Source preview")).toBeNull();
      });
    });

    it("shows hero selection cards when switching to 'From Hero' section", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-hero", "Hero Source", {
          heroId: "hero-1",
          hero: {
            id: "hero-1",
            name: "Existing Hero",
            author: "Author A",
            description: "Loaded from library",
          },
          startTime: 1000,
          endTime: 9000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From Hero/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Existing Hero/ })).toBeDefined();
      });
    });

    it("shows file picker buttons when switching to 'From File' section", () => {
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From File/ }));

      expect(screen.getByRole("button", { name: "Select Video File" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Select Funscript File" })).toBeDefined();
    });

    it("shows website url inputs when switching to 'From URL' section", async () => {
      mocks.storeGet.mockResolvedValue(true);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From URL/ }));

      expect(screen.getByLabelText("Video URL")).toBeDefined();
      await waitFor(() => {
        expect(screen.getByLabelText("Funscript URL")).toBeDefined();
      });
      expect(screen.getByRole("button", { name: "Use Website Source" })).toBeDefined();
    });
  });

  describe("Edit Step - Round Selection", () => {
    it("blocks route changes until a failed draft write is recovered", async () => {
      mocks.search.sourceRoundId = "quota";
      mocks.db.round.findInstalled.mockResolvedValue([makeRound("quota", "Original")]);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);
      await screen.findByText("Original", { selector: ".cut-title" });
      fireEvent.click(screen.getByRole("button", { name: "Hero" }));
      const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw Error("Storage full");
      });
      try {
        fireEvent.click(screen.getByLabelText("Allow overlapping rounds"));
        const guard = mocks.useBlocker.mock.calls.at(-1)?.[0];
        expect(guard.disabled).toBe(false);
        expect(guard.shouldBlockFn()).toBe(true);
      } finally {
        write.mockRestore();
      }
      fireEvent.click(screen.getByRole("button", { name: /Draft failed/ }));
      expect(mocks.useBlocker.mock.calls.at(-1)?.[0].disabled).toBe(true);
      expect((screen.getByLabelText("Allow overlapping rounds") as HTMLInputElement).checked).toBe(
        false
      );
    });

    it("loads a preselected website-backed round from search params", async () => {
      mocks.search.sourceRoundId = "web-round";
      mocks.search.heroName = "Website Round";
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("web-round", "Website Round", {
          videoUri: "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D123",
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      await waitFor(() => {
        expect(document.querySelector(".cut-screen video")?.getAttribute("src")).toBe(
          "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D123"
        );
      });

      fireEvent.click(screen.getByRole("button", { name: "Hero" }));
      expect(screen.getByDisplayValue("Website Round")).toBeDefined();
    });

    it("transitions to edit mode when clicking a round card", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-1", "Standalone Source", {
          startTime: 1000,
          endTime: 9000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Standalone Source/ })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /Standalone Source/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: "Hero" }));
      expect(screen.getByDisplayValue("Standalone Source")).toBeDefined();
    });

    it("focuses a round until its end, allows frame inspection and replays on Space", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("focus-lake", "Lake Focus", { startTime: 1000, endTime: 9000 }),
      ]);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);
      fireEvent.click(await screen.findByRole("button", { name: /Lake Focus/ }));
      const focus = await screen.findByRole("button", { name: "Pause at end" });
      const video = document.querySelector(".cut-screen video") as HTMLVideoElement;
      let paused = true;
      Object.defineProperties(video, {
        duration: { value: 60 },
        readyState: { value: 4 },
        videoWidth: { value: 640 },
        paused: { get: () => paused },
      });
      const pause = vi.spyOn(video, "pause").mockImplementation(() => {
        paused = true;
      });
      const play = vi.spyOn(video, "play").mockImplementation(async () => {
        paused = false;
      });
      fireEvent.loadedMetadata(video);
      expect(focus.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(focus);
      expect(video.currentTime).toBe(1);
      expect(document.querySelectorAll(".cut-focus-range")).toHaveLength(2);
      video.currentTime = 8.5;
      fireEvent.click(screen.getByTitle("Play / pause · Space"));
      expect(video.currentTime).toBe(8.5);
      video.currentTime = 9.036;
      fireEvent.timeUpdate(video);
      expect(pause).toHaveBeenCalledOnce();
      expect(video.currentTime).toBe(9);
      fireEvent.click(screen.getByTitle("Next frame"));
      fireEvent.seeked(video);
      expect(video.currentTime).toBeGreaterThan(9);
      fireEvent.keyDown(document.body, { key: " " });
      expect(play).toHaveBeenCalledTimes(2);
      expect(video.currentTime).toBe(1);
      fireEvent.click(focus);
      expect(document.querySelector(".cut-focus-range")).toBeNull();
      video.currentTime = 10;
      fireEvent.timeUpdate(video);
      expect(video.currentTime).toBe(10);
      expect(paused).toBe(false);
    });

    it("expands the same viewer when native fullscreen is denied and exits with Esc or the button", async () => {
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);
      fireEvent.click(await screen.findByRole("button", { name: /Installed Round/ }));
      const button = await screen.findByTitle("Fullscreen");
      const viewer = button.closest(".cut-viewer") as HTMLElement;
      const video = viewer.querySelector("video");
      viewer.requestFullscreen = vi.fn().mockRejectedValue(new Error("Denied"));
      fireEvent.click(button);
      expect(viewer.classList.contains("cut-expanded")).toBe(true);
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(viewer.classList.contains("cut-expanded")).toBe(false);
      fireEvent.keyDown(document.body, { key: "f" });
      fireEvent.click(screen.getByTitle("Exit fullscreen"));
      expect(viewer.classList.contains("cut-expanded")).toBe(false);
      expect(viewer.querySelector("video")).toBe(video);
    });

    it("owns seek and play keys and requires confirmation for a keyboard replacement", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-1", "Standalone Source", { startTime: 1000, endTime: 9000 }),
      ]);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);
      fireEvent.click(await screen.findByRole("button", { name: /Standalone Source/ }));
      const button = await screen.findByRole("button", { name: "Sources" });
      const video = document.querySelector(".cut-screen video") as HTMLVideoElement;
      Object.defineProperties(video, {
        duration: { value: 60 },
        readyState: { value: 4 },
        videoWidth: { value: 640 },
      });
      const play = vi.spyOn(video, "play").mockResolvedValue(undefined);
      fireEvent.loadedMetadata(video);
      const pageKey = vi.fn();
      window.addEventListener("keydown", pageKey);
      try {
        button.focus();
        fireEvent.keyDown(button, { key: "ArrowRight", shiftKey: true });
        expect(video.currentTime).toBe(5);
        fireEvent.keyDown(document.body, { key: " " });
        expect(play).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
        expect(mocks.saveSegments).not.toHaveBeenCalled();
        expect(screen.getByText("Confirm replacement")).toBeDefined();
        expect(pageKey).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener("keydown", pageKey);
      }
    });
    it("attaches an EroScripts funscript without replacing the active source", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-1", "Standalone Source", {
          videoUri: "file:///tmp/source.mp4",
          funscriptUri: null,
          startTime: 1_000,
          endTime: 9_000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Standalone Source/ })).toBeDefined();
      });
      fireEvent.click(screen.getByRole("button", { name: /Standalone Source/ }));

      await waitFor(() => {
        expect(document.querySelector(".cut-screen video")?.getAttribute("src")).toBe(
          "file:///tmp/source.mp4"
        );
      });

      fireEvent.click(screen.getByRole("button", { name: "Source" }));
      fireEvent.click(screen.getByRole("button", { name: "Search EroScripts" }));
      expect(screen.getByTestId("eroscripts-dialog")).toBeDefined();
      fireEvent.click(
        screen.getByRole("button", { name: "Attach downloaded EroScripts funscript" })
      );

      await waitFor(() => {
        fireEvent.click(screen.getAllByRole("button", { name: "Detect" })[0]);
        expect(screen.getByTestId("auto-detection-panel").getAttribute("data-funscript-uri")).toBe(
          "app://media/eroscripts/downloaded.funscript"
        );
      });
      expect(document.querySelector(".cut-screen video")?.getAttribute("src")).toBe(
        "file:///tmp/source.mp4"
      );
      expect(screen.getByRole("status").textContent).toContain("EroScripts funscript attached.");
    });

    it("exposes timing and cut controls in the workspace", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-1", "Standalone Source", {
          startTime: 1000,
          endTime: 9000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Standalone Source/ })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /Standalone Source/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Cut out/ })).toBeDefined();
        expect(screen.getByLabelText("Round start")).toBeDefined();
      });
    });

    it("shows 'Change Source' button in edit mode that returns to selection", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-1", "Test Round", {
          startTime: 1000,
          endTime: 9000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Test Round/ })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /Test Round/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: "Sources" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /From Round/ })).toBeDefined();
      });
    });
  });

  describe("Edit Step - Hero Selection", () => {
    it("loads hero metadata and rounds when clicking a hero card", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-hero", "Hero Source", {
          heroId: "hero-1",
          hero: {
            id: "hero-1",
            name: "Existing Hero",
            author: "Author A",
            description: "Loaded from library",
          },
          videoUri: "file:///tmp/hero-source.mp4",
          funscriptUri: "file:///tmp/hero-source.funscript",
          startTime: 1000,
          endTime: 9000,
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From Hero/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Existing Hero/ })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /Existing Hero/ }));

      await waitFor(() => {
        fireEvent.click(screen.getByRole("button", { name: "Hero" }));
        expect(screen.getByDisplayValue("Existing Hero")).toBeDefined();
        expect(screen.getByDisplayValue("Author A")).toBeDefined();
        expect(screen.getByDisplayValue("Loaded from library")).toBeDefined();
      });
    });

    it("keeps rounds from other videos out of the selected timeline", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([
        makeRound("round-early", "Earlier Source", {
          heroId: "hero-1",
          hero: {
            id: "hero-1",
            name: "Existing Hero",
            author: "Author A",
            description: "Loaded from library",
          },
          videoUri: "file:///tmp/earlier.mp4",
          startTime: 1000,
          endTime: 5000,
          createdAt: new Date("2026-03-02T11:00:00.000Z"),
        }),
        makeRound("round-late", "Later Source", {
          heroId: "hero-1",
          hero: {
            id: "hero-1",
            name: "Existing Hero",
            author: "Author A",
            description: "Loaded from library",
          },
          videoUri: "file:///tmp/later.mp4",
          startTime: 5000,
          endTime: 9000,
          createdAt: new Date("2026-03-04T11:00:00.000Z"),
        }),
      ]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From Hero/ }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Existing Hero/ })).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: /Existing Hero/ }));

      await waitFor(() => {
        expect(document.querySelector(".cut-screen video")?.getAttribute("src")).toBe(
          "file:///tmp/earlier.mp4"
        );
        expect(screen.getByDisplayValue("Earlier Source")).toBeDefined();
        expect(screen.queryByText(/Later Source/)).toBeNull();
      });
    });

    it("shows error when hero has no usable rounds", async () => {
      mocks.db.round.findInstalled.mockResolvedValue([]);

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From Hero/ }));

      await waitFor(() => {
        expect(screen.getByText(/No heroes with rounds available/)).toBeDefined();
      });
    });
  });

  describe("Edit Step - Local File", () => {
    it("transitions to edit mode when selecting a local video file", async () => {
      mocks.selectConverterVideoFile.mockResolvedValue("/path/to/local-video.mp4");

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From File/ }));
      fireEvent.click(screen.getByRole("button", { name: "Select Video File" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      expect(screen.getByText("local-video.mp4")).toBeDefined();
    });

    it("keeps a funscript attached before selecting a local video file", async () => {
      mocks.selectConverterFunscriptFile.mockResolvedValue("/path/to/local-video.funscript");
      mocks.selectConverterVideoFile.mockResolvedValue("/path/to/local-video.mp4");

      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From File/ }));
      fireEvent.click(screen.getByRole("button", { name: "Select Funscript File" }));

      await waitFor(() => {
        expect(screen.getByText("Local funscript attached: local-video.funscript")).toBeDefined();
      });

      fireEvent.click(screen.getByRole("button", { name: "Select Video File" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      fireEvent.click(screen.getAllByRole("button", { name: "Detect" })[0]);
      expect(screen.getByTestId("auto-detection-panel").getAttribute("data-funscript-uri")).toBe(
        "app://media/%2Fpath%2Fto%2Flocal-video.funscript"
      );
      expect(document.querySelector(".cut-screen video")?.getAttribute("src")).toBe(
        "app://media/%2Fpath%2Fto%2Flocal-video.mp4"
      );
    });

    it("transitions to edit mode when submitting a website video url", async () => {
      mocks.storeGet.mockResolvedValue(true);
      const Component = (Route as unknown as { component: React.FC }).component;
      render(<Component />);

      fireEvent.click(screen.getByRole("button", { name: /From URL/ }));
      fireEvent.change(screen.getByLabelText("Video URL"), {
        target: { value: "https://www.xhamster.com/videos/test-video-123" },
      });
      await waitFor(() => {
        expect(screen.getByLabelText("Funscript URL")).toBeDefined();
      });
      fireEvent.change(screen.getByLabelText("Funscript URL"), {
        target: { value: "https://cdn.example.com/test-video.funscript" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Use Website Source" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Sources" })).toBeDefined();
      });

      expect(screen.getByText("xhamster.com")).toBeDefined();
      expect(screen.getByRole("status").textContent).toContain("Website source loaded");
    });
  });
});
