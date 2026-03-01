import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function makeLinearPlaylist(id: string, name: string, startingMoney = 120) {
  return {
    id,
    name,
    description: null,
    formatVersion: 1,
    config: {
      playlistVersion: 1,
      boardConfig: {
        mode: "linear" as const,
        totalIndices: 10,
        safePointIndices: [],
        safePointRestMsByIndex: {},
        normalRoundRefsByIndex: {},
        normalRoundOrder: [],
        cumRoundRefs: [],
      },
      saveMode: "none" as const,
      roundStartDelayMs: 20000,
      perkSelection: {
        optionsPerPick: 3,
        triggerChancePerCompletedRound: 0.35,
      },
      perkPool: {
        enabledPerkIds: [],
        enabledAntiPerkIds: [],
      },
      probabilityScaling: {
        initialIntermediaryProbability: 0,
        initialAntiPerkProbability: 0,
        intermediaryIncreasePerRound: 0.02,
        antiPerkIncreasePerRound: 0.015,
        maxIntermediaryProbability: 1,
        maxAntiPerkProbability: 0.75,
        resetIntermediaryProbabilityAfterTrigger: false,
        resetAntiPerkProbabilityAfterTrigger: false,
      },
      economy: {
        startingMoney,
        moneyPerCompletedRound: 50,
        startingScore: 0,
        scorePerCompletedRound: 100,
        scorePerIntermediary: 30,
        scorePerActiveAntiPerk: 25,
        scorePerCumRoundSuccess: 420,
      },
      disableDiceAnimation: false,
      disableInterjectionsDuringCumRounds: true,
      allowPausingDuringFinalCumRound: false,
      dice: {
        min: 1,
        max: 6,
      },
    },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function makeEndlessPlaylist(id: string, name: string) {
  const base = makeLinearPlaylist(id, name);
  return {
    ...base,
    config: {
      ...base.config,
      boardConfig: {
        mode: "endless" as const,
        safePointEveryN: 25,
        perkNodeEveryN: 5,
        initialBatchSize: 50,
        extendBatchSize: 25,
      },
    },
  };
}

function makeGraphPlaylist(id: string, name: string) {
  return {
    id,
    name,
    description: null,
    formatVersion: 1,
    config: {
      playlistVersion: 1,
      boardConfig: {
        mode: "graph" as const,
        startNodeId: "start",
        nodes: [],
        edges: [],
        randomRoundPools: [],
        cumRoundRefs: [],
        pathChoiceTimeoutMs: 6000,
      },
      perkSelection: {
        optionsPerPick: 3,
        triggerChancePerCompletedRound: 0.35,
      },
      perkPool: {
        enabledPerkIds: [],
        enabledAntiPerkIds: [],
      },
      probabilityScaling: {
        initialIntermediaryProbability: 0,
        initialAntiPerkProbability: 0,
        intermediaryIncreasePerRound: 0.02,
        antiPerkIncreasePerRound: 0.015,
        maxIntermediaryProbability: 1,
        maxAntiPerkProbability: 0.75,
        resetIntermediaryProbabilityAfterTrigger: false,
        resetAntiPerkProbabilityAfterTrigger: false,
      },
      economy: {
        startingMoney: 120,
        moneyPerCompletedRound: 50,
        startingScore: 0,
        scorePerCompletedRound: 100,
        scorePerIntermediary: 30,
        scorePerActiveAntiPerk: 25,
        scorePerCumRoundSuccess: 420,
      },
    },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function makeRound(
  id: string,
  name: string,
  options: {
    author?: string;
    difficulty?: number | null;
    type?: "Normal" | "Cum" | "Interjection";
    durationMs?: number;
  } = {}
) {
  return {
    id,
    heroId: null,
    name,
    author: options.author ?? "Author",
    type: options.type ?? "Normal",
    difficulty: options.difficulty ?? null,
    previewImage: null,
    startTime: 0,
    endTime: options.durationMs ?? 180000,
    resources: [],
  };
}

const mocks = vi.hoisted(() => ({
  loaderData: {
    installedRounds: [] as unknown[],
    availablePlaylists: [] as unknown[],
    activePlaylist: null as unknown,
  },
  searchData: {} as Record<string, unknown>,
  navigate: vi.fn(),
  playlists: {
    list: vi.fn(),
    getActive: vi.fn(),
    setActive: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    analyzeImportFile: vi.fn(),
    importFromFile: vi.fn(),
    exportToFile: vi.fn(),
    exportPackage: vi.fn(),
    analyzeExportPackage: vi.fn(),
    getExportPackageStatus: vi.fn(),
    abortExportPackage: vi.fn(),
  },
  installedRoundsCache: {
    getInstalledRoundCatalogCached: vi.fn(async () => []),
  },
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: Record<string, unknown>) => ({
    ...config,
    useLoaderData: () => mocks.loaderData,
    useSearch: () => mocks.searchData,
  }),
  useNavigate: () => mocks.navigate,
}));

vi.mock("../components/AnimatedBackground", () => ({
  AnimatedBackground: () => null,
}));

vi.mock("../components/MenuButton", () => ({
  MenuButton: ({
    label,
    onClick,
    disabled,
  }: {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));

vi.mock("../components/PlaylistPackExportDialog", () => ({
  PlaylistPackExportDialog: ({
    onSubmit,
  }: {
    onSubmit: (input: {
      compressionMode: "copy" | "av1";
      compressionStrength: number;
      audioBitrateKbps: 128 | 192 | 256;
      includeMedia: boolean;
      includeAcquisitionSources: boolean;
      replaceOriginalLinksWithAcquisition: boolean;
      asFpack: boolean;
    }) => Promise<boolean>;
  }) => (
    <button
      type="button"
      onClick={() => {
        void onSubmit({
          compressionMode: "copy",
          compressionStrength: 80,
          audioBitrateKbps: 192,
          includeMedia: true,
          includeAcquisitionSources: true,
          replaceOriginalLinksWithAcquisition: false,
          asFpack: true,
        });
      }}
    >
      Mock Export Pack Submit
    </button>
  ),
}));

vi.mock("../components/PlaylistExportOverlay", () => ({
  PlaylistExportOverlay: () => null,
}));

vi.mock("../components/PlaylistResolutionModal", () => ({
  PlaylistResolutionModal: () => null,
}));

vi.mock("../components/game/RoundVideoOverlay", () => ({
  RoundVideoOverlay: () => null,
}));

vi.mock("../features/map-editor/testSession", async () => {
  const actual = await vi.importActual("../features/map-editor/testSession");
  return actual;
});

vi.mock("../game/playlistResolution", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../game/playlistResolution")>()),
  analyzePlaylistResolution: vi.fn(() => ({
    issues: [],
    counts: { missing: 0, suggested: 0, exact: 0 },
  })),
  applyPlaylistResolutionMapping: vi.fn(),
}));

vi.mock("../game/playlistRuntime", () => ({
  createDefaultPlaylistConfig: vi.fn(() => ({
    playlistVersion: 1,
    boardConfig: {
      mode: "linear",
      totalIndices: 10,
      safePointIndices: [],
      safePointRestMsByIndex: {},
      normalRoundRefsByIndex: {},
      normalRoundOrder: [],
      cumRoundRefs: [],
    },
    perkSelection: { optionsPerPick: 3, triggerChancePerCompletedRound: 0.35 },
    perkPool: { enabledPerkIds: [], enabledAntiPerkIds: [] },
    intermediarySelection: { minPerTriggeredRound: 1, maxPerTriggeredRound: 1 },
    probabilityScaling: {
      initialIntermediaryProbability: 0,
      initialAntiPerkProbability: 0,
      intermediaryIncreasePerRound: 0,
      antiPerkIncreasePerRound: 0,
      maxIntermediaryProbability: 0,
      maxAntiPerkProbability: 0,
      resetIntermediaryProbabilityAfterTrigger: false,
      resetAntiPerkProbabilityAfterTrigger: false,
    },
    disableDiceAnimation: false,
    disableInterjectionsDuringCumRounds: true,
    allowPausingDuringFinalCumRound: false,
    economy: {
      startingMoney: 0,
      moneyPerCompletedRound: 0,
      startingScore: 0,
      scorePerCompletedRound: 0,
      scorePerIntermediary: 0,
      scorePerActiveAntiPerk: 0,
      scorePerCumRoundSuccess: 0,
    },
  })),
  resolvePortableRoundRef: vi.fn(
    (ref: { idHint?: string }, installedRounds: Array<{ id: string }>) =>
      installedRounds.find((round) => round.id === ref.idHint) ?? null
  ),
  toPortableRoundRef: vi.fn(
    (round: { id: string; name: string; author?: string | null; type?: string | null }) => ({
      idHint: round.id,
      name: round.name,
      author: round.author ?? undefined,
      type: round.type ?? "Normal",
    })
  ),
}));

vi.mock("../game/data/perks", () => ({
  getSinglePlayerPerkPool: vi.fn(() => []),
  getSinglePlayerAntiPerkPool: vi.fn(() => []),
}));

vi.mock("../game/data/perkRarity", () => ({
  PERK_RARITY_META: {},
  resolvePerkRarity: vi.fn(() => "common"),
}));

vi.mock("../hooks/usePlayableVideoFallback", () => ({
  usePlayableVideoFallback: vi.fn(() => ({
    getVideoSrc: (uri: string) => uri,
    ensurePlayableVideo: vi.fn(async () => null),
    handleVideoError: vi.fn(),
  })),
}));

vi.mock("../hooks/useInstalledRoundMedia", () => ({
  useInstalledRoundMedia: vi.fn(() => ({
    mediaResources: null,
    isLoading: false,
    loadMediaResources: vi.fn(async () => null),
  })),
}));

vi.mock("../hooks/useSfwMode", () => ({
  useSfwMode: vi.fn(() => false),
}));

vi.mock("../services/db", () => ({
  db: {
    round: {
      findInstalled: vi.fn(),
    },
  },
}));

vi.mock("../services/installedRoundsCache", () => ({
  getInstalledRoundCatalogCached: mocks.installedRoundsCache.getInstalledRoundCatalogCached,
}));

vi.mock("../services/playlists", () => ({
  playlists: mocks.playlists,
}));

vi.mock("../utils/audio", () => ({
  playHoverSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

import { Route } from "./playlist-workshop";

const Component = (Route as unknown as { component: () => ReactElement }).component;
let animationFrameQueue: Array<FrameRequestCallback | undefined> = [];

function flushAnimationFrames() {
  const callbacks = animationFrameQueue;
  animationFrameQueue = [];
  callbacks.forEach((callback) => callback?.(performance.now()));
}

async function waitForRoundsReady() {
  await waitFor(() => {
    flushAnimationFrames();
    expect(screen.getByText("Selected Rounds")).toBeDefined();
  });
}

function buildRoundRef(round: ReturnType<typeof makeRound>) {
  return {
    idHint: round.id,
    name: round.name,
    author: round.author,
    type: round.type,
  };
}

function getSectionByHeading(heading: string): HTMLElement {
  const section = screen.getByText(heading).closest("section");
  if (!section) {
    throw new Error(`Could not find section for heading: ${heading}`);
  }
  return section as HTMLElement;
}

function clickSidebarSection(
  sectionName: "Playlist" | "Rounds" | "Session" | "Timing & Probabilities"
) {
  const sectionButton = screen
    .getAllByRole("button")
    .find((button) => button.textContent?.includes(sectionName));
  if (!sectionButton) {
    throw new Error(`Could not find section button: ${sectionName}`);
  }

  fireEvent.click(sectionButton);
}

async function openLinearPlaylistAndSection(
  playlistName: string,
  sectionName: "Rounds" | "Session"
) {
  render(<Component />);

  fireEvent.click(screen.getByRole("button", { name: new RegExp(playlistName, "i") }));

  clickSidebarSection(sectionName);

  if (sectionName === "Rounds") {
    await waitForRoundsReady();
  }

  const readyHeading = sectionName === "Rounds" ? "Selected Rounds" : "Round Count";
  await waitFor(() => {
    expect(screen.getByText(readyHeading)).toBeDefined();
  });
}

beforeEach(() => {
  animationFrameQueue = [];
  window.electronAPI = {
    file: {
      convertFileSrc: vi.fn((filePath: string) => `app://media/${encodeURIComponent(filePath)}`),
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
      selectMusicFiles: vi.fn(),
      selectMoaningFiles: vi.fn(),
      addMusicFromUrl: vi.fn(),
      addMusicPlaylistFromUrl: vi.fn(),
      addMoaningFromUrl: vi.fn(),
      addMoaningPlaylistFromUrl: vi.fn(),
    },
  } as unknown as typeof window.electronAPI;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    animationFrameQueue.push(callback);
    return animationFrameQueue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    if (id <= 0) return;
    animationFrameQueue[id - 1] = undefined;
  });
  window.sessionStorage.clear();
  const playlist = makeGraphPlaylist("graph-playlist", "Graph Playlist");
  mocks.loaderData = {
    installedRounds: [],
    availablePlaylists: [playlist],
    activePlaylist: playlist,
  };
  mocks.searchData = {};
  mocks.playlists.list.mockResolvedValue([playlist]);
  mocks.playlists.getActive.mockResolvedValue(playlist);
  mocks.playlists.setActive.mockResolvedValue(undefined);
  mocks.playlists.create.mockResolvedValue(
    makeGraphPlaylist("created-playlist", "Created Playlist")
  );
  mocks.playlists.update.mockImplementation(
    async ({ playlistId, config }: { playlistId: string; config: unknown }) => ({
      ...makeLinearPlaylist(playlistId, "Updated Playlist"),
      config,
    })
  );
  mocks.playlists.analyzeImportFile.mockResolvedValue({
    metadata: { name: "Imported Playlist", description: null, exportedAt: null },
    config: makeGraphPlaylist("imported-playlist", "Imported Playlist").config,
    resolution: {
      issues: [],
      counts: { missing: 0, suggested: 0, exact: 0 },
      exactMapping: {},
      suggestedMapping: {},
    },
  });
  mocks.playlists.importFromFile.mockResolvedValue({
    playlist: makeGraphPlaylist("imported-playlist", "Imported Playlist"),
    report: {
      issues: [],
      counts: { missing: 0, suggested: 0, exact: 0 },
      exactMapping: {},
      suggestedMapping: {},
      appliedMapping: {},
    },
  });
  mocks.playlists.exportToFile.mockResolvedValue(undefined);
  mocks.playlists.exportPackage.mockResolvedValue({
    exportDir: "/tmp/Linear Playlist",
    playlistFilePath: "/tmp/Linear Playlist/Linear Playlist.fplay",
    fpackPath: "/tmp/Linear Playlist.fpack",
    sidecarFiles: 0,
    videoFiles: 0,
    funscriptFiles: 0,
    musicFiles: 0,
    referencedRounds: 0,
    compression: {
      enabled: false,
      encoderName: null,
      encoderKind: null,
      strength: 80,
      reencodedVideos: 0,
      alreadyAv1Copied: 0,
      actualVideoBytes: 0,
    },
  });
  mocks.playlists.analyzeExportPackage.mockResolvedValue({
    videoTotals: {
      uniqueVideos: 0,
      localVideos: 0,
      remoteVideos: 0,
      alreadyAv1Videos: 0,
      estimatedReencodeVideos: 0,
    },
    compression: {
      supported: false,
      defaultMode: "copy",
      encoderName: null,
      encoderKind: null,
      warning: null,
      strength: 80,
      estimate: {
        sourceVideoBytes: 0,
        expectedVideoBytes: 0,
        savingsBytes: 0,
        estimatedCompressionSeconds: 0,
        approximate: false,
      },
    },
    settings: {
      outputContainer: "mp4",
      audioCodec: "aac",
      audioBitrateKbps: 128,
      lowPriority: true,
      parallelJobs: 1,
    },
    estimate: {
      sourceVideoBytes: 0,
      expectedVideoBytes: 0,
      savingsBytes: 0,
      estimatedCompressionSeconds: 0,
      approximate: false,
    },
  });
  mocks.playlists.getExportPackageStatus.mockResolvedValue({ state: "idle" });
  mocks.playlists.abortExportPackage.mockResolvedValue({ state: "idle" });
  mocks.installedRoundsCache.getInstalledRoundCatalogCached.mockImplementation(
    async () => mocks.loaderData.installedRounds
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PlaylistWorkshopRoute", () => {
  it("does not list the hidden Endless Run playlist", async () => {
    const linear = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const endlessRun = makeEndlessPlaylist("endless-run", "Endless Run");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [endlessRun, linear],
      activePlaylist: endlessRun,
    };
    mocks.playlists.list.mockResolvedValue([endlessRun, linear]);
    mocks.playlists.getActive.mockResolvedValue(endlessRun);

    render(<Component />);

    expect(screen.getByText("Select Playlist")).toBeDefined();
    expect(screen.getByRole("button", { name: /linear playlist/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /endless run/i })).toBeNull();
  });

  it("shows an empty state when no playlist exists", async () => {
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [],
      activePlaylist: null,
    };

    render(<Component />);

    expect(screen.getByText(/no playlists yet/i)).toBeDefined();
    expect(screen.getByRole("button", { name: "Create Playlist" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Import .fplay" })).toBeNull();
  });

  it("directs graph playlists to the advanced map editor", async () => {
    mocks.searchData = { open: "active" };
    render(<Component />);

    expect(screen.getByText("Opening Graph Editor")).toBeDefined();
    expect(
      screen.getByText(/this playlist uses a graph board, so it opens in the advanced map editor/i)
    ).toBeDefined();

    await waitFor(() => {
      expect(mocks.playlists.setActive).toHaveBeenCalledWith("graph-playlist");
      expect(mocks.navigate).toHaveBeenCalledWith({ to: "/map-editor" });
    });

    expect(window.sessionStorage.getItem("mapEditor.testPlaylistId")).toBe("graph-playlist");
  });

  it("keeps the workshop overview accessible for graph playlists by default", async () => {
    render(<Component />);

    expect(screen.getByText("Select Playlist")).toBeDefined();
    expect(screen.getByText("Select Playlist")).toBeDefined();
    expect(screen.getByRole("button", { name: /graph playlist/i })).toBeDefined();

    await waitFor(() => {
      expect(mocks.navigate).not.toHaveBeenCalledWith({ to: "/map-editor" });
    });
  });

  it("opens a linear playlist from the overview without changing hook order", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: null,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(null);

    render(<Component />);

    expect(screen.getByText("Select Playlist")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));

    await waitFor(() => {
      expect(screen.getByText("Select, create, and manage playlists.")).toBeDefined();
    });
  });

  it.each(["Updated description\nSecond line", ""])(
    "persists the linear playlist description %j",
    async (description) => {
      const playlist = {
        ...makeLinearPlaylist("linear-playlist", "Linear Playlist"),
        description: "Existing description",
      };
      mocks.loaderData = {
        installedRounds: [],
        availablePlaylists: [playlist],
        activePlaylist: playlist,
      };
      mocks.playlists.list.mockResolvedValue([playlist]);
      mocks.playlists.getActive.mockResolvedValue(playlist);
      render(<Component />);
      fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
      const field = (await screen.findByLabelText("Description")) as HTMLTextAreaElement;
      expect(field.value).toBe("Existing description");
      fireEvent.change(field, { target: { value: description } });
      await waitFor(() => {
        expect(
          (screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled
        ).toBe(false);
      });
      fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));
      await waitFor(() => {
        expect(mocks.playlists.update).toHaveBeenCalledWith(
          expect.objectContaining({ playlistId: "linear-playlist", description })
        );
      });
    }
  );

  it("loads and saves starting money for linear playlists", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist", 275);
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));

    const startingMoneyInput = await screen.findByDisplayValue("275");
    expect(startingMoneyInput).toBeDefined();

    fireEvent.change(startingMoneyInput, { target: { value: "410" } });
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.economy.startingMoney).toBe(410);
  });

  it("retains every queued round when saving without visiting the rounds tab", async () => {
    const first = makeRound("round-1", "Round 1");
    const second = makeRound("round-2", "Round 2");
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.normalRoundOrder = [buildRoundRef(first), buildRoundRef(second)];
    mocks.loaderData = {
      installedRounds: [first, second],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    const update = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(update.config.boardConfig.normalRoundOrder).toEqual(
      playlist.config.boardConfig.normalRoundOrder
    );
  });

  it("preserves unresolved round references during unrelated edits", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist", 120);
    const unresolved = { idHint: "missing", name: "Missing Round", type: "Normal" as const };
    playlist.config.boardConfig.normalRoundOrder = [unresolved];
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));
    const money = await screen.findByDisplayValue("120");
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    fireEvent.change(money, { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    expect(mocks.playlists.update.mock.calls[0]?.[0]?.config.boardConfig.normalRoundOrder).toEqual([
      unresolved,
    ]);
  });

  it("keeps both drafts when switching modes and saves just the concrete queue", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const round = {
      ...makeRound("r", "Orbit", { difficulty: 3 }),
      heroId: "h",
      hero: { id: "h", name: "Nova" },
      resources: [{ phash: null }],
    };
    playlist.config.boardConfig.normalRoundOrder = [buildRoundRef(round)];
    mocks.loaderData = {
      installedRounds: [round],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);
    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    const switchMode = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByRole("button", { name: "Concrete rounds", pressed: true })).toBeDefined();
    switchMode("Sources");
    expect(screen.queryByText("Selected Rounds")).toBeNull();
    switchMode("Add source Nova");
    switchMode("Concrete rounds");
    expect(screen.queryByText("Run order")).toBeNull();
    expect(screen.getByText("Selected: 1")).toBeDefined();
    switchMode("Sources");
    expect(screen.getByRole("button", { name: "Remove source" })).toBeDefined();
    switchMode("Remove source");
    expect(screen.getByRole("button", { name: "Sources", pressed: true })).toBeDefined();
    switchMode("💾 Save");
    expect(mocks.playlists.update).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
    switchMode("Concrete rounds");
    switchMode("💾 Save");
    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    const board = mocks.playlists.update.mock.calls[0][0].config.boardConfig;
    expect(board.heroSources).toBeUndefined();
    expect(board.normalRoundOrder).toEqual([buildRoundRef(round)]);
  });

  it("opens a new Sources playlist directly in the source editor", async () => {
    mocks.loaderData = { installedRounds: [], availablePlaylists: [], activePlaylist: null };
    mocks.playlists.create.mockImplementationOnce(async ({ name, config }) => {
      const created = { ...makeLinearPlaylist("new-sources", name), config };
      mocks.playlists.list.mockResolvedValue([created]);
      mocks.playlists.getActive.mockResolvedValue(created);
      return created;
    });
    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: "Create Playlist" }));
    fireEvent.click(screen.getByRole("button", { name: "Sources" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Drop sources here")).toBeDefined();
    expect(screen.getByRole("button", { name: "Sources", pressed: true })).toBeDefined();
    expect(mocks.playlists.create).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({
          boardConfig: expect.objectContaining({ heroSources: [], normalRoundOrder: [] }),
        }),
      })
    );
  });

  it("edits board stages and checkpoint positions in Sources and Session", async () => {
    const playlist = makeLinearPlaylist("stages", "Stage editor");
    playlist.config.boardConfig.totalIndices = 100;
    playlist.config.boardConfig.safePointIndices = [25, 50, 75];
    const rounds = [1, 2, 3, 4, 5].map((difficulty) => ({
      ...makeRound(String(difficulty), "Pick " + difficulty, { difficulty }),
      heroId: "hero",
      hero: { id: "hero", name: "Nova" },
      resources: [{ phash: null }],
    }));
    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);
    await openLinearPlaylistAndSection("Stage editor", "Rounds");
    fireEvent.click(screen.getByRole("button", { name: "Sources" }));
    fireEvent.click(screen.getByRole("button", { name: "Add source Nova" }));
    expect(screen.getByText("1–24")).toBeDefined();
    expect(screen.getByText("26–49")).toBeDefined();
    expect(screen.getAllByLabelText("Min")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    expect(screen.getAllByLabelText("Min")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Remove stage 5" }));
    expect(screen.getByText("76–100")).toBeDefined();
    const checkpoint = screen.getByLabelText("Checkpoint after stage 1");
    fireEvent.change(checkpoint, { target: { value: "20" } });
    fireEvent.blur(checkpoint);
    expect(screen.getByText("1–19")).toBeDefined();
    expect(screen.getByText("21–49")).toBeDefined();
    fireEvent.change(within(screen.getByRole("group", { name: "Stage 2" })).getByLabelText("Max"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview draw" }));
    expect(screen.getByText("Checkpoint 20")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Split stage 2" }));
    expect(screen.getByText("21–34")).toBeDefined();
    expect(screen.getByText("36–49")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Remove stage 3" }));
    const cards = screen.getAllByRole("group", { name: /^Stage [1-4]$/ });
    cards.forEach((card, i) => {
      vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(i * 150, 0, 140, 180));
    });
    const handle = within(cards[3]).getByRole("button", { name: /Drag to reorder/ });
    handle.focus();
    fireEvent.keyDown(handle, { code: "Space" });
    await waitFor(() => expect(handle.getAttribute("aria-pressed")).toBe("true"));
    fireEvent.keyDown(document, { code: "ArrowLeft" });
    fireEvent.keyDown(document, { code: "Space" });
    await waitFor(() => expect(screen.getByText("51–75")).toBeDefined());
    clickSidebarSection("Session");
    expect(screen.getByText("21–49")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));
    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    const board = mocks.playlists.update.mock.calls[0][0].config.boardConfig;
    expect(board.safePointIndices).toEqual([20, 50, 76]);
    expect(board.difficultySections[2].minDifficulty).toBe(4);
    expect(board.difficultySections[1]).toEqual({
      startIndex: 21,
      endIndex: 49,
      minDifficulty: 2,
      maxDifficulty: 4,
    });
    expect(board.heroSources[0]).not.toHaveProperty("minDifficulty");
  });

  it("drags a hero into Sources, pins a round and saves a per-run recipe", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = [2, 3].map((difficulty) => ({
      ...makeRound(String(difficulty), "Pick " + difficulty, { difficulty }),
      heroId: "hero",
      hero: { id: "hero", name: "Collection" },
      resources: [{ phash: null }],
    }));
    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);
    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    fireEvent.click(screen.getByRole("button", { name: "Sources" }));
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(screen.getByRole("button", { name: "Add source Collection" }), {
      dataTransfer,
    });
    const target = screen.getByText("Drop sources here");
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    fireEvent.click(screen.getByText("Choose specific rounds"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Pick 3/ }));
    fireEvent.change(screen.getByLabelText("Min"), { target: { value: "4" } });
    expect(screen.getByText("No matching rounds")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Min"), { target: { value: "2" } });
    fireEvent.click(screen.getByText("Add individual rounds"));
    const individual = screen.getByRole("button", { name: "Pin round Pick 2" });
    fireEvent.click(individual);
    fireEvent.click(screen.getAllByRole("button", { name: "Move source up" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Preview draw" }));
    expect(screen.getByText(/Sample only/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));
    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    expect(mocks.playlists.update.mock.calls[0]?.[0]?.config.boardConfig).toMatchObject({
      normalRoundOrder: [],
      difficultySections: [{ startIndex: 1, endIndex: 10, minDifficulty: 2, maxDifficulty: 5 }],
      heroSources: [
        { heroId: "hero", specific: true, roundRefs: [{ idHint: "2" }] },
        {
          heroId: "hero",
          specific: true,
          roundRefs: [{ idHint: "3" }],
        },
      ],
    });
  });

  it("discards stale hero-round references when the normal queue is intentionally cleared", async () => {
    const remaining = makeRound("hero-round-1", "Hero Round 1");
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.normalRoundOrder = [
      buildRoundRef(remaining),
      { idHint: "hero-round-2", name: "Hero Round 2", type: "Normal" },
    ];
    mocks.loaderData = {
      installedRounds: [remaining],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    expect(mocks.playlists.update.mock.calls[0]?.[0]?.config.boardConfig.normalRoundOrder).toEqual(
      []
    );
  });

  it("discards stale cum-round references when the cum pool is intentionally edited", async () => {
    const remaining = makeRound("cum-round-1", "Cum Round 1", { type: "Cum" });
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.cumRoundRefs = [
      buildRoundRef(remaining),
      { idHint: "cum-round-2", name: "Cum Round 2", type: "Cum" },
    ];
    mocks.loaderData = {
      installedRounds: [remaining],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    const cumSectionButton = screen
      .getAllByRole("button")
      .find((button) => button.textContent?.includes("Cum Rounds"));
    if (!cumSectionButton) throw new Error("Cum Rounds section button was not found");
    fireEvent.click(cumSectionButton);
    await waitFor(() => expect(screen.getByText("How cum rounds work")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Exclude selected" }));
    expect(screen.getByText(/No eligible rounds/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Excluded" }));
    fireEvent.click(screen.getByRole("button", { name: /Perks & Anti-Perks/ }));
    fireEvent.click(screen.getByLabelText("Pause overflow"));
    fireEvent.change(screen.getByLabelText("Max pauses"), { target: { value: "" } });
    expect((screen.getByLabelText("Max pauses") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Max pauses"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => expect(mocks.playlists.update).toHaveBeenCalledTimes(1));
    expect(mocks.playlists.update.mock.calls[0]?.[0]?.config).toMatchObject({
      pauseOverflow: { pauses: 5, skips: 1 },
      excludeCumRounds: true,
      boardConfig: { cumRoundRefs: [] },
    });
  });

  it("cannot overwrite a playlist when catalog loading fails", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);
    mocks.installedRoundsCache.getInstalledRoundCatalogCached.mockRejectedValueOnce(
      new Error("catalog unavailable")
    );

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));

    expect(
      await screen.findByText(/saving is disabled to protect the existing queue/i)
    ).toBeDefined();
    const save = screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(mocks.playlists.update).not.toHaveBeenCalled();
  });

  it("saves the disable dice animation option for linear playlists", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /disable dice animation toggle/i }));
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.disableDiceAnimation).toBe(true);
  });

  it("saves probability reset toggles for linear playlists", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: /reset intermediary chance after trigger toggle/i,
      })
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /reset anti-perk chance after trigger toggle/i,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.probabilityScaling.resetIntermediaryProbabilityAfterTrigger).toBe(
      true
    );
    expect(updateCall.config.probabilityScaling.resetAntiPerkProbabilityAfterTrigger).toBe(true);
  });

  it("defaults cum-round interjection suppression to enabled and saves an opt-out", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    const toggle = screen.getByRole("button", {
      name: /do not play interjections in a cum round toggle/i,
    });
    expect(toggle.textContent).toContain("Enabled");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.disableInterjectionsDuringCumRounds).toBe(false);
  });

  it("defaults final cum-round pausing to disabled and saves an opt-in", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "💾 Save" }) as HTMLButtonElement).disabled).toBe(
        false
      );
    });
    const toggle = screen.getByRole("button", {
      name: /allow pausing during the final cum round toggle/i,
    });
    expect(toggle.textContent).toContain("Disabled");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.allowPausingDuringFinalCumRound).toBe(true);
  });

  it("exports .fplay after persisting dirty linear playlist changes", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportPath).mockResolvedValue(
      "/tmp/TEST.fplay"
    );
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist", 120);
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Session");
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));

    const startingMoneyInput = await screen.findByDisplayValue("120");
    fireEvent.change(startingMoneyInput, { target: { value: "410" } });
    clickSidebarSection("Playlist");
    fireEvent.click(screen.getByRole("button", { name: "Export .fplay" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
      expect(mocks.playlists.exportToFile).toHaveBeenCalledWith(
        "linear-playlist",
        "/tmp/TEST.fplay"
      );
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.economy.startingMoney).toBe(410);
    expect(mocks.playlists.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.playlists.exportToFile.mock.invocationCallOrder[0]!
    );
  });

  it("shows a notice when .fplay export fails", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportPath).mockResolvedValue(
      "/tmp/TEST.fplay"
    );
    mocks.playlists.exportToFile.mockRejectedValueOnce(new Error("Disk is full."));
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Session");

    clickSidebarSection("Playlist");
    fireEvent.click(screen.getByRole("button", { name: "Export .fplay" }));

    expect(await screen.findAllByText("Disk is full.")).not.toHaveLength(0);
  });

  it("exports playlist packs after persisting dirty linear playlist changes", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportDirectory).mockResolvedValue("/tmp");
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist", 120);
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Session");
    fireEvent.click(screen.getByRole("button", { name: /timing & probabilities/i }));

    const startingMoneyInput = await screen.findByDisplayValue("120");
    fireEvent.change(startingMoneyInput, { target: { value: "410" } });
    clickSidebarSection("Playlist");
    fireEvent.click(screen.getByRole("button", { name: "Export Pack" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mock Export Pack Submit" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
      expect(mocks.playlists.exportPackage).toHaveBeenCalledWith({
        playlistId: "linear-playlist",
        directoryPath: "/tmp",
        compressionMode: "copy",
        compressionStrength: 80,
        audioBitrateKbps: 192,
        includeMedia: true,
        includeAcquisitionSources: true,
        replaceOriginalLinksWithAcquisition: false,
        asFpack: true,
      });
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };
    expect(updateCall.config.economy.startingMoney).toBe(410);
    expect(mocks.playlists.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.playlists.exportPackage.mock.invocationCallOrder[0]!
    );
  });

  it("switches the editable playlist when selecting from the active playlist menu", async () => {
    const alpha = makeLinearPlaylist("alpha-playlist", "Alpha Playlist");
    const beta = makeLinearPlaylist("beta-playlist", "Beta Playlist", 375);
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [alpha, beta],
      activePlaylist: alpha,
    };
    mocks.playlists.list.mockResolvedValue([alpha, beta]);
    mocks.playlists.getActive.mockResolvedValue(beta);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /alpha playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /change playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: /beta playlist/i }));

    await waitFor(() => {
      expect(mocks.playlists.setActive).toHaveBeenCalledWith("beta-playlist");
      expect(screen.getByText("Beta Playlist")).toBeDefined();
    });
  });

  it("moves added rounds into the selected queue and auto-grows round count", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 2;
    const rounds = [
      makeRound("round-1", "Round 1"),
      makeRound("round-2", "Round 2"),
      makeRound("round-3", "Round 3"),
    ];

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const selectedSection = getSectionByHeading("Selected Rounds");
    const availableSection = getSectionByHeading("Available Rounds");

    for (const roundName of ["Round 1", "Round 2", "Round 3"]) {
      const roundCard = within(availableSection).getByRole("group", {
        name: `Available round ${roundName}`,
      });
      fireEvent.click(within(roundCard).getByRole("button", { name: "Add to queue" }));
    }

    expect(within(selectedSection).getByText("Round 1")).toBeDefined();
    expect(within(selectedSection).getByText("Round 2")).toBeDefined();
    expect(within(selectedSection).getByText("Round 3")).toBeDefined();
    expect(within(availableSection).queryByText("Round 1")).toBeNull();
    expect(within(availableSection).queryByText("Round 2")).toBeNull();
    expect(within(availableSection).queryByText("Round 3")).toBeNull();

    clickSidebarSection("Session");
    expect(screen.getByDisplayValue("3")).toBeDefined();
  });

  it("accounts for safe points when auto-growing queue capacity", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 3;
    playlist.config.boardConfig.safePointIndices = [2];
    const round1 = makeRound("round-1", "Round 1");
    const round2 = makeRound("round-2", "Round 2");
    const round3 = makeRound("round-3", "Round 3");
    playlist.config.boardConfig.normalRoundOrder = [buildRoundRef(round1), buildRoundRef(round2)];

    mocks.loaderData = {
      installedRounds: [round1, round2, round3],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const availableSection = getSectionByHeading("Available Rounds");
    const roundCard = within(availableSection).getByRole("group", {
      name: "Available round Round 3",
    });
    fireEvent.click(within(roundCard).getByRole("button", { name: "Add to queue" }));

    expect(screen.getByText("Minimum Round Count: 4")).toBeDefined();

    clickSidebarSection("Session");
    expect(screen.getByDisplayValue("4")).toBeDefined();
  });

  it("allows difficulty section values to be cleared while entering a replacement", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 100;

    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    fireEvent.click(screen.getByRole("button", { name: "Add Section" }));

    const startInput = screen.getByLabelText("Start") as HTMLInputElement;
    const minDifficultyInput = screen.getByLabelText("Min D") as HTMLInputElement;

    fireEvent.focus(startInput);
    fireEvent.change(startInput, { target: { value: "" } });
    expect(startInput.value).toBe("");
    fireEvent.change(startInput, { target: { value: "25" } });
    fireEvent.blur(startInput);

    fireEvent.focus(minDifficultyInput);
    fireEvent.change(minDifficultyInput, { target: { value: "" } });
    expect(minDifficultyInput.value).toBe("");
    fireEvent.change(minDifficultyInput, { target: { value: "4" } });
    fireEvent.blur(minDifficultyInput);

    expect(startInput.value).toBe("25");
    expect(minDifficultyInput.value).toBe("4");

    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));
    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"] & {
        boardConfig: ReturnType<typeof makeLinearPlaylist>["config"]["boardConfig"] & {
          difficultySections: Array<{
            startIndex: number;
            endIndex: number;
            minDifficulty: number;
            maxDifficulty: number;
          }>;
        };
      };
    };
    expect(updateCall.config.boardConfig.difficultySections).toEqual([
      {
        startIndex: 25,
        endIndex: 100,
        minDifficulty: 4,
        maxDifficulty: 5,
      },
    ]);
  });

  it("creates suggested sections immediately but confirms before replacing existing sections", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 100;
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    fireEvent.click(screen.getByRole("button", { name: "Create Suggested Sections" }));
    expect(screen.queryByText(/replaces every existing difficulty section/i)).toBeNull();
    expect(screen.getAllByLabelText("Start")).toHaveLength(4);
    expect(
      screen.getAllByLabelText("Min D").map((input) => (input as HTMLInputElement).value)
    ).toEqual(["1", "2", "3", "4"]);
    expect(
      screen.getAllByLabelText("Max D").map((input) => (input as HTMLInputElement).value)
    ).toEqual(["2", "3", "4", "5"]);

    fireEvent.click(screen.getByRole("button", { name: "Create Suggested Sections" }));
    expect(screen.getByText(/replaces every existing difficulty section/i)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getAllByLabelText("Start")).toHaveLength(4);
  });

  it("clamps round count instead of pruning selected rounds", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 10;
    playlist.config.boardConfig.safePointIndices = [2];
    const rounds = [
      makeRound("round-1", "Round 1"),
      makeRound("round-2", "Round 2"),
      makeRound("round-3", "Round 3"),
      makeRound("round-4", "Round 4"),
    ];
    playlist.config.boardConfig.normalRoundOrder = rounds.map(buildRoundRef);

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    clickSidebarSection("Session");
    expect(await screen.findByText("Round Count")).toBeDefined();

    const roundCountInput = screen.getByDisplayValue("10");
    fireEvent.change(roundCountInput, { target: { value: "3" } });

    expect(screen.getByDisplayValue("5")).toBeDefined();

    clickSidebarSection("Rounds");
    await waitForRoundsReady();

    expect(screen.getByText("Selected: 4")).toBeDefined();
    expect(screen.getByText("Minimum Round Count: 5")).toBeDefined();
  });

  it("sorts selected rounds by difficulty with unknown first", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const hard = makeRound("round-hard", "Hard Round", { difficulty: 5 });
    const easy = makeRound("round-easy", "Easy Round", { difficulty: 1 });
    const unknown = makeRound("round-unknown", "Mystery Round", { difficulty: null });
    playlist.config.boardConfig.normalRoundOrder = [
      buildRoundRef(hard),
      buildRoundRef(easy),
      buildRoundRef(unknown),
    ];

    mocks.loaderData = {
      installedRounds: [hard, easy, unknown],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const selectedSection = getSectionByHeading("Selected Rounds");
    fireEvent.click(within(selectedSection).getByRole("button", { name: /Sort/i }));
    expect(screen.getByText("Reorder selected rounds?")).toBeDefined();
    const sortConfirmButtons = screen.getAllByRole("button", { name: "Sort by Difficulty" });
    fireEvent.click(sortConfirmButtons[sortConfirmButtons.length - 1]!);
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };

    expect(updateCall.config.boardConfig.normalRoundOrder).toEqual([
      buildRoundRef(unknown),
      buildRoundRef(easy),
      buildRoundRef(hard),
    ]);
  });

  it("asks for confirmation before changing the whole selected round order", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = [
      makeRound("round-1", "Round 1", { difficulty: 3 }),
      makeRound("round-2", "Round 2", { difficulty: 1 }),
      makeRound("round-3", "Round 3", { difficulty: 5 }),
    ];
    playlist.config.boardConfig.normalRoundOrder = rounds.map(buildRoundRef);

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const selectedSection = getSectionByHeading("Selected Rounds");
    for (const buttonName of [/Sort by Difficulty/i, /Random/i, /Progressive/i]) {
      fireEvent.click(within(selectedSection).getByRole("button", { name: buttonName }));
      expect(screen.getByText("Reorder selected rounds?")).toBeDefined();
      expect(
        screen.getByText("This changes the order of the entire selected round list. Continue?")
      ).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    }

    fireEvent.click(within(selectedSection).getByRole("button", { name: /Clear/i }));
    expect(screen.getByText("Clear selected rounds?")).toBeDefined();
    expect(
      screen.getByText("This changes the order of the entire selected round list. Continue?")
    ).toBeDefined();
  });

  it("adds visible rounds in the current available order and saves round count", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    playlist.config.boardConfig.totalIndices = 2;
    const selected = makeRound("round-3", "Charlie Round");
    const alpha = makeRound("round-1", "Alpha Round");
    const bravo = makeRound("round-2", "Bravo Round");
    playlist.config.boardConfig.normalRoundOrder = [buildRoundRef(selected)];

    mocks.loaderData = {
      installedRounds: [selected, bravo, alpha],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const availableSection = getSectionByHeading("Available Rounds");
    fireEvent.click(within(availableSection).getByRole("button", { name: "Add Visible" }));
    fireEvent.click(screen.getByRole("button", { name: "💾 Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makeLinearPlaylist>["config"];
    };

    expect(updateCall.config.boardConfig.totalIndices).toBe(3);
    expect(updateCall.config.boardConfig.normalRoundOrder).toEqual([
      buildRoundRef(selected),
      buildRoundRef(alpha),
      buildRoundRef(bravo),
    ]);
  });

  it("defaults to Normal rounds and lets users reveal other types with compact filters", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const normal = makeRound("normal", "Normal Pick");
    const cum = makeRound("cum", "Cum Pick", { type: "Cum" });
    const interjection = makeRound("interjection", "Interjection Pick", {
      type: "Interjection",
    });

    mocks.loaderData = {
      installedRounds: [normal, cum, interjection],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const availableSection = getSectionByHeading("Available Rounds");
    expect(
      within(availableSection).getByRole("group", { name: "Available round Normal Pick" })
    ).toBeDefined();
    expect(
      within(availableSection).queryByRole("group", { name: "Available round Cum Pick" })
    ).toBeNull();
    expect(
      within(availableSection).queryByRole("group", {
        name: "Available round Interjection Pick",
      })
    ).toBeNull();

    const filterButton = within(availableSection).getByRole("button", { name: /Filters/i });
    expect(filterButton.getAttribute("aria-expanded")).toBe("false");
    expect(within(availableSection).getByLabelText("Active round filters")).toBeDefined();

    fireEvent.click(
      within(availableSection).getByRole("button", { name: "Remove filter Cum hidden" })
    );
    const cumRow = within(availableSection).getByRole("group", {
      name: "Available round Cum Pick",
    });
    expect(within(cumRow).getByText("Cum")).toBeDefined();
    fireEvent.click(within(cumRow).getByRole("button", { name: "Add to queue" }));

    fireEvent.click(filterButton);
    expect(filterButton.getAttribute("aria-expanded")).toBe("true");
    expect(within(availableSection).getByLabelText("Round filters")).toBeDefined();
    fireEvent.click(within(availableSection).getByRole("button", { name: "Clear all" }));
    expect(
      within(availableSection).getByRole("group", {
        name: "Available round Interjection Pick",
      })
    ).toBeDefined();

    fireEvent.click(within(availableSection).getByRole("button", { name: "Reset defaults" }));
    expect(
      within(availableSection).queryByRole("group", {
        name: "Available round Interjection Pick",
      })
    ).toBeNull();

    fireEvent.click(
      within(availableSection).getByRole("button", { name: "Remove filter Interjection hidden" })
    );
    clickSidebarSection("Session");
    expect(await screen.findByText("Round Count")).toBeDefined();
    clickSidebarSection("Rounds");
    await waitForRoundsReady();
    expect(
      within(getSectionByHeading("Available Rounds")).getByRole("group", {
        name: "Available round Interjection Pick",
      })
    ).toBeDefined();
  });

  it("returns removed rounds to the available list", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const selected = makeRound("round-1", "Round 1");
    const extra = makeRound("round-2", "Round 2");
    playlist.config.boardConfig.normalRoundOrder = [buildRoundRef(selected)];

    mocks.loaderData = {
      installedRounds: [selected, extra],
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    const selectedSection = getSectionByHeading("Selected Rounds");
    const availableSection = getSectionByHeading("Available Rounds");
    const roundCard = within(selectedSection).getByRole("group", {
      name: "Selected round Round 1",
    });

    fireEvent.click(within(roundCard).getByRole("button", { name: "Remove from queue" }));

    expect(within(selectedSection).queryByText("Round 1")).toBeNull();
    expect(within(availableSection).getByText("Round 1")).toBeDefined();
  });

  it("keeps the hydrated rounds visible when re-entering the rounds section", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = [makeRound("round-1", "Round 1"), makeRound("round-2", "Round 2")];

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    clickSidebarSection("Session");
    expect(await screen.findByText("Round Count")).toBeDefined();

    clickSidebarSection("Rounds");

    expect(screen.getByText("Selected Rounds")).toBeDefined();
    expect(document.querySelectorAll(".animate-pulse")).toHaveLength(0);
  });

  it("does not refetch the installed round catalog when re-entering rounds", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = [makeRound("round-1", "Round 1"), makeRound("round-2", "Round 2")];

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");
    expect(mocks.installedRoundsCache.getInstalledRoundCatalogCached).toHaveBeenCalledTimes(1);

    clickSidebarSection("Session");
    expect(await screen.findByText("Round Count")).toBeDefined();

    clickSidebarSection("Rounds");
    await waitForRoundsReady();
    expect(mocks.installedRoundsCache.getInstalledRoundCatalogCached).toHaveBeenCalledTimes(1);
  });

  it("renders large available round catalogs after virtualization is ready", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = Array.from({ length: 75 }, (_, index) =>
      makeRound(`round-${index + 1}`, `Round ${index + 1}`)
    );

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    clickSidebarSection("Rounds");

    await waitForRoundsReady();
    await waitFor(() => {
      expect(screen.queryByLabelText("Preparing available rounds")).toBeNull();
      expect(screen.getByRole("group", { name: "Available round Round 1" })).toBeDefined();
    });
  });

  it("renders small available round catalogs without the virtualization placeholder", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = Array.from({ length: 6 }, (_, index) =>
      makeRound(`round-${index + 1}`, `Round ${index + 1}`)
    );

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    expect(screen.queryByLabelText("Preparing available rounds")).toBeNull();
    expect(screen.getByRole("group", { name: "Available round Round 1" })).toBeDefined();
  });

  it("renders exactly fifty available rounds without the virtualization placeholder", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = Array.from({ length: 50 }, (_, index) =>
      makeRound(`round-${index + 1}`, `Round ${index + 1}`)
    );

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    await openLinearPlaylistAndSection("Linear Playlist", "Rounds");

    expect(screen.queryByLabelText("Preparing available rounds")).toBeNull();
    expect(screen.getByRole("group", { name: "Available round Round 1" })).toBeDefined();
    expect(screen.getByRole("group", { name: "Available round Round 50" })).toBeDefined();
  });

  it("renders fifty-one available rounds through virtualization", async () => {
    const playlist = makeLinearPlaylist("linear-playlist", "Linear Playlist");
    const rounds = Array.from({ length: 51 }, (_, index) =>
      makeRound(`round-${index + 1}`, `Round ${index + 1}`)
    );

    mocks.loaderData = {
      installedRounds: rounds,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };
    mocks.playlists.list.mockResolvedValue([playlist]);
    mocks.playlists.getActive.mockResolvedValue(playlist);

    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /linear playlist/i }));
    clickSidebarSection("Rounds");

    await waitForRoundsReady();
    await waitFor(() => {
      expect(screen.queryByLabelText("Preparing available rounds")).toBeNull();
      expect(screen.getByRole("group", { name: "Available round Round 1" })).toBeDefined();
    });
  });
});
