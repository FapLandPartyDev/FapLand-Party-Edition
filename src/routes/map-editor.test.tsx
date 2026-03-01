import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSinglePlayerAntiPerkPool, getSinglePlayerPerkPool } from "../game/data/perks";
import type { PlaylistConfig } from "../game/playlistSchema";

function makePlaylist(id: string, name: string) {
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
        nodes: [
          {
            id: "start",
            name: "Start",
            kind: "start" as const,
            styleHint: { x: 120, y: 210, width: 190, height: 84 },
          },
          {
            id: "path-1",
            name: "Path",
            kind: "path" as const,
            styleHint: { x: 430, y: 210, width: 190, height: 84 },
          },
          {
            id: "round-1",
            name: "Round 1",
            kind: "round" as const,
            roundRef: { name: "Round 1" },
            styleHint: { x: 740, y: 210, width: 190, height: 84 },
          },
          {
            id: "end",
            name: "End",
            kind: "end" as const,
            styleHint: { x: 1050, y: 210, width: 190, height: 84 },
          },
        ],
        edges: [
          {
            id: "edge-start-path-1",
            fromNodeId: "start",
            toNodeId: "path-1",
            gateCost: 0,
            weight: 1,
          },
          {
            id: "edge-path-1-round-1",
            fromNodeId: "path-1",
            toNodeId: "round-1",
            gateCost: 0,
            weight: 1,
          },
          {
            id: "edge-round-1-end",
            fromNodeId: "round-1",
            toNodeId: "end",
            gateCost: 0,
            weight: 1,
          },
        ],
        randomRoundPools: [],
        cumRoundRefs: [],
        pathChoiceTimeoutMs: 6000,
      },
      perkSelection: { optionsPerPick: 3, triggerChancePerCompletedRound: 0.35 },
      perkPool: { enabledPerkIds: [], enabledAntiPerkIds: [] },
      disableDiceAnimation: false,
      disableInterjectionsDuringCumRounds: true,
      allowPausingDuringFinalCumRound: false,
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

function makeEndlessPlaylist(id: string, name: string) {
  const base = makePlaylist(id, name);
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

const mocks = vi.hoisted(() => ({
  loaderData: {
    installedRounds: [] as unknown[],
    availablePlaylists: [] as unknown[],
    activePlaylist: null as unknown,
  },
  navigate: vi.fn(),
  db: {
    install: {
      getScanStatus: vi.fn(),
    },
  },
  playlists: {
    list: vi.fn(),
    getById: vi.fn(),
    getEditorDraft: vi.fn(),
    saveEditorDraft: vi.fn(),
    deleteEditorDraft: vi.fn(),
    getActive: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    analyzeImportFile: vi.fn(),
    analyzeExportPackage: vi.fn(),
    importFromFile: vi.fn(),
    exportToFile: vi.fn(),
    exportPackage: vi.fn(),
    getExportPackageStatus: vi.fn(),
    abortExportPackage: vi.fn(),
    setActive: vi.fn(),
  },
  audio: {
    playHoverSound: vi.fn(),
    playSelectSound: vi.fn(),
    playMapConnectNodesSound: vi.fn(),
    playMapDeleteNodeSound: vi.fn(),
    playMapDisconnectNodesSound: vi.fn(),
    playMapInvalidActionSound: vi.fn(),
    playMapPlaceNodeSound: vi.fn(),
    playMapUndoRedoSound: vi.fn(),
  },
  canvasProps: null as null | Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: Record<string, unknown>) => ({
    ...config,
    useLoaderData: () => mocks.loaderData,
  }),
  useNavigate: () => mocks.navigate,
}));

vi.mock("../services/db", () => ({
  db: mocks.db,
}));

vi.mock("../services/playlists", () => ({
  playlists: mocks.playlists,
}));

vi.mock("../services/trpc", () => ({
  trpc: {
    store: {
      get: {
        query: vi.fn().mockResolvedValue(false),
      },
      getMany: {
        query: vi.fn().mockResolvedValue({}),
      },
    },
    db: new Proxy({}, { get: () => ({ query: vi.fn(), mutate: vi.fn() }) }),
    playlist: new Proxy({}, { get: () => ({ query: vi.fn(), mutate: vi.fn() }) }),
  },
}));

vi.mock("../components/MenuButton", () => ({
  MenuButton: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

vi.mock("../components/AnimatedBackground", () => ({
  AnimatedBackground: () => <div data-testid="animated-background" />,
}));

vi.mock("../features/map-editor/EditorCanvas", () => ({
  EditorCanvas: (props: Record<string, unknown>) => {
    mocks.canvasProps = props;
    return (
      <div data-testid="mock-editor-canvas">
        <button
          type="button"
          onClick={() => {
            const onPlaceNodeAtWorld = props.onPlaceNodeAtWorld as
              ((kind: string, x: number, y: number) => void) | undefined;
            const activePlacementKind = props.activePlacementKind as string | undefined;
            onPlaceNodeAtWorld?.(activePlacementKind ?? "path", 320, 220);
          }}
        >
          Place Via Canvas
        </button>
      </div>
    );
  },
}));

vi.mock("../features/map-editor/tileCatalog", () => ({
  loadTileCatalog: vi.fn(async () => ({
    version: 1,
    categories: [{ id: "core", label: "Core" }],
    tiles: [
      {
        id: "path-node",
        kind: "path",
        visualId: "path",
        label: "Path",
        description: "Simple path node",
        category: "core",
        defaultName: "Path",
        width: 190,
        height: 84,
      },
      {
        id: "round-node",
        kind: "round",
        visualId: "round",
        label: "Round",
        description: "Round node",
        category: "core",
        defaultName: "Round",
        width: 190,
        height: 84,
      },
      {
        id: "end-node",
        kind: "end",
        visualId: "end",
        label: "End",
        description: "Terminal end node",
        category: "core",
        defaultName: "End",
        width: 190,
        height: 84,
      },
    ],
  })),
}));

vi.mock("../utils/audio", () => mocks.audio);

import { Route } from "./map-editor";

const Component = (Route as unknown as { component: () => ReactElement }).component;

function getCanvasNodePositions() {
  const props = mocks.canvasProps as {
    config: { nodes: Array<{ id: string; styleHint?: { x?: number; y?: number } }> };
  } | null;
  return (props?.config.nodes ?? []).map((node) => ({
    id: node.id,
    x: node.styleHint?.x ?? null,
    y: node.styleHint?.y ?? null,
  }));
}

async function enterEditor() {
  fireEvent.click(await screen.findByRole("button", { name: "Edit map" }));
  fireEvent.click(await screen.findByRole("button", { name: "Design" }));
  await screen.findByPlaceholderText("Search tiles");
}

beforeEach(() => {
  window.sessionStorage.clear();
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
      addMusicFromUrl: vi.fn(async () => ({
        filePath: "/music/from-url.mp3",
        title: "URL Track",
      })),
      addMusicPlaylistFromUrl: vi.fn(async () => ({
        playlistTitle: "URL Playlist",
        totalTracks: 2,
        tracks: [
          { filePath: "/music/playlist-a.mp3", title: "Playlist A" },
          { filePath: "/music/playlist-b.mp3", title: "Playlist B" },
        ],
        errors: [],
      })),
      addMoaningFromUrl: vi.fn(),
      addMoaningPlaylistFromUrl: vi.fn(),
      selectConverterFunscriptFile: vi.fn(),
      selectFpackExtractionDirectory: vi.fn(),
      selectMigrationTargetDirectory: vi.fn(),
      selectPortableInstallation: vi.fn(),
    },
    window: {
      isFullscreen: vi.fn(),
      setFullscreen: vi.fn(),
      toggleFullscreen: vi.fn(),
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
  const playlist = makePlaylist("playlist-1", "Test Playlist");
  mocks.loaderData = {
    installedRounds: [],
    availablePlaylists: [playlist],
    activePlaylist: playlist,
  };

  mocks.db.install.getScanStatus.mockResolvedValue({
    state: "idle",
    stats: {
      discovered: 0,
      installed: 0,
      updated: 0,
      failed: 0,
      disabled: 0,
      roundsCreated: 0,
      roundsUpdated: 0,
      roundsLinked: 0,
      resourcesCreated: 0,
      resourcesUpdated: 0,
      heroesCreated: 0,
      heroesUpdated: 0,
    },
    startedAt: null,
    finishedAt: null,
    message: null,
    error: null,
  });

  mocks.playlists.create.mockImplementation(async ({ name }: { name: string }) => {
    const created = makePlaylist("playlist-new", name);
    mocks.loaderData.availablePlaylists = [
      created,
      ...(mocks.loaderData.availablePlaylists as typeof mocks.loaderData.availablePlaylists),
    ];
    return created;
  });
  mocks.playlists.duplicate.mockImplementation(async (playlistId: string) => {
    const duplicated = makePlaylist(`${playlistId}-copy`, "Test Playlist Copy");
    mocks.loaderData.availablePlaylists = [
      duplicated,
      ...(mocks.loaderData.availablePlaylists as typeof mocks.loaderData.availablePlaylists),
    ];
    return duplicated;
  });
  mocks.playlists.remove.mockImplementation(async (playlistId: string) => {
    mocks.loaderData.availablePlaylists = (
      mocks.loaderData.availablePlaylists as Array<{ id: string }>
    ).filter((playlist) => playlist.id !== playlistId);
    if ((mocks.loaderData.activePlaylist as { id: string } | null)?.id === playlistId) {
      mocks.loaderData.activePlaylist = null;
    }
  });
  mocks.playlists.list.mockImplementation(async () => mocks.loaderData.availablePlaylists);
  mocks.playlists.getById.mockImplementation(async (playlistId: string) => {
    const playlist = (mocks.loaderData.availablePlaylists as Array<{ id: string }>).find(
      (entry) => entry.id === playlistId
    );
    if (!playlist) throw new Error("Playlist not found.");
    return playlist;
  });
  mocks.playlists.getEditorDraft.mockResolvedValue(null);
  mocks.playlists.saveEditorDraft.mockImplementation(async (playlistId, snapshot) => ({
    playlistId,
    snapshot,
    updatedAt: new Date(),
  }));
  mocks.playlists.deleteEditorDraft.mockResolvedValue(undefined);
  mocks.playlists.getActive.mockImplementation(async () => mocks.loaderData.activePlaylist);
  mocks.playlists.analyzeImportFile.mockImplementation(async () => ({
    metadata: {
      name: "Imported Playlist",
      description: null,
      exportedAt: null,
    },
    config: makePlaylist("playlist-imported", "Imported Playlist").config,
    resolution: {
      exactMapping: {},
      suggestedMapping: {},
      issues: [],
      counts: {
        exact: 0,
        suggested: 0,
        missing: 0,
      },
    },
  }));
  mocks.playlists.importFromFile.mockImplementation(async () => ({
    playlist: makePlaylist("playlist-imported", "Imported Playlist"),
    report: {
      exactMapping: {},
      suggestedMapping: {},
      issues: [],
      counts: {
        exact: 0,
        suggested: 0,
        missing: 0,
      },
      appliedMapping: {},
    },
  }));
  mocks.playlists.analyzeExportPackage.mockResolvedValue({
    videoTotals: {
      uniqueVideos: 1,
      localVideos: 1,
      remoteVideos: 0,
      alreadyAv1Videos: 0,
      estimatedReencodeVideos: 1,
    },
    compression: {
      supported: true,
      defaultMode: "av1",
      encoderName: "av1_nvenc",
      encoderKind: "hardware",
      warning: null,
      strength: 80,
      estimate: {
        sourceVideoBytes: 200 * 1024 * 1024,
        expectedVideoBytes: 90 * 1024 * 1024,
        savingsBytes: 110 * 1024 * 1024,
        estimatedCompressionSeconds: 600,
        approximate: false,
      },
    },
    settings: {
      outputContainer: "mp4",
      audioCodec: "aac",
      audioBitrateKbps: 128,
      lowPriority: true,
      parallelJobs: 2,
    },
    estimate: {
      sourceVideoBytes: 200 * 1024 * 1024,
      expectedVideoBytes: 90 * 1024 * 1024,
      savingsBytes: 110 * 1024 * 1024,
      estimatedCompressionSeconds: 600,
      approximate: false,
    },
  });
  mocks.playlists.update.mockImplementation(
    async ({
      playlistId,
      name,
      config,
    }: {
      playlistId: string;
      name?: string;
      config: unknown;
    }) => ({
      ...makePlaylist(playlistId, name ?? "Test Playlist"),
      config,
    })
  );
  mocks.playlists.exportToFile.mockResolvedValue(undefined);
  mocks.playlists.exportPackage.mockResolvedValue({
    exportDir: "/tmp/test-playlist",
    playlistFilePath: "/tmp/test-playlist/Test Playlist.fplay",
    sidecarFiles: 1,
    videoFiles: 1,
    funscriptFiles: 0,
    referencedRounds: 1,
    compression: {
      enabled: true,
      encoderName: "av1_nvenc",
      encoderKind: "hardware",
      strength: 80,
      reencodedVideos: 1,
      alreadyAv1Copied: 0,
      actualVideoBytes: 90 * 1024 * 1024,
    },
  });
  mocks.playlists.getExportPackageStatus.mockResolvedValue({
    state: "idle",
    phase: "idle",
    startedAt: null,
    finishedAt: null,
    lastMessage: null,
    progress: {
      completed: 0,
      total: 0,
    },
    stats: {
      playlistFiles: 0,
      sidecarFiles: 0,
      videoFiles: 0,
      funscriptFiles: 0,
    },
    compression: null,
  });
  mocks.playlists.abortExportPackage.mockResolvedValue({
    state: "aborted",
    phase: "aborted",
    startedAt: "2026-03-18T00:00:00.000Z",
    finishedAt: "2026-03-18T00:00:01.000Z",
    lastMessage: "Export aborted by user.",
    progress: {
      completed: 1,
      total: 4,
    },
    stats: {
      playlistFiles: 0,
      sidecarFiles: 0,
      videoFiles: 1,
      funscriptFiles: 0,
    },
    compression: null,
  });
  mocks.playlists.setActive.mockResolvedValue(undefined);
  vi.mocked(window.electronAPI.dialog.selectPlaylistImportFile).mockResolvedValue(null);
  vi.mocked(window.electronAPI.dialog.selectPlaylistExportPath).mockResolvedValue(null);
  vi.mocked(window.electronAPI.dialog.selectPlaylistExportDirectory).mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("MapEditorRoute", () => {
  it("does not list the hidden Endless Run playlist in the picker", async () => {
    const playlist = makePlaylist("playlist-1", "Test Playlist");
    const endlessRun = makeEndlessPlaylist("endless-run", "Endless Run");
    mocks.loaderData = {
      installedRounds: [],
      availablePlaylists: [endlessRun, playlist],
      activePlaylist: endlessRun,
    };

    render(<Component />);

    expect(screen.getByText("Select Playlist")).toBeDefined();
    expect(screen.getByText("Test Playlist")).toBeDefined();
    expect(screen.queryByText("Endless Run")).toBeNull();
  });

  it("requires selecting a playlist before opening the editor", async () => {
    render(<Component />);
    expect(screen.getByText("Select Playlist")).toBeDefined();
    expect(screen.queryByTestId("tool-value")).toBeNull();
  });

  it("creates advanced playlists with all perks and anti-perks enabled", async () => {
    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: /New Playlist/ }));
    fireEvent.change(await screen.findByLabelText("Playlist name"), {
      target: { value: "Fresh Advanced Playlist" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Playlist" }));

    await waitFor(() => {
      expect(mocks.playlists.create).toHaveBeenCalledTimes(1);
    });

    const createCall = mocks.playlists.create.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"];
    };

    expect(createCall.config.boardConfig.mode).toBe("graph");
    expect(createCall.config.perkPool.enabledPerkIds).toEqual(
      getSinglePlayerPerkPool().map((perk) => perk.id)
    );
    expect(createCall.config.perkPool.enabledAntiPerkIds).toEqual(
      getSinglePlayerAntiPerkPool().map((perk) => perk.id)
    );
  });

  it("copies an advanced playlist from the picker and opens the duplicate", async () => {
    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy" }));

    await waitFor(() => {
      expect(mocks.playlists.duplicate).toHaveBeenCalledWith("playlist-1");
    });
    expect(await screen.findByDisplayValue("Test Playlist Copy")).toBeDefined();
  });

  it("deletes an advanced playlist from the picker after confirmation", async () => {
    render(<Component />);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByText("Delete Playlist?")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(mocks.playlists.remove).toHaveBeenCalledWith("playlist-1");
    });
    expect(screen.queryByText("Test Playlist")).toBeNull();
    expect(screen.getByText('Deleted "Test Playlist".')).toBeDefined();
  });

  it("auto-opens tested playlist when returning from game", async () => {
    window.sessionStorage.setItem("mapEditor.testPlaylistId", "playlist-1");
    render(<Component />);
    fireEvent.click(await screen.findByRole("button", { name: "Design" }));
    await screen.findByTestId("tool-value");
    expect(mocks.playlists.getById).toHaveBeenCalledWith("playlist-1");
    expect(screen.queryByText("Select Playlist")).toBeNull();
    expect(window.sessionStorage.getItem("mapEditor.testPlaylistId")).toBeNull();
  });

  it("opens the fresh tested playlist instead of stale loader data when returning from game", async () => {
    const stalePlaylist = makePlaylist("playlist-1", "Test Playlist");
    const freshPlaylist = makePlaylist("playlist-1", "Test Playlist");
    freshPlaylist.config.boardConfig.nodes = [
      ...freshPlaylist.config.boardConfig.nodes,
      {
        id: "fresh-path",
        name: "Fresh Path",
        kind: "path",
        styleHint: { x: 1320, y: 210, width: 190, height: 84 },
      },
    ];
    freshPlaylist.config.boardConfig.edges = [
      ...freshPlaylist.config.boardConfig.edges,
      {
        id: "edge-end-fresh-path",
        fromNodeId: "end",
        toNodeId: "fresh-path",
        gateCost: 0,
        weight: 1,
      },
    ];
    mocks.loaderData.availablePlaylists = [stalePlaylist];
    mocks.loaderData.activePlaylist = stalePlaylist;
    mocks.playlists.getById.mockResolvedValue(freshPlaylist);
    window.sessionStorage.setItem("mapEditor.testPlaylistId", "playlist-1");

    render(<Component />);

    fireEvent.click(await screen.findByRole("button", { name: "Design" }));
    await screen.findByTestId("tool-value");
    expect(mocks.playlists.getById).toHaveBeenCalledWith("playlist-1");
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });
  });

  it("places pictured rounds repeatedly on the chosen gated branch and undoes just one", async () => {
    mocks.loaderData.installedRounds = ["Iris", "Rowan"].map((author, i) => ({
      name: "Dawn",
      id: "r" + i,
      author,
      type: "Normal",
      difficulty: i + 1,
      resources: [],
      previewImage: "data:image/gif;base64," + i,
    }));
    render(<Component />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit map" }));
    fireEvent.click(screen.getAllByRole("button", { name: /Add step between/ })[1]);
    fireEvent.click(screen.getByText("Other steps"));
    fireEvent.click(screen.getByText("Add choice"));
    fireEvent.change(screen.getAllByLabelText("Gate cost")[1], { target: { value: "50" } });
    const destination = screen.getByLabelText("Choose a destination") as HTMLSelectElement;
    fireEvent.change(destination, { target: { value: destination.options[2].value } });
    const input = screen.getByRole("combobox", { name: "Search rounds" });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "missing" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    fireEvent.change(input, { target: { value: "dawn" } });
    const option = screen.getAllByRole("option")[1];
    expect(option.querySelector("img")?.getAttribute("src")).toBe("data:image/gif;base64,1");
    fireEvent.click(option);
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    const config = () =>
      (
        mocks.canvasProps as {
          config: {
            nodes: { id: string; name: string; roundRef?: { idHint: string } }[];
            edges: { fromNodeId: string; toNodeId: string; gateCost: number }[];
          };
        }
      ).config;
    const placed = () => config().nodes.filter((n) => n.roundRef?.idHint === "r1");
    expect(placed()).toHaveLength(2);
    expect(config().edges.find((e) => e.gateCost === 50)?.toNodeId).toBe(placed()[0].id);
    expect(config().edges.find((e) => e.fromNodeId === placed()[0].id)?.toNodeId).toBe(
      placed()[1].id
    );
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("combobox", { name: "Search rounds" })).toBeNull();
    fireEvent.click(screen.getByText("Undo"));
    expect(placed()).toHaveLength(1);
  });
  it("builds a choice in one undo step, edits the gate and tests the same graph", async () => {
    render(<Component />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit map" }));
    expect(await screen.findByText("Route outline")).toBeDefined();
    fireEvent.click(screen.getAllByRole("button", { name: /Add step between/ })[1]);
    fireEvent.click(screen.getByText("Add choice"));
    expect(screen.getAllByLabelText("Gate cost")).toHaveLength(2);
    fireEvent.click(screen.getByText("Undo"));
    expect(screen.queryByLabelText("Gate cost")).toBeNull();
    fireEvent.click(screen.getByText("Redo"));
    fireEvent.change(screen.getAllByLabelText("Gate cost")[1], { target: { value: "50" } });
    fireEvent.click(screen.getByText("Route A"));
    fireEvent.change(screen.getByLabelText("Step type"), { target: { value: "round" } });
    const canvas = mocks.canvasProps as {
      config: { nodes: unknown[]; edges: { gateCost: number }[] };
    };
    expect(canvas.config.nodes).toHaveLength(8);
    expect(canvas.config.edges.some((e) => e.gateCost === 50)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(screen.getByRole("button", { name: /Test from/ })).toBeDefined();
    fireEvent.change(screen.getByLabelText("Starting step"), { target: { value: "" } });
    expect(screen.getByText("Test Map")).toBeDefined();
    fireEvent.click(screen.getByText("Design"));
    expect(screen.getByTestId("node-count").textContent).toBe("8");
  });

  it("retains a collapsed fork, lets users correct tile types, and confirms deleting a choice", async () => {
    render(<Component />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit map" }));
    fireEvent.click(screen.getAllByRole("button", { name: /Add step between/ })[1]);
    fireEvent.click(screen.getByText("Add choice"));
    fireEvent.click(screen.getByRole("button", { name: "Routes at Choice" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.queryByText("Route A")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Routes at Choice" }));
    fireEvent.click(screen.getByText("Route A"));
    fireEvent.change(screen.getByLabelText("Step type"), { target: { value: "round" } });
    fireEvent.change(screen.getByLabelText("Step type"), { target: { value: "path" } });
    fireEvent.click(screen.getByText("Choice"));
    fireEvent.click(screen.getByText("Remove choice"));
    fireEvent.click(screen.getByText("Remove all"));
    expect(screen.queryByText("Choice")).toBeNull();
    fireEvent.click(screen.getByText("Undo"));
    expect(screen.getByText("Choice")).toBeDefined();
  });

  it("arms place mode and keeps sticky placement active", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getAllByRole("button", { name: /Path/i })[0]!);
    expect(screen.getByTestId("tool-value").textContent).toBe("Place");

    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });

    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("6");
    });
  });

  it("ignores tool shortcuts while typing in search input", async () => {
    render(<Component />);
    await enterEditor();

    const searchInput = await screen.findByPlaceholderText("Search tiles");
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "c", code: "KeyC" });
    expect(screen.getByTestId("tool-value").textContent).toBe("Select");

    fireEvent.keyDown(window, { key: "c", code: "KeyC" });
    expect(screen.getByTestId("tool-value").textContent).toBe("Connect");
  });

  it("deletes selection and restores with undo shortcut", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getAllByRole("button", { name: /Path/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });

    fireEvent.keyDown(window, { key: "x", code: "KeyX" });
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("4");
    });

    expect(mocks.audio.playMapDeleteNodeSound).not.toHaveBeenCalled();
    expect(mocks.audio.playMapInvalidActionSound).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });
  });

  it("uses Backspace to delete the selection without navigating away", async () => {
    render(<Component />);
    await enterEditor();
    fireEvent.click(screen.getAllByRole("button", { name: /Path/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => expect(screen.getByTestId("node-count").textContent).toBe("5"));

    fireEvent.keyDown(window, { key: "Backspace", code: "Backspace" });

    await waitFor(() => expect(screen.getByTestId("node-count").textContent).toBe("4"));
    expect(mocks.navigate).not.toHaveBeenCalledWith({ to: "/" });
  });

  it("deletes a selected edge from the edge inspector", async () => {
    render(<Component />);
    await enterEditor();

    await act(async () => {
      (
        mocks.canvasProps as { onSelectionChange?: (selection: unknown) => void } | null
      )?.onSelectionChange?.({
        selectedNodeIds: [],
        primaryNodeId: null,
        selectedEdgeId: "edge-start-path-1",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Edge" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Edge" }));

    await waitFor(() => {
      const props = mocks.canvasProps as { config: { edges: Array<{ id: string }> } } | null;
      expect(props?.config.edges.map((edge) => edge.id)).not.toContain("edge-start-path-1");
    });

    expect(mocks.audio.playMapDisconnectNodesSound).not.toHaveBeenCalled();
  });

  it("shows layout controls and applies the selected layout strategy", async () => {
    render(<Component />);
    await enterEditor();

    const before = getCanvasNodePositions();
    fireEvent.click(screen.getByRole("button", { name: "Apply Layout" }));

    await waitFor(() => {
      const after = getCanvasNodePositions();
      expect(after).not.toEqual(before);
    });
  });

  it("applies layout shortcut when not typing and ignores it while typing", async () => {
    render(<Component />);
    await enterEditor();

    const searchInput = screen.getByPlaceholderText("Search tiles");
    const before = getCanvasNodePositions();

    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "l", code: "KeyL" });
    expect(getCanvasNodePositions()).toEqual(before);

    fireEvent.keyDown(window, { key: "l", code: "KeyL" });
    await waitFor(() => {
      expect(getCanvasNodePositions()).not.toEqual(before);
    });
  });

  it("undoes and redoes a layout apply as one history step", async () => {
    render(<Component />);
    await enterEditor();

    const original = getCanvasNodePositions();
    fireEvent.click(screen.getByRole("button", { name: "Apply Layout" }));

    let laidOut = getCanvasNodePositions();
    await waitFor(() => {
      laidOut = getCanvasNodePositions();
      expect(laidOut).not.toEqual(original);
    });

    fireEvent.keyDown(window, { key: "z", code: "KeyZ", ctrlKey: true });
    await waitFor(() => {
      expect(getCanvasNodePositions()).toEqual(original);
    });

    fireEvent.keyDown(window, { key: "y", code: "KeyY", ctrlKey: true });
    await waitFor(() => {
      expect(getCanvasNodePositions()).toEqual(laidOut);
    });
  });

  it("asks for confirmation before rerolling all fixed round nodes", async () => {
    mocks.loaderData = {
      ...mocks.loaderData,
      installedRounds: [
        {
          id: "round-beta",
          name: "Beta Round",
          author: "Beta Author",
          type: "Normal",
          difficulty: 3,
          startTime: 0,
          endTime: 6000,
          previewImage: null,
          resources: [],
        },
        {
          id: "round-alpha",
          name: "Alpha Round",
          author: "Alpha Author",
          type: "Normal",
          difficulty: 1,
          startTime: 0,
          endTime: 4000,
          previewImage: null,
          resources: [],
        },
      ],
    };

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Order" }));
    expect(screen.getByText("Reroll rounds in order?")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    let props = mocks.canvasProps as {
      config: { nodes: Array<{ id: string; roundRef?: { idHint?: string; name: string } }> };
    } | null;
    expect(props?.config.nodes.find((node) => node.id === "round-1")?.roundRef).toEqual({
      name: "Round 1",
    });

    fireEvent.click(screen.getByRole("button", { name: "Order" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply Order" }));

    await waitFor(() => {
      props = mocks.canvasProps as {
        config: { nodes: Array<{ id: string; roundRef?: { idHint?: string; name: string } }> };
      } | null;
      expect(props?.config.nodes.find((node) => node.id === "round-1")?.roundRef).toEqual(
        expect.objectContaining({
          idHint: "round-alpha",
          name: "Alpha Round",
        })
      );
    });
  });

  it("shows the convert-to-linear action inside the graph editor toolbar", async () => {
    render(<Component />);
    await enterEditor();

    expect(screen.getByRole("button", { name: "Convert to Linear" })).toBeDefined();
  });

  it("does not autosave while only the canvas viewport is moving", async () => {
    render(<Component />);
    await enterEditor();
    mocks.playlists.saveEditorDraft.mockClear();
    vi.useFakeTimers();

    const canvas = mocks.canvasProps as {
      onViewportChange: (viewport: { x: number; y: number; zoom: number }) => void;
      onPlaceNodeAtWorld: (kind: "path", x: number, y: number) => void;
    };
    act(() => {
      canvas.onViewportChange({ x: 100, y: 120, zoom: 1 });
      canvas.onViewportChange({ x: 140, y: 160, zoom: 1 });
      vi.advanceTimersByTime(5_000);
    });
    expect(mocks.playlists.saveEditorDraft).not.toHaveBeenCalled();

    act(() => canvas.onPlaceNodeAtWorld("path", 500, 500));
    await act(async () => {
      vi.advanceTimersByTime(1_500);
      await Promise.resolve();
    });
    expect(mocks.playlists.saveEditorDraft).toHaveBeenCalledTimes(1);
  });

  it("opens a lossy conversion warning before converting to linear", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Convert to Linear" }));

    expect(screen.getByText("Convert to Linear Playlist?")).toBeDefined();
    expect(
      screen.getByText(
        "This conversion follows the first path from Start. Branches, graph-only nodes, text, gates, labels, and map styling may be lost if the map is complicated."
      )
    ).toBeDefined();
  });

  it("converts the graph playlist to linear, activates it, and opens the playlist workshop", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Convert to Linear" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Convert to Linear" }).at(-1)!);

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      playlistId: string;
      name: string;
      config: PlaylistConfig;
    };
    expect(updateCall.playlistId).toBe("playlist-1");
    expect(updateCall.name).toBe("Test Playlist");
    expect(updateCall.config.boardConfig.mode).toBe("linear");
    if (updateCall.config.boardConfig.mode !== "linear") {
      throw new Error("Expected linear board config");
    }
    expect(updateCall.config.boardConfig.totalIndices).toBe(2);
    expect(updateCall.config.boardConfig.normalRoundRefsByIndex["2"]).toEqual({
      name: "Round 1",
    });
    expect(updateCall.config.perkSelection.triggerChancePerCompletedRound).toBe(0.35);
    expect(updateCall.config.economy.startingMoney).toBe(120);

    expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-1");
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/playlist-workshop" });
  });

  it("does not convert when the linear conversion dialog is cancelled", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Convert to Linear" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mocks.playlists.update).not.toHaveBeenCalled();
    expect(mocks.playlists.setActive).not.toHaveBeenCalled();
  });

  it("tests the current draft through a transient config without replacing the playlist", async () => {
    mocks.loaderData = {
      ...mocks.loaderData,
      installedRounds: [{ id: "round-1-installed", name: "Round 1", author: null, type: "Normal" }],
    };
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    fireEvent.click(screen.getByRole("button", { name: "Test Map" }));

    await waitFor(() => {
      expect(mocks.playlists.saveEditorDraft).toHaveBeenCalled();
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/game",
        search: {
          playlistId: "playlist-1",
          launchNonce: expect.any(Number),
        },
      });
    });
    expect(mocks.playlists.update).not.toHaveBeenCalled();
    expect(mocks.playlists.setActive).not.toHaveBeenCalled();
  });

  it("starts a map test from the node action menu", async () => {
    mocks.loaderData = {
      ...mocks.loaderData,
      installedRounds: [{ id: "round-1-installed", name: "Round 1", author: null, type: "Normal" }],
    };
    render(<Component />);
    await enterEditor();

    await act(async () => {
      (
        mocks.canvasProps as {
          onContextMenu?: (target: {
            kind: "node";
            nodeId: string;
            screenX: number;
            screenY: number;
          }) => void;
        } | null
      )?.onContextMenu?.({ kind: "node", nodeId: "path-1", screenX: 250, screenY: 180 });
    });

    fireEvent.click(screen.getByRole("menuitem", { name: "Test map from here" }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    const stored = JSON.parse(
      window.sessionStorage.getItem("mapEditor.testOverride") ?? "null"
    ) as {
      startNodeId?: string;
    } | null;
    expect(stored?.startNodeId).toBe("path-1");
    expect(mocks.playlists.update).not.toHaveBeenCalled();
  });

  it("does not show a playlist import button in the graph editor", async () => {
    render(<Component />);

    expect(screen.queryByRole("button", { name: "Import .fplay" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("exports the current graph playlist after persisting dirty changes", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportPath).mockResolvedValue(
      "/tmp/test-playlist.fplay"
    );

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Apply Layout" }));
    await waitFor(() => {
      expect(screen.getByText(/Autosave pending|Draft saved|Saving…/i)).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export Fplay" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
      expect(mocks.playlists.exportToFile).toHaveBeenCalledWith(
        "playlist-1",
        "/tmp/test-playlist.fplay"
      );
    });
  });

  it("exports the current graph playlist package after persisting dirty changes", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportDirectory).mockResolvedValue("/tmp");

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Apply Layout" }));
    await waitFor(() => {
      expect(screen.getByText(/Autosave pending|Draft saved|Saving…/i)).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export Pack" }));
    expect(await screen.findByText("Playlist Pack Export")).toBeDefined();
    expect(mocks.playlists.analyzeExportPackage).toHaveBeenCalledWith({
      playlistId: "playlist-1",
      compressionMode: undefined,
      compressionStrength: 80,
      audioBitrateKbps: 192,
      includeMedia: true,
    });
    await waitFor(() => {
      const button = screen.getByRole("button", {
        name: "Choose Folder and Export",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Choose Folder and Export" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
      expect(mocks.playlists.exportPackage).toHaveBeenCalledWith({
        playlistId: "playlist-1",
        directoryPath: "/tmp",
        compressionMode: "av1",
        compressionStrength: 80,
        audioBitrateKbps: 192,
        includeMedia: true,
        includeAcquisitionSources: false,
        replaceOriginalLinksWithAcquisition: false,
        asFpack: false,
      });
    });
  });

  it("shows a blocking export overlay with progress and allows aborting the export", async () => {
    vi.mocked(window.electronAPI.dialog.selectPlaylistExportDirectory).mockResolvedValue("/tmp");
    mocks.playlists.exportPackage.mockImplementation(() => new Promise(() => {}));
    mocks.playlists.getExportPackageStatus.mockResolvedValue({
      state: "running",
      phase: "compressing",
      startedAt: "2026-03-18T00:00:00.000Z",
      finishedAt: null,
      lastMessage: "Downloading video pack-asset.mp4...",
      progress: {
        completed: 2,
        total: 5,
      },
      stats: {
        playlistFiles: 0,
        sidecarFiles: 0,
        videoFiles: 1,
        funscriptFiles: 0,
      },
      compression: {
        enabled: true,
        encoderName: "av1_nvenc",
        encoderKind: "hardware",
        strength: 80,
        reencodedCompleted: 1,
        reencodedTotal: 3,
        alreadyAv1Copied: 0,
        activeJobs: 2,
        expectedVideoBytes: 90 * 1024 * 1024,
        estimatedCompressionSeconds: 600,
        approximate: false,
        liveProgress: {
          completedDurationMs: 30_000,
          totalDurationMs: 120_000,
          percent: 0.25,
          etaSecondsRemaining: 450,
        },
      },
    });

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Export Pack" }));
    expect(await screen.findByText("Playlist Pack Export")).toBeDefined();
    await waitFor(() => {
      const button = screen.getByRole("button", {
        name: "Choose Folder and Export",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose Folder and Export" }));

    expect(await screen.findByText("Playlist Export Running")).toBeDefined();
    expect(screen.getByText("2 / 5 steps completed")).toBeDefined();
    expect(screen.getByText("Downloading video pack-asset.mp4...")).toBeDefined();
    expect(screen.getAllByText(/av1_nvenc/i).length).toBeGreaterThan(0);
    expect(screen.getByText("1 / 3")).toBeDefined();
    expect(screen.getByText("0:30 / 2:00 encoded")).toBeDefined();
    expect(screen.getByText("7 min remaining")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Abort Export" }));

    await waitFor(() => {
      expect(mocks.playlists.abortExportPackage).toHaveBeenCalledTimes(1);
    });
  });

  it("persists graph perk settings and enabled perks", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    fireEvent.change(screen.getByLabelText("Random perk selection chance"), {
      target: { value: "55" },
    });
    fireEvent.change(screen.getByLabelText("Intermediary initial"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Intermediary increase"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Intermediary max"), { target: { value: "88" } });
    fireEvent.change(screen.getByLabelText("Anti-perk initial"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Anti-perk increase"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Anti-perk max"), { target: { value: "77" } });
    fireEvent.change(screen.getByLabelText("Starting Money"), { target: { value: "275" } });
    fireEvent.change(screen.getByLabelText("Cum round bonus score"), { target: { value: "180" } });

    fireEvent.click(screen.getByRole("button", { name: /Loaded Dice/i }));
    fireEvent.click(screen.getByRole("button", { name: /Jammed Dice/i }));

    const disableDiceAnimationButton = screen.getByRole("button", {
      name: "Disable dice animation",
    });
    fireEvent.click(disableDiceAnimationButton);
    await waitFor(() => {
      expect(disableDiceAnimationButton.textContent).toContain("Enabled");
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"] & {
        music?: { tracks: Array<{ id: string; uri: string; name: string }> };
      };
    };
    expect(updateCall.config.perkSelection.triggerChancePerCompletedRound).toBe(0.55);
    expect(updateCall.config.probabilityScaling.initialIntermediaryProbability).toBe(0.04);
    expect(updateCall.config.probabilityScaling.intermediaryIncreasePerRound).toBe(0.07);
    expect(updateCall.config.probabilityScaling.maxIntermediaryProbability).toBe(0.88);
    expect(updateCall.config.probabilityScaling.initialAntiPerkProbability).toBe(0.03);
    expect(updateCall.config.probabilityScaling.antiPerkIncreasePerRound).toBe(0.09);
    expect(updateCall.config.probabilityScaling.maxAntiPerkProbability).toBe(0.77);
    expect(updateCall.config.economy.startingMoney).toBe(275);
    expect(updateCall.config.economy.scorePerCumRoundSuccess).toBe(180);
    expect(updateCall.config.disableDiceAnimation).toBe(true);
    expect(updateCall.config.perkPool.enabledPerkIds).toContain("loaded-dice");
    expect(updateCall.config.perkPool.enabledAntiPerkIds).toContain("jammed-dice");
  });

  it("preserves enabled probability reset toggles when saving an advanced playlist", async () => {
    const playlist = makePlaylist("playlist-reset", "Reset Playlist");
    playlist.config.probabilityScaling.resetIntermediaryProbabilityAfterTrigger = true;
    playlist.config.probabilityScaling.resetAntiPerkProbabilityAfterTrigger = true;
    mocks.loaderData = {
      ...mocks.loaderData,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };

    render(<Component />);
    await enterEditor();

    fireEvent.change(screen.getByLabelText("Map name"), {
      target: { value: "Reset Playlist Saved" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"];
    };
    expect(updateCall.config.probabilityScaling.resetIntermediaryProbabilityAfterTrigger).toBe(
      true
    );
    expect(updateCall.config.probabilityScaling.resetAntiPerkProbabilityAfterTrigger).toBe(true);
  });

  it("saves the cum-round interjection suppression option", async () => {
    const playlist = makePlaylist("playlist-interjections", "Interjection Settings");
    mocks.loaderData = {
      ...mocks.loaderData,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const toggle = screen.getByRole("button", {
      name: /do not play interjections in a cum round/i,
    });
    expect(toggle.textContent).toContain("Enabled");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: PlaylistConfig;
    };
    expect(updateCall.config.disableInterjectionsDuringCumRounds).toBe(false);
  });

  it("saves the final cum-round pausing option", async () => {
    const playlist = makePlaylist("playlist-final-pause", "Final Pause Settings");
    mocks.loaderData = {
      ...mocks.loaderData,
      availablePlaylists: [playlist],
      activePlaylist: playlist,
    };

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const toggle = screen.getByRole("button", {
      name: /allow pausing during the final cum round/i,
    });
    expect(toggle.textContent).toContain("Disabled");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: PlaylistConfig;
    };
    expect(updateCall.config.allowPausingDuringFinalCumRound).toBe(true);
  });

  it("adds a URL music track to advanced playlist music only", async () => {
    const addMusicFromUrl = vi.mocked(window.electronAPI.dialog.addMusicFromUrl);
    addMusicFromUrl.mockResolvedValueOnce({
      filePath: "/music/url-only.mp3",
      title: "URL Only",
    });

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Add from URL" }));
    fireEvent.change(screen.getByLabelText("Playlist music URL"), {
      target: { value: "https://example.com/song" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(addMusicFromUrl).toHaveBeenCalledWith("https://example.com/song");
      expect(screen.getByText("URL Only")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"] & {
        music?: { tracks: Array<{ id: string; uri: string; name: string }> };
      };
    };
    expect(updateCall.config.music?.tracks).toEqual([
      {
        id: expect.stringMatching(/^music-/),
        uri: "app://media/%2Fmusic%2Furl-only.mp3",
        name: "URL Only",
      },
    ]);
    expect(window.electronAPI.dialog.addMusicPlaylistFromUrl).not.toHaveBeenCalled();
  });

  it("adds playlist URL music tracks, reports partial failures, and skips duplicates", async () => {
    const addMusicPlaylistFromUrl = vi.mocked(window.electronAPI.dialog.addMusicPlaylistFromUrl);
    addMusicPlaylistFromUrl.mockResolvedValue({
      playlistTitle: "Remote Mix",
      totalTracks: 3,
      tracks: [
        { filePath: "/music/mix-a.mp3", title: "Mix A" },
        { filePath: "/music/mix-b.mp3", title: "Mix B" },
      ],
      errors: [{ url: "https://example.com/missing", error: "Unavailable" }],
    });

    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Add from URL" }));
    fireEvent.click(screen.getByRole("button", { name: "Playlist" }));
    fireEvent.change(screen.getByLabelText("Playlist music URL"), {
      target: { value: "https://example.com/playlist" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(screen.getByText("Added 2 tracks, 1 failed")).toBeDefined();
      expect(screen.getByText("Mix A")).toBeDefined();
      expect(screen.getByText("Mix B")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => {
      expect(addMusicPlaylistFromUrl).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Added 0 tracks, 1 failed")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"] & {
        music?: { tracks: Array<{ id: string; uri: string; name: string }> };
      };
    };
    expect(updateCall.config.music?.tracks).toEqual([
      {
        id: expect.stringMatching(/^music-/),
        uri: "app://media/%2Fmusic%2Fmix-a.mp3",
        name: "Mix A",
      },
      {
        id: expect.stringMatching(/^music-/),
        uri: "app://media/%2Fmusic%2Fmix-b.mp3",
        name: "Mix B",
      },
    ]);
    expect(window.electronAPI.dialog.addMusicFromUrl).not.toHaveBeenCalled();
  });

  it.each(["Updated description\nSecond line", ""])(
    "persists the map description %j",
    async (description) => {
      const playlist = {
        ...makePlaylist("playlist-1", "Test Playlist"),
        description: "Existing description",
      };
      mocks.loaderData.availablePlaylists = [playlist];
      mocks.loaderData.activePlaylist = playlist;
      render(<Component />);
      await enterEditor();
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      const field = screen.getByLabelText("Description") as HTMLTextAreaElement;
      expect(field.value).toBe("Existing description");
      fireEvent.change(field, { target: { value: description } });
      expect(screen.getByText(/Autosave pending|Draft saved|Saving…/i)).toBeDefined();
      await waitFor(
        () => {
          expect(mocks.playlists.saveEditorDraft).toHaveBeenCalledWith(
            "playlist-1",
            expect.objectContaining({ description })
          );
        },
        { timeout: 3000 }
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(mocks.playlists.update).toHaveBeenCalledWith(
          expect.objectContaining({ playlistId: "playlist-1", description })
        );
      });
    }
  );

  it("persists renamed map names from the advanced editor header", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.change(screen.getByLabelText("Map name"), {
      target: { value: "Renamed Test Playlist" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    expect(mocks.playlists.update).toHaveBeenCalledWith(
      expect.objectContaining({
        playlistId: "playlist-1",
        name: "Renamed Test Playlist",
      })
    );
    expect(screen.getByDisplayValue("Renamed Test Playlist")).toBeDefined();
  });

  it("shows and persists force stop for round nodes only", async () => {
    mocks.loaderData = {
      ...mocks.loaderData,
      installedRounds: [
        {
          id: "installed-round-1",
          name: "Round 1",
          author: "Preview Author",
          description: null,
          type: "Normal",
          difficulty: 2,
          startTime: 1000,
          endTime: 6000,
          installSourceKey: "local:test",
          phash: null,
          previewImage: "data:image/png;base64,preview",
          resources: [{ videoUri: "file:///tmp/round-1.mp4", funscriptUri: null, phash: null }],
        },
      ],
    };

    render(<Component />);
    await enterEditor();

    const canvasProps = mocks.canvasProps as {
      onSelectionChange?: (selection: unknown) => void;
    } | null;
    await act(async () => {
      canvasProps?.onSelectionChange?.({
        selectedNodeIds: ["round-1"],
        primaryNodeId: "round-1",
        selectedEdgeId: null,
      });
    });

    const [forceStopCheckbox] = await screen.findAllByRole("checkbox");
    expect(screen.getByText("Force stop")).toBeDefined();
    expect(screen.getByText("Round preview")).toBeDefined();
    expect(screen.getByText("Preview Author")).toBeDefined();
    expect(screen.getByAltText("Round 1 preview")).toBeDefined();
    fireEvent.click(forceStopCheckbox);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.playlists.update).toHaveBeenCalledTimes(1);
    });

    const updateCall = mocks.playlists.update.mock.calls[0]?.[0] as {
      config: ReturnType<typeof makePlaylist>["config"];
    };
    expect(updateCall.config.boardConfig.mode).toBe("graph");
    if (updateCall.config.boardConfig.mode !== "graph") {
      throw new Error("Expected graph board config");
    }
    const roundNode = updateCall.config.boardConfig.nodes.find((node) => node.id === "round-1");
    expect(roundNode && "forceStop" in roundNode ? roundNode.forceStop : undefined).toBe(true);

    await act(async () => {
      canvasProps?.onSelectionChange?.({
        selectedNodeIds: ["start"],
        primaryNodeId: "start",
        selectedEdgeId: null,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText("Force stop")).toBeNull();
    });
  });

  it("updates and resets node color and size from the inspector", async () => {
    render(<Component />);
    await enterEditor();

    await act(async () => {
      (
        mocks.canvasProps as { onSelectionChange?: (selection: unknown) => void } | null
      )?.onSelectionChange?.({
        selectedNodeIds: ["start"],
        primaryNodeId: "start",
        selectedEdgeId: null,
      });
    });

    const colorInput = await screen.findByLabelText("Node color");
    const sizeInput = await screen.findByLabelText("Node size");
    const resetColorButton = screen.getByRole("button", { name: "Reset node color" });
    const resetSizeButton = screen.getByRole("button", { name: "Reset node size" });

    fireEvent.change(colorInput, { target: { value: "#10b981" } });
    await waitFor(() => {
      const startNode = (
        mocks.canvasProps as {
          config?: { nodes: Array<{ id: string; styleHint?: { color?: string; size?: number } }> };
        } | null
      )?.config?.nodes.find((node) => node.id === "start");
      expect(startNode?.styleHint?.color).toBe("#10b981");
    });

    fireEvent.change(sizeInput, { target: { value: "1.8" } });
    await waitFor(() => {
      const startNode = (
        mocks.canvasProps as {
          config?: { nodes: Array<{ id: string; styleHint?: { color?: string; size?: number } }> };
        } | null
      )?.config?.nodes.find((node) => node.id === "start");
      expect(startNode?.styleHint?.size).toBe(1.8);
    });

    fireEvent.click(resetColorButton);
    fireEvent.click(resetSizeButton);

    await waitFor(() => {
      const startNode = (
        mocks.canvasProps as {
          config?: { nodes: Array<{ id: string; styleHint?: { color?: string; size?: number } }> };
        } | null
      )?.config?.nodes.find((node) => node.id === "start");
      expect(startNode?.styleHint?.color).toBeUndefined();
      expect(startNode?.styleHint?.size).toBeUndefined();
    });
  });

  it("does not reset the graph when reset confirmation is cancelled", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getAllByRole("button", { name: /Path/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset Graph" }));
    expect(
      await screen.findByText(
        "Are you sure you want to reset the graph? This will delete all progress made."
      )
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("node-count").textContent).toBe("5");
  });

  it("resets the graph after explicit confirmation", async () => {
    render(<Component />);
    await enterEditor();

    fireEvent.click(screen.getAllByRole("button", { name: /Path/i })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Place Via Canvas" }));
    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("5");
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset Graph" }));
    const confirmButtons = screen.getAllByRole("button", { name: "Reset Graph" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    await waitFor(() => {
      expect(screen.getByTestId("node-count").textContent).toBe("4");
    });
  });
});
