import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WEBSITE_VIDEO_CACHE_ROOT_PATH_KEY } from "../constants/websiteVideoCacheSettings";

const mocks = vi.hoisted(() => {
  const search = {
    section: undefined as string | undefined,
    focus: undefined as string | undefined,
  };

  return {
    search,
    navigate: vi.fn((options?: { search?: { section?: string } }) => {
      if (options?.search) {
        Object.assign(search, options.search);
      }
    }),
    globalMusic: {
      enabled: true,
      queue: [],
      currentIndex: 0,
      currentTrack: null,
      isPlaying: false,
      isSuppressedByVideo: false,
      volume: 0.45,
      shuffle: false,
      loopMode: "queue" as const,
      setEnabled: vi.fn(async () => {}),
      addTracks: vi.fn(async () => {}),
      removeTrack: vi.fn(async () => {}),
      moveTrack: vi.fn(async () => {}),
      clearQueue: vi.fn(async () => {}),
      play: vi.fn(async () => {}),
      pause: vi.fn(),
      next: vi.fn(async () => {}),
      previous: vi.fn(async () => {}),
      setCurrentTrack: vi.fn(async () => {}),
      setVolume: vi.fn(async () => {}),
      setShuffle: vi.fn(async () => {}),
      setLoopMode: vi.fn(async () => {}),
    },
    handy: {
      provider: "thehandy" as const,
      setProvider: vi.fn(async () => {}),
      connectionKey: "",
      appApiKey: "default-app-key",
      appApiKeyOverride: "",
      isUsingDefaultAppApiKey: true,
      localIp: "",
      intifaceWebsocketUrl: "ws://127.0.0.1:12345",
      intifaceDeviceName: null as string | null,
      intifaceDeviceIndex: null as number | null,
      intifaceVibrationSensitivity: 1,
      setIntifaceVibrationSensitivity: vi.fn(async () => {}),
      funscriptRateLimitEnabled: true,
      setFunscriptRateLimitEnabled: vi.fn(async () => {}),
      funscriptMaxRate: 400,
      funscriptRdpEpsilon: 1,
      setFunscriptRateLimitSettings: vi.fn(async () => {}),
      offsetMs: 0,
      strokeMin: 0,
      strokeMax: 1,
      strokePercent: 100,
      strokeLoading: false,
      strokeError: null as string | null,
      connected: false,
      manuallyStopped: false,
      synced: false,
      syncError: null,
      testDeviceStarting: false,
      testDeviceRunning: false,
      testDeviceStartedAtMs: null as number | null,
      testDeviceError: null as string | null,
      isConnecting: false,
      error: null,
      connect: vi.fn(async () => true),
      connectIntiface: vi.fn(async () => true),
      reconnect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      forceStop: vi.fn(async () => {}),
      adjustOffset: vi.fn(async (deltaMs: number) => deltaMs),
      resetOffset: vi.fn(async () => {}),
      startTestDevice: vi.fn(async () => {}),
      stopTestDevice: vi.fn(async () => {}),
      refreshStroke: vi.fn(async () => {}),
      setStrokePercent: vi.fn(async () => {}),
      setStrokeBounds: vi.fn(async () => {}),
      resetStroke: vi.fn(async () => {}),
      toggleManualStop: vi.fn(async () => "unavailable" as const),
      setSyncStatus: vi.fn(),
    },
    appUpdate: {
      state: {
        status: "up_to_date" as const,
        currentVersion: "0.1.2",
        latestVersion: "0.1.2",
        checkedAtIso: "2026-03-20T00:00:00.000Z",
        releasePageUrl: "https://example.com/release",
        downloadUrl: null,
        releaseNotes: null,
        publishedAtIso: null,
        canAutoUpdate: false,
        errorMessage: null,
      },
      isBusy: false,
      actionLabel: "Check Again",
      menuBadge: undefined,
      menuTone: "success" as const,
      systemMessage: "Installed build is current.",
      triggerPrimaryAction: vi.fn(async () => {}),
    },
  };
});

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({
    useSearch: () => mocks.search,
  }),
  useNavigate: () => mocks.navigate,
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

vi.mock("../utils/audio", () => ({
  playHoverSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

vi.mock("../services/booru", () => ({
  ensureBooruMediaCache: vi.fn(),
  clearBooruMediaCache: vi.fn(),
}));

vi.mock("../services/db", () => ({
  db: {
    install: {
      getAutoScanFolders: vi.fn(async () => []),
      clearAllData: vi.fn(async () => {}),
      backupSettingsNow: vi.fn(async () => {}),
      openSettingsBackupFolder: vi.fn(async () => {}),
      addAutoScanFolderAndScan: vi.fn(),
      removeAutoScanFolder: vi.fn(),
    },
    phash: {
      getScanStatus: vi.fn(async () => null),
    },
    webVideoCache: {
      getScanStatus: vi.fn(async () => null),
      startScan: vi.fn(async () => {}),
      abortScan: vi.fn(async () => {}),
    },
  },
}));

vi.mock("../services/integrations", () => ({
  integrations: {
    listSources: vi.fn(async () => []),
    getSyncStatus: vi.fn(async () => null),
    syncNow: vi.fn(),
    createStashSource: vi.fn(),
    updateStashSource: vi.fn(),
    deleteSource: vi.fn(),
    testStashConnection: vi.fn(),
    searchStashTags: vi.fn(),
    setSourceEnabled: vi.fn(),
  },
}));

vi.mock("../services/trpc", () => ({
  trpc: {
    binaries: {
      getResolvedVersions: {
        query: vi.fn(async () => ({
          ffmpeg: {
            tool: "ffmpeg",
            preference: "auto",
            source: "bundled",
            path: "/bundle/ffmpeg",
            version: "7.1.0",
            error: null,
          },
          ffprobe: {
            tool: "ffprobe",
            preference: "auto",
            source: "bundled",
            path: "/bundle/ffprobe",
            version: "7.1.0",
            error: null,
          },
          ytDlp: {
            tool: "yt-dlp",
            preference: "auto",
            source: "bundled",
            path: "/bundle/yt-dlp",
            version: "2026.04.01",
            error: null,
          },
          checkedAtIso: "2026-04-28T00:00:00.000Z",
        })),
      },
    },
    db: {
      openConfiguredPath: {
        mutate: vi.fn(async () => ({ path: "/tmp/web-video-cache" })),
      },
      clearAllData: {
        mutate: vi.fn(async () => {}),
      },
    },
    eroscripts: {
      getLoginStatus: {
        query: vi.fn(async () => ({
          loggedIn: false,
          username: null,
          hasCredentials: false,
        })),
      },
    },
    store: {
      get: {
        query: vi.fn(async () => null),
      },
      getMany: {
        query: vi.fn(async ({ keys }: { keys: string[] }) => {
          const values: Record<string, unknown> = {};
          for (const key of keys) {
            if (key === "game.intermediary.loadingPrompt")
              values[key] = "animated gif webm score:>300";
            else if (key === "game.intermediary.loadingDurationSec") values[key] = 5;
            else if (key === "game.intermediary.returnPauseSec") values[key] = 4;
            else if (key === "videoHash.ffmpegSourcePreference") values[key] = "auto";
            else if (key === "webVideo.ytDlpBinaryPreference") values[key] = "auto";
            else if (key === "background.video.enabled") values[key] = true;
            else if (key === "game.backgroundWebsiteVideoCaching.enabled") values[key] = true;
            else if (key === "experimental.controllerSupportEnabled") values[key] = false;
            else if (key === "experimental.installWebFunscriptUrlEnabled") values[key] = false;
            else if (key === "round.video.progressBarAlwaysVisible") values[key] = false;
            else if (key === WEBSITE_VIDEO_CACHE_ROOT_PATH_KEY) values[key] = null;
            else values[key] = null;
          }
          return values;
        }),
      },
      set: {
        mutate: vi.fn(async () => {}),
      },
    },
    debug: {
      getState: {
        query: vi.fn(async () => ({
          logLevel: "off",
          anonymizedLogFilePath: "/logs/app.log",
          logFileSizeBytes: 0,
        })),
      },
      getDiagnostics: {
        query: vi.fn(async () => ({
          app: {},
          storage: {},
          hardware: {},
          database: {},
          runtime: {},
          collectionErrors: [],
        })),
      },
      getAllSettings: {
        query: vi.fn(async () => ({})),
      },
      getAvailableGpus: {
        query: vi.fn(async () => []),
      },
    },
  },
}));

vi.mock("../hooks/useGlobalMusic", () => ({
  useGlobalMusic: () => mocks.globalMusic,
}));

vi.mock("../hooks/useGameplayMoaning", () => ({
  useGameplayMoaning: () => ({
    enabled: true,
    queue: [],
    volume: 0.3,
    isAvailableForGameplay: false,
    setEnabled: vi.fn(async () => {}),
    setVolume: vi.fn(async () => {}),
    addTracks: vi.fn(async () => {}),
    addTrackFromUrl: vi.fn(async () => {}),
    addPlaylistFromUrl: vi.fn(async () => ({ addedCount: 0, errorCount: 0 })),
    removeTrack: vi.fn(async () => {}),
    moveTrack: vi.fn(async () => {}),
    clearQueue: vi.fn(async () => {}),
    previewTrack: vi.fn(async () => {}),
    stopPreview: vi.fn(),
    playRandomOneShot: vi.fn(async () => {}),
    startContinuousLoop: vi.fn(async () => {}),
    stopContinuousLoop: vi.fn(),
  }),
}));

vi.mock("../contexts/HandyContext", () => ({
  HAPTICS_TEST_PERIOD_MS: 12000,
  HAPTICS_TEST_ACTIONS: [
    { at: 0, pos: 8 },
    { at: 12000, pos: 8 },
  ],
  useHandy: () => mocks.handy,
}));

vi.mock("../hooks/useAppUpdate", () => ({
  useAppUpdate: () => mocks.appUpdate,
}));

vi.mock("../components/ui/ToastHost", () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

import { SettingsPage } from "./settings";
import { db } from "../services/db";
import { trpc } from "../services/trpc";

describe("Settings website video caching", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.search.section = undefined;
    mocks.search.focus = undefined;

    window.electronAPI = {
      file: {
        convertFileSrc: vi.fn(),
      },
      dialog: {
        selectFolders: vi.fn(),
        selectInstallImportFile: vi.fn(),
        selectPlaylistImportFile: vi.fn(),
        selectPlaylistExportPath: vi.fn(),
        selectPlaylistExportDirectory: vi.fn(),
        selectWebsiteVideoCacheDirectory: vi.fn(),
        selectEroScriptsCacheDirectory: vi.fn(),
        selectMusicCacheDirectory: vi.fn(),
        selectMoaningCacheDirectory: vi.fn(),
        selectConverterVideoFile: vi.fn(),
        selectMapBackgroundFile: vi.fn(),
        selectMusicFiles: vi.fn(async () => []),
        selectMoaningFiles: vi.fn(async () => []),
        addMusicFromUrl: vi.fn(),
        addMusicPlaylistFromUrl: vi.fn(),
        addMoaningFromUrl: vi.fn(),
        addMoaningPlaylistFromUrl: vi.fn(),
        selectConverterFunscriptFile: vi.fn(),
        selectFpackExtractionDirectory: vi.fn(),
        selectMigrationTargetDirectory: vi.fn(),
        selectPortableInstallation: vi.fn(),
      },
      window: {
        isFullscreen: vi.fn(async () => false),
        setFullscreen: vi.fn(async () => false),
        toggleFullscreen: vi.fn(),
        getZoomPercent: vi.fn(async () => 100),
        zoomIn: vi.fn(async () => 110),
        zoomOut: vi.fn(async () => 90),
        resetZoom: vi.fn(async () => 100),
        subscribeToZoom: vi.fn(() => () => {}),
        close: vi.fn(),
      },
      updates: {
        subscribe: vi.fn(() => () => {}),
      },
      appOpen: {
        consumePendingFiles: vi.fn(async () => []),
        subscribe: vi.fn(() => () => {}),
      },
      eroscripts: {
        subscribeToLoginStatus: vi.fn(() => () => {}),
      },
      gpuRecovery: {
        consumeRecoveryHint: vi.fn(async () => false),
        subscribe: vi.fn(() => () => {}),
      },
    };
  });

  it("defaults local read-ahead to 30 seconds and saves changes", async () => {
    mocks.search.section = "gameplay";
    render(<SettingsPage />);
    const input = await screen.findByRole("spinbutton", { name: "Local Video Read-Ahead (s)" });
    expect((input as HTMLInputElement).value).toBe("30");
    fireEvent.change(input, { target: { value: "45" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(trpc.store.set.mutate).toHaveBeenCalledWith({
        key: "game.videoReadAheadSeconds",
        value: 45,
      })
    );
  });

  it("defaults the local video buffer to 300 MiB and saves a custom limit", async () => {
    mocks.search.section = "gameplay";
    render(<SettingsPage />);
    const input = await screen.findByRole("spinbutton", { name: "Local Video Buffer Limit (MiB)" });
    expect((input as HTMLInputElement).value).toBe("300");
    fireEvent.change(input, { target: { value: "512" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(trpc.store.set.mutate).toHaveBeenCalledWith({
        key: "game.videoBufferLimitMiB",
        value: 512,
      })
    );
  });

  it("loads a saved read-ahead value of zero without restoring the default", async () => {
    mocks.search.section = "gameplay";
    vi.mocked(trpc.store.getMany.query).mockImplementationOnce(async ({ keys }) =>
      Object.fromEntries(keys.map((key) => [key, key === "game.videoReadAheadSeconds" ? 0 : null]))
    );
    render(<SettingsPage />);
    const input = await screen.findByRole("spinbutton", { name: "Local Video Read-Ahead (s)" });
    await waitFor(() => expect((input as HTMLInputElement).value).toBe("0"));
  });

  it("does not expose a background website video caching toggle anymore", async () => {
    render(<SettingsPage />);

    expect(
      screen.queryByRole("switch", { name: "Toggle Background Website Video Caching" })
    ).toBeNull();
  });

  it("offers video cache as a separate delete option", async () => {
    const clearAllData = vi.mocked(db.install.clearAllData);

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.queryByText("Loading...")).toBeNull();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Data & Storage/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Manage & Clear Data" }));

    expect(screen.getByText("Video Cache")).toBeDefined();
    expect(
      screen.getByText("Downloaded website videos and generated playback transcodes.")
    ).toBeDefined();
    expect(screen.getByText("Music Cache")).toBeDefined();
    expect(screen.getByText("Downloaded menu music and imported YouTube audio.")).toBeDefined();
    expect(screen.getByText(".fpack Extractions")).toBeDefined();
    expect(
      screen.getByText("Extracted pack contents stored for installed portable packages.")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Video Cache/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Deletion" }));

    await waitFor(() => {
      expect(clearAllData).toHaveBeenCalledWith({
        rounds: true,
        playlists: true,
        stats: true,
        history: true,
        cache: true,
        videoCache: false,
        musicCache: true,
        fpackExtraction: true,
        eroscriptsCache: true,
        acquisitionDownloads: true,
        settings: true,
      });
    });
  });

  it("lets the user clear music and fpack caches independently", async () => {
    const clearAllData = vi.mocked(db.install.clearAllData);

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.queryByText("Loading...")).toBeNull();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Data & Storage/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Manage & Clear Data" }));
    fireEvent.click(screen.getByRole("button", { name: /Music Cache/i }));
    fireEvent.click(screen.getByRole("button", { name: /.fpack Extractions/i }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Deletion" }));

    await waitFor(() => {
      expect(clearAllData).toHaveBeenCalledWith({
        rounds: true,
        playlists: true,
        stats: true,
        history: true,
        cache: true,
        videoCache: true,
        musicCache: false,
        fpackExtraction: false,
        eroscriptsCache: true,
        acquisitionDownloads: true,
        settings: true,
      });
    });
  });

  it("lets the user choose a custom website video cache folder", async () => {
    const setMutate = vi.mocked(trpc.store.set.mutate);
    vi.mocked(window.electronAPI.dialog.selectWebsiteVideoCacheDirectory).mockResolvedValue(
      "/tmp/custom-web-cache"
    );

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.queryByText("Loading...")).toBeNull();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Data & Storage/ })[0]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Choose Folder" })[1]!);

    await waitFor(() => {
      expect(window.electronAPI.dialog.selectWebsiteVideoCacheDirectory).toHaveBeenCalled();
      expect(setMutate).toHaveBeenCalledWith({
        key: WEBSITE_VIDEO_CACHE_ROOT_PATH_KEY,
        value: "/tmp/custom-web-cache",
      });
    });
  });

  it("can reset the website video cache folder back to the default location", async () => {
    vi.mocked(trpc.store.getMany.query).mockImplementation(async ({ keys }: { keys: string[] }) => {
      const values: Record<string, unknown> = {};
      for (const key of keys) {
        if (key === WEBSITE_VIDEO_CACHE_ROOT_PATH_KEY) {
          values[key] = "/tmp/custom-web-cache";
        } else {
          values[key] = null;
        }
      }
      return values;
    });
    const setMutate = vi.mocked(trpc.store.set.mutate);

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.queryByText("Loading...")).toBeNull();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Data & Storage/ })[0]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Use Default" })[1]!);

    await waitFor(() => {
      expect(setMutate).toHaveBeenCalledWith({
        key: WEBSITE_VIDEO_CACHE_ROOT_PATH_KEY,
        value: null,
      });
    });
  });

  it("opens the current website video cache folder", async () => {
    const openConfiguredPathMutate = vi.mocked(trpc.db.openConfiguredPath.mutate);

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.queryByText("Loading...")).toBeNull();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Data & Storage/ })[0]!);
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Open Current Folder" })[1]).toBeDefined();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Open Current Folder" })[1]!);

    await waitFor(() => {
      expect(openConfiguredPathMutate).toHaveBeenCalledWith({
        target: "website-video-cache",
      });
    });
  });

  it("deep-links to the website video cache card and flags runs with failures", async () => {
    vi.mocked(db.webVideoCache.getScanStatus).mockResolvedValue({
      state: "done",
      triggeredBy: "manual",
      startedAt: null,
      finishedAt: null,
      totalCount: 123,
      completedCount: 0,
      skippedCount: 123,
      failedCount: 123,
      currentRoundName: null,
      lastMessage: null,
      errors: [
        {
          resourceId: "res-1",
          roundId: "round-1",
          roundName: "Broken Round",
          url: "https://example.com/video",
          reason: "HTTP 404",
        },
      ],
    } as unknown as Awaited<ReturnType<typeof db.webVideoCache.getScanStatus>>);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    mocks.search.focus = "website-video-cache";

    render(<SettingsPage />);

    expect(await screen.findByText("Finished with failures")).toBeDefined();
    expect(screen.queryByText("Complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry caching" })).toBeDefined();
    expect(screen.getByText("Show failed videos (123)")).toBeDefined();
    expect(screen.getByText("Broken Round")).toBeDefined();
    expect(screen.getByText("HTTP 404")).toBeDefined();
    expect(screen.getByText("…and 122 more")).toBeDefined();
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
      expect(
        document
          .getElementById("settings-website-video-cache")
          ?.getAttribute("data-settings-highlight")
      ).toBe("true");
    });
  });

  it("shows the scan-wide reason when the whole caching run fails", async () => {
    vi.mocked(db.webVideoCache.getScanStatus).mockResolvedValue({
      state: "error",
      startedAt: null,
      finishedAt: null,
      totalCount: 0,
      completedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentRoundName: null,
      currentUrl: null,
      errors: [
        {
          resourceId: "scan",
          roundId: "scan",
          roundName: "Website Video Scan",
          url: "",
          reason: "yt-dlp binary not found",
        },
      ],
    } as unknown as Awaited<ReturnType<typeof db.webVideoCache.getScanStatus>>);
    mocks.search.section = "app";

    render(<SettingsPage />);

    expect(await screen.findByText("Caching stopped: yt-dlp binary not found")).toBeDefined();
    expect(screen.queryByText(/Show failed videos/)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry caching" })).toBeDefined();
  });
});
