import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledRound } from "../services/db";

function makePlaylist(id: string, name: string) {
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
        safePointIndices: [5],
        normalRoundRefsByIndex: {},
        normalRoundOrder: [],
        cumRoundRefs: [],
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
      },
      disableDiceAnimation: false,
      economy: {
        startingMoney: 120,
        moneyPerCompletedRound: 50,
        startingScore: 0,
        scorePerCompletedRound: 100,
        scorePerIntermediary: 30,
        scorePerActiveAntiPerk: 25,
        scorePerCumRoundSuccess: 420,
      },
      saveMode: "none" as const,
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

function makeRound(
  id: string,
  name: string,
  websiteVideoCacheStatus?: "cached" | "pending"
): InstalledRound {
  const createdAt = "2026-01-01T00:00:00.000Z";
  return {
    id,
    name,
    description: null,
    author: null,
    type: "Normal",
    difficulty: 2,
    bpm: 120,
    startTime: null,
    endTime: null,
    createdAt,
    heroId: null,
    hero: null,
    resources: [
      {
        id: `res-${id}`,
        roundId: id,
        videoUri:
          websiteVideoCacheStatus === undefined
            ? "app://media/%2Ftmp%2Flocal.mp4"
            : `https://example.com/${id}`,
        funscriptUri: null,
        phash: null,
        disabled: false,
        createdAt,
        updatedAt: createdAt,
        websiteVideoCacheStatus: websiteVideoCacheStatus ?? "not_applicable",
      },
    ],
    installSourceKey: websiteVideoCacheStatus ? `website:${id}` : null,
    phash: null,
    heroSourceType: null,
    sourceType: null,
    updatedAt: createdAt,
  } as unknown as InstalledRound;
}

const PLAYLIST_LAUNCH_DURATION_MS = 2500;

const mocks = vi.hoisted(() => ({
  loaderData: {
    availablePlaylists: [] as unknown[],
    activePlaylist: null as unknown,
    installedRounds: [] as unknown[],
    savedRuns: [] as unknown[],
  },
  navigate: vi.fn(),
  preloadRoute: vi.fn(async (): Promise<void> => undefined),
  db: {
    round: {
      findInstalled: vi.fn(async () => []),
    },
    singlePlayerSaves: {
      list: vi.fn(async () => []),
      deleteByPlaylist: vi.fn(async () => undefined),
    },
  },
  playlists: {
    setActive: vi.fn(),
  },
  trpc: {
    store: {
      get: {
        query: vi.fn(async () => false),
      },
    },
  },
  search: {},
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: Record<string, unknown>) => ({
    ...config,
    useLoaderData: () => mocks.loaderData,
    useSearch: () => mocks.search,
  }),
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ preloadRoute: mocks.preloadRoute }),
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

vi.mock("../services/installedRoundsCache", () => ({
  getInstalledRoundCatalogCached: vi.fn(async () => mocks.loaderData.installedRounds),
  getInstalledRoundCardAssetsCached: vi.fn(async (roundIds: string[]) =>
    (mocks.loaderData.installedRounds as InstalledRound[])
      .filter((round) => roundIds.includes(round.id))
      .map((round) => ({
        roundId: round.id,
        previewImage: null,
        previewVideoUri: round.resources[0]?.videoUri ?? null,
        websiteVideoCacheStatus: round.resources[0]?.websiteVideoCacheStatus ?? "not_applicable",
        primaryResourceId: round.resources[0]?.id ?? null,
      }))
  ),
}));

vi.mock("../components/PlaylistMapPreview", () => ({
  PlaylistMapPreview: () => <div data-testid="playlist-preview" />,
}));

vi.mock("../services/playlists", () => ({
  playlists: mocks.playlists,
}));

vi.mock("../services/db", () => ({
  db: mocks.db,
}));

vi.mock("../services/trpc", () => ({
  trpc: mocks.trpc,
}));

vi.mock("../utils/audio", () => ({
  playHoverSound: vi.fn(),
  playPlaylistLaunchSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

import { Route } from "./single-player-setup";

const Component = (Route as unknown as { component: () => ReactElement }).component;

beforeEach(() => {
  mocks.playlists.setActive.mockResolvedValue(undefined);
  mocks.trpc.store.get.query.mockResolvedValue(false);
  mocks.db.singlePlayerSaves.deleteByPlaylist.mockResolvedValue(undefined);
  mocks.preloadRoute.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("SinglePlayerSetupRoute", () => {
  it("shows a sticky launch footer and a compact back button on narrow windows", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      const first = makePlaylist("playlist-1", "First Playlist");
      const second = makePlaylist("playlist-2", "Second Playlist");
      mocks.loaderData = {
        availablePlaylists: [first, second],
        activePlaylist: first,
        installedRounds: [],
        savedRuns: [],
      };

      render(<Component />);

      const footer = screen.getByTestId("single-launch-footer");
      expect(within(footer).getByText("First Playlist")).toBeDefined();
      expect(screen.queryByRole("button", { name: "← Back" })).toBeNull();
      expect(screen.getAllByRole("button", { name: "Start run" })).toHaveLength(1);

      fireEvent.click(screen.getByRole("button", { name: /Second Playlist/i }));
      expect(within(footer).getByText("Second Playlist")).toBeDefined();

      fireEvent.click(within(footer).getByRole("button", { name: "Start run" }));
      await waitFor(() => {
        expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-2");
      });

      const compactBack = screen.getByRole("button", { name: "Back" });
      expect(compactBack.getAttribute("data-controller-back")).toBe("true");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("clamps a long description behind a More toggle and keeps the start action outside it", () => {
    const first = {
      ...makePlaylist("playlist-1", "First Playlist"),
      description: "Long ".repeat(80),
    };
    mocks.loaderData = {
      availablePlaylists: [first],
      activePlaylist: first,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);

    const toggle = screen.getByRole("button", { name: "More" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Show less" })).toBeDefined();
    const start = screen.getByRole("button", { name: "Start run" });
    const detailsScroller = toggle.closest(".lg\\:overflow-y-auto");
    expect(detailsScroller).not.toBeNull();
    expect(detailsScroller?.contains(start)).toBe(false);
  });

  it("marks the auto-created endless playlist as built-in", () => {
    const first = makePlaylist("playlist-1", "First Playlist");
    const endless = makeEndlessPlaylist("endless-1", "Endless Run");
    mocks.loaderData = {
      availablePlaylists: [first, endless],
      activePlaylist: first,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);

    expect(screen.getAllByText("Built-in")).toHaveLength(1);
  });

  it("labels board round tiles truthfully and hides the estimate when it is unknown", () => {
    const first = makePlaylist("playlist-1", "First Playlist");
    mocks.loaderData = {
      availablePlaylists: [first],
      activePlaylist: first,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);

    expect(screen.getByText("9 round tiles", { selector: "span[title]" })).toBeDefined();
    expect(screen.queryByText(/estimate/i)).toBeNull();
    expect(screen.queryByText(/0:00/)).toBeNull();
  });

  it("shows a go back button in the header and falls back to home navigation", () => {
    mocks.loaderData = {
      availablePlaylists: [],
      activePlaylist: null,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: "Go Back" }));

    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("uses active playlist as default selection when starting", async () => {
    vi.useFakeTimers();
    const first = makePlaylist("playlist-1", "First Playlist");
    const second = makePlaylist("playlist-2", "Second Playlist");
    mocks.loaderData = {
      availablePlaylists: [first, second],
      activePlaylist: second,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    await vi.advanceTimersByTimeAsync(PLAYLIST_LAUNCH_DURATION_MS);
    await Promise.resolve();
    expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-2");
    expect(mocks.preloadRoute).toHaveBeenCalledWith({
      to: "/game",
      search: {
        playlistId: "playlist-2",
        launchNonce: expect.any(Number),
      },
    });
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/game",
      search: {
        playlistId: "playlist-2",
        launchNonce: expect.any(Number),
      },
    });
  });

  it("opens workshop with the selected playlist", async () => {
    const first = makePlaylist("playlist-1", "First Playlist");
    const second = makePlaylist("playlist-2", "Second Playlist");
    mocks.loaderData = {
      availablePlaylists: [first, second],
      activePlaylist: first,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: /Second Playlist/i }));
    fireEvent.click(screen.getByRole("button", { name: "Edit playlist" }));

    await waitFor(() => {
      expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-2");
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/playlist-workshop",
        search: { open: "active" },
      });
    });
  });

  it("hides the workshop button for an endless playlist selection", async () => {
    const endless = makeEndlessPlaylist("endless-run", "Endless Run");
    mocks.loaderData = {
      availablePlaylists: [endless],
      activePlaylist: endless,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);

    expect(screen.getAllByText("Endless Run").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Edit playlist" })).toBeNull();
  });

  it("falls back to active playlist when active is not in list", async () => {
    vi.useFakeTimers();
    const first = makePlaylist("playlist-1", "First Playlist");
    const active = makePlaylist("playlist-active", "Active Playlist");
    mocks.loaderData = {
      availablePlaylists: [first],
      activePlaylist: active,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    expect(screen.getByTestId("playlist-preview")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(PLAYLIST_LAUNCH_DURATION_MS);
    await Promise.resolve();
    expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-active");
  });

  it("blocks duplicate starts while the launch transition is active", async () => {
    vi.useFakeTimers();
    const playlist = makePlaylist("playlist-1", "First Playlist");
    mocks.loaderData = {
      availablePlaylists: [playlist],
      activePlaylist: playlist,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    const startButton = screen.getByRole("button", { name: "Start run" });

    fireEvent.click(startButton);
    fireEvent.click(startButton);
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(PLAYLIST_LAUNCH_DURATION_MS);
    await Promise.resolve();
    expect(mocks.playlists.setActive).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("keeps the launch transition visible until game preparation finishes", async () => {
    vi.useFakeTimers();
    let finishPreload: (() => void) | undefined;
    mocks.preloadRoute.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPreload = resolve;
        })
    );
    const playlist = makePlaylist("playlist-1", "First Playlist");
    mocks.loaderData = {
      availablePlaylists: [playlist],
      activePlaylist: playlist,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(PLAYLIST_LAUNCH_DURATION_MS);

    expect(screen.getByTestId("playlist-launch-transition")).toBeDefined();
    expect(mocks.navigate).not.toHaveBeenCalled();

    finishPreload?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });

  it("clears the launch transition when starting fails", async () => {
    mocks.playlists.setActive.mockRejectedValueOnce(new Error("boom"));
    const playlist = makePlaylist("playlist-1", "First Playlist");
    mocks.loaderData = {
      availablePlaylists: [playlist],
      activePlaylist: playlist,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);
    fireEvent.click(screen.getByRole("button", { name: "Start run" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to start selected playlist.")).toBeDefined();
    });
    expect(screen.queryByTestId("playlist-launch-transition")).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("shows a dismissible launch failure inside the narrow-window footer", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      mocks.playlists.setActive.mockRejectedValueOnce(new Error("boom"));
      const playlist = makePlaylist("playlist-1", "First Playlist");
      mocks.loaderData = {
        availablePlaylists: [playlist],
        activePlaylist: playlist,
        installedRounds: [],
        savedRuns: [],
      };

      render(<Component />);
      const footer = screen.getByTestId("single-launch-footer");
      fireEvent.click(within(footer).getByRole("button", { name: "Start run" }));

      const alert = await within(footer).findByRole("alert");
      expect(alert.textContent).toContain("Failed to start selected playlist.");
      expect(screen.getAllByRole("alert")).toHaveLength(1);

      fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("shows an empty state when no playlists exist", () => {
    mocks.loaderData = {
      availablePlaylists: [],
      activePlaylist: null,
      installedRounds: [],
      savedRuns: [],
    };

    render(<Component />);

    expect(screen.getByText("No Playlist Yet")).toBeDefined();
    expect(screen.getByRole("button", { name: "Open Playlist Workshop" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Open Map Editor" })).toBeDefined();
  });

  it("blocks starting a playlist while required web rounds are still caching", async () => {
    const playlist = {
      ...makePlaylist("playlist-1", "Web Playlist"),
      config: {
        ...makePlaylist("playlist-1", "Web Playlist").config,
        boardConfig: {
          ...makePlaylist("playlist-1", "Web Playlist").config.boardConfig,
          totalIndices: 1,
          normalRoundOrder: [{ idHint: "web-round", name: "Web Round", type: "Normal" as const }],
        },
      },
    };

    mocks.loaderData = {
      availablePlaylists: [playlist],
      activePlaylist: playlist,
      installedRounds: [makeRound("web-round", "Web Round", "pending")],
      savedRuns: [],
    };

    render(<Component />);

    await waitFor(() => {
      expect(screen.getAllByText("Caching ongoing").length).toBeGreaterThan(0);
    });
    const startButton = screen.getByRole("button", { name: "Caching Ongoing" });
    expect(startButton.getAttribute("disabled")).not.toBeNull();

    fireEvent.click(startButton);
    await Promise.resolve();

    expect(mocks.playlists.setActive).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("allows starting during caching when the experimental override is enabled", async () => {
    mocks.trpc.store.get.query.mockResolvedValue(true);

    const basePlaylist = makePlaylist("playlist-1", "Web Playlist");
    const playlist = {
      ...basePlaylist,
      config: {
        ...basePlaylist.config,
        boardConfig: {
          ...basePlaylist.config.boardConfig,
          totalIndices: 1,
          normalRoundOrder: [{ idHint: "web-round", name: "Web Round", type: "Normal" as const }],
        },
      },
    };

    mocks.loaderData = {
      availablePlaylists: [playlist],
      activePlaylist: playlist,
      installedRounds: [makeRound("web-round", "Web Round", "pending")],
      savedRuns: [],
    };

    render(<Component />);

    await waitFor(() => {
      expect(
        screen.getByText(
          /some rounds may not play, and the web version is used instead of the local cache/i
        )
      ).toBeDefined();
    });

    const startButton = screen.getByRole("button", { name: "Start With Web Fallback" });
    expect(startButton.getAttribute("disabled")).toBeNull();

    vi.useFakeTimers();
    fireEvent.click(startButton);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(PLAYLIST_LAUNCH_DURATION_MS);
    await Promise.resolve();

    expect(mocks.playlists.setActive).toHaveBeenCalledWith("playlist-1");
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/game",
      search: {
        playlistId: "playlist-1",
        launchNonce: expect.any(Number),
      },
    });
  });
});
