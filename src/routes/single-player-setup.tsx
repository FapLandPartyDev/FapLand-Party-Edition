import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as z from "zod";
import { AnimatedBackground } from "../components/AnimatedBackground";
import { MenuButton } from "../components/MenuButton";
import { PlaylistMapPreview } from "../components/PlaylistMapPreview";
import { PlaylistLaunchTransition } from "../components/game/PlaylistLaunchTransition";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import {
  DEFAULT_IGNORE_PLAYLIST_LEVEL_REQUIREMENTS,
  DEFAULT_PLAYLIST_CACHE_ONGOING_RESTRICTION_DISABLED,
  IGNORE_PLAYLIST_LEVEL_REQUIREMENTS_KEY,
  PLAYLIST_CACHE_ONGOING_RESTRICTION_DISABLED_KEY,
  normalizeIgnorePlaylistLevelRequirements,
  normalizePlaylistCacheOngoingRestrictionDisabled,
} from "../constants/experimentalFeatures";
import { useControllerSurface } from "../controller";
import { collectPlaylistRefs, createPortableRoundRefResolver } from "../game/playlistResolution";
import type { PlaylistConfig } from "../game/playlistSchema";
import { getSaveModeEmoji } from "../game/saveMode";
import { getPlaylistLaunchProgress, PLAYLIST_LAUNCH_MIN_DURATION_MS } from "../game/playlistLaunch";
import { describePlaylistBoard } from "../game/playlistStats";
import { resolvePortableRoundRef } from "../game/playlistRuntime";
import { db, type InstalledRoundCardAssets, type InstalledRoundCatalogEntry } from "../services/db";
import {
  getInstalledRoundCardAssetsCached,
  getInstalledRoundCatalogCached,
} from "../services/installedRoundsCache";
import { setMapEditorTestSession } from "../features/map-editor/testSession";
import { playlists, type StoredPlaylist } from "../services/playlists";
import { trpc } from "../services/trpc";
import { formatDurationLabel, getRoundDurationSec } from "../utils/duration";
import { playHoverSound, playSelectSound, playPlaylistLaunchSound } from "../utils/audio";
import { progression } from "../services/progression";

const withActivePlaylist = (
  playlistsToShow: StoredPlaylist[],
  activePlaylist: StoredPlaylist | null
): StoredPlaylist[] => {
  if (!activePlaylist) return playlistsToShow;
  if (playlistsToShow.some((playlist) => playlist.id === activePlaylist.id)) {
    return playlistsToShow;
  }
  return [activePlaylist, ...playlistsToShow];
};

// Mirrors the playlist workshop, which hides the auto-created endless playlist; marking it here
// explains why this list has one more entry than the workshop.
const isBuiltInPlaylist = (playlist: StoredPlaylist): boolean =>
  playlist.config.boardConfig.mode === "endless" && playlist.name === "Endless Run";

const estimatePlaylistDurationSec = (
  config: PlaylistConfig,
  installedRounds: InstalledRoundCatalogEntry[]
): number | null => {
  if (config.boardConfig.mode === "endless") {
    return null;
  }

  if (config.boardConfig.mode === "linear") {
    const safeSet = new Set(config.boardConfig.safePointIndices);
    const explicitRefsByIndex = config.boardConfig.normalRoundRefsByIndex;
    let orderedCursor = 0;
    let totalDurationSec = 0;

    for (let fieldIndex = 1; fieldIndex <= config.boardConfig.totalIndices; fieldIndex += 1) {
      if (safeSet.has(fieldIndex)) continue;
      const ref =
        explicitRefsByIndex[String(fieldIndex)] ??
        config.boardConfig.normalRoundOrder[orderedCursor] ??
        null;
      if (!(String(fieldIndex) in explicitRefsByIndex)) {
        orderedCursor += 1;
      }
      if (!ref) continue;
      const round = resolvePortableRoundRef(ref, installedRounds);
      if (!round) continue;
      totalDurationSec += getRoundDurationSec(round);
    }

    return totalDurationSec;
  }

  return config.boardConfig.nodes.reduce((total, node) => {
    if (!node.roundRef) return total;
    const round = resolvePortableRoundRef(node.roundRef, installedRounds);
    if (!round) return total;
    return total + getRoundDurationSec(round);
  }, 0);
};

// Matches the Tailwind lg breakpoint. Without matchMedia (tests, SSR) assume the desktop layout.
const DESKTOP_LAYOUT_QUERY = "(min-width: 1024px)";
const subscribeToDesktopLayout = (onChange: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(DESKTOP_LAYOUT_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const getIsDesktopLayout = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia(DESKTOP_LAYOUT_QUERY).matches;
const useIsDesktopLayout = () =>
  useSyncExternalStore(subscribeToDesktopLayout, getIsDesktopLayout, () => true);

const SinglePlayerSetupSearchSchema = z.object({
  notice: z.string().optional(),
});

type LaunchState = { kind: "idle" } | { kind: "animating"; startedAt: number };

export const Route = createFileRoute("/single-player-setup")({
  validateSearch: (search) => SinglePlayerSetupSearchSchema.parse(search),
  loader: async () => {
    const [availablePlaylists, installedRounds, savedRuns, progressionProfile, rawLevelBypass] =
      await Promise.all([
        playlists.list(),
        getInstalledRoundCatalogCached(),
        db.singlePlayerSaves.list(),
        progression.getProfile(),
        trpc.store.get.query({ key: IGNORE_PLAYLIST_LEVEL_REQUIREMENTS_KEY }),
      ]);

    const hasEndless = availablePlaylists.some((p) => p.config.boardConfig.mode === "endless");
    if (!hasEndless) {
      await playlists.ensureEndless();
    }

    const finalPlaylists = hasEndless ? availablePlaylists : await playlists.list();
    const activePlaylist = finalPlaylists.length > 0 ? await playlists.getActive() : null;

    return {
      availablePlaylists: withActivePlaylist(finalPlaylists, activePlaylist),
      activePlaylist,
      installedRounds,
      savedRuns,
      progressionProfile,
      ignoreLevelRequirements: normalizeIgnorePlaylistLevelRequirements(rawLevelBypass),
    };
  },
  component: SinglePlayerSetupPage,
});

function SinglePlayerSetupPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const router = useRouter();
  const search = SinglePlayerSetupSearchSchema.parse(Route.useSearch());
  const {
    availablePlaylists,
    activePlaylist,
    installedRounds,
    savedRuns,
    progressionProfile,
    ignoreLevelRequirements: initialIgnoreLevelRequirements,
  } = Route.useLoaderData() as {
    availablePlaylists: StoredPlaylist[];
    activePlaylist: StoredPlaylist | null;
    installedRounds: InstalledRoundCatalogEntry[];
    savedRuns: Awaited<ReturnType<typeof db.singlePlayerSaves.list>>;
    progressionProfile: Awaited<ReturnType<typeof progression.getProfile>>;
    ignoreLevelRequirements: boolean;
  };
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(
    activePlaylist?.id ?? availablePlaylists[0]?.id ?? null
  );
  const [pendingAction, setPendingAction] = useState<"start" | "workshop" | null>(null);
  const [notice, setNotice] = useState<string | null>(search.notice ?? null);
  const [launchState, setLaunchState] = useState<LaunchState>({ kind: "idle" });
  const [launchProgress, setLaunchProgress] = useState(0);
  const [freshStartConfirmOpen, setFreshStartConfirmOpen] = useState(false);
  const [playlistCacheOngoingRestrictionDisabled, setPlaylistCacheOngoingRestrictionDisabled] =
    useState(DEFAULT_PLAYLIST_CACHE_ONGOING_RESTRICTION_DISABLED);
  const [ignoreLevelRequirements, setIgnoreLevelRequirements] = useState(
    initialIgnoreLevelRequirements ?? DEFAULT_IGNORE_PLAYLIST_LEVEL_REQUIREMENTS
  );
  const [installedRoundCardAssetsById, setInstalledRoundCardAssetsById] = useState<
    Map<string, InstalledRoundCardAssets>
  >(new Map());
  const scopeRef = useRef<HTMLDivElement | null>(null);
  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    void navigate({ to: "/" });
  };

  const selectedPlaylist = useMemo(
    () =>
      availablePlaylists.find((playlist) => playlist.id === selectedPlaylistId) ??
      activePlaylist ??
      null,
    [activePlaylist, availablePlaylists, selectedPlaylistId]
  );

  const boardSummary = useMemo(
    () => (selectedPlaylist ? describePlaylistBoard(selectedPlaylist.config) : null),
    [selectedPlaylist]
  );
  const playlistCacheSummaryById = useMemo(() => {
    const roundResolver = createPortableRoundRefResolver(installedRounds);
    const summaryByPlaylistId = new Map<
      string,
      { hasPending: boolean; pendingRoundCount: number; pendingRoundNames: string[] }
    >();

    for (const playlist of availablePlaylists) {
      const pendingRoundNames: string[] = [];
      const seenRoundIds = new Set<string>();

      for (const entry of collectPlaylistRefs(playlist.config)) {
        const resolvedRound = roundResolver.resolve(entry.ref);
        if (!resolvedRound || seenRoundIds.has(resolvedRound.id)) {
          continue;
        }
        seenRoundIds.add(resolvedRound.id);

        if (
          installedRoundCardAssetsById.get(resolvedRound.id)?.websiteVideoCacheStatus === "pending"
        ) {
          pendingRoundNames.push(resolvedRound.name);
        }
      }

      summaryByPlaylistId.set(playlist.id, {
        hasPending: pendingRoundNames.length > 0,
        pendingRoundCount: pendingRoundNames.length,
        pendingRoundNames,
      });
    }

    return summaryByPlaylistId;
  }, [availablePlaylists, installedRoundCardAssetsById, installedRounds]);
  const savedRunByPlaylistId = useMemo(
    () => new Map(savedRuns.map((run) => [run.playlistId, run])),
    [savedRuns]
  );
  const selectedPlaylistDurationSec = useMemo(
    () =>
      selectedPlaylist ? estimatePlaylistDurationSec(selectedPlaylist.config, installedRounds) : 0,
    [installedRounds, selectedPlaylist]
  );
  // 0 means no round durations could be resolved (e.g. rounds not installed yet), which is
  // "unknown", not a zero-length run.
  const selectedPlaylistDurationLabel =
    selectedPlaylistDurationSec == null
      ? t`Endless`
      : selectedPlaylistDurationSec > 0
        ? formatDurationLabel(selectedPlaylistDurationSec)
        : "";
  const selectedPlaylistIsEndless = selectedPlaylist?.config.boardConfig.mode === "endless";
  const selectedPlaylistCacheSummary = selectedPlaylist
    ? (playlistCacheSummaryById.get(selectedPlaylist.id) ?? {
        hasPending: false,
        pendingRoundCount: 0,
        pendingRoundNames: [],
      })
    : {
        hasPending: false,
        pendingRoundCount: 0,
        pendingRoundNames: [],
      };
  const isLaunchAnimating = launchState.kind === "animating";
  const selectedSavedRun = selectedPlaylist
    ? (savedRunByPlaylistId.get(selectedPlaylist.id) ?? null)
    : null;
  const hasResumeRun = Boolean(selectedSavedRun);
  const currentProgressionLevel = progressionProfile?.level ?? 1;
  const selectedRequiredLevel = selectedPlaylist?.config.requiredLevel ?? 1;
  const selectedPlaylistLevelLocked = currentProgressionLevel < selectedRequiredLevel;
  const levelRequirementBypassed = selectedPlaylistLevelLocked && ignoreLevelRequirements;
  const canStartSelectedPlaylist =
    (!selectedPlaylistCacheSummary.hasPending || playlistCacheOngoingRestrictionDisabled) &&
    (!selectedPlaylistLevelLocked || ignoreLevelRequirements);

  useEffect(() => {
    let mounted = true;

    void trpc.store.get
      .query({ key: PLAYLIST_CACHE_ONGOING_RESTRICTION_DISABLED_KEY })
      .then((stored) => {
        if (!mounted) return;
        setPlaylistCacheOngoingRestrictionDisabled(
          normalizePlaylistCacheOngoingRestrictionDisabled(stored)
        );
      })
      .catch((error) => {
        console.error("Failed to load playlist cache ongoing restriction setting", error);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    void trpc.store.get
      .query({ key: IGNORE_PLAYLIST_LEVEL_REQUIREMENTS_KEY })
      .then((stored) => {
        if (!mounted) return;
        setIgnoreLevelRequirements(normalizeIgnorePlaylistLevelRequirements(stored));
      })
      .catch((error) => {
        console.error("Failed to load playlist level bypass setting", error);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const roundIds = installedRounds.map((round) => round.id);
    if (roundIds.length === 0) {
      setInstalledRoundCardAssetsById(new Map());
      return;
    }

    void getInstalledRoundCardAssetsCached(roundIds).then((entries) => {
      if (cancelled) {
        return;
      }
      setInstalledRoundCardAssetsById(new Map(entries.map((entry) => [entry.roundId, entry])));
    });

    return () => {
      cancelled = true;
    };
  }, [installedRounds]);

  useEffect(() => {
    if (launchState.kind !== "animating") {
      setLaunchProgress(0);
      return;
    }

    let rafId = 0;
    const step = () => {
      const elapsed = performance.now() - launchState.startedAt;
      setLaunchProgress(getPlaylistLaunchProgress(elapsed));
      rafId = window.requestAnimationFrame(step);
    };

    step();
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [launchState]);

  const activateSelectedPlaylist = async () => {
    if (!selectedPlaylist) {
      throw new Error("No playlist selected.");
    }
    await playlists.setActive(selectedPlaylist.id);
  };

  const launchSelectedPlaylist = async (resume: boolean) => {
    if (!selectedPlaylist) {
      throw new Error("No playlist selected.");
    }

    const search = {
      playlistId: selectedPlaylist.id,
      launchNonce: Date.now(),
      ...(resume ? { resume: true } : {}),
      ...(levelRequirementBypassed ? { levelBypass: true } : {}),
    };

    playPlaylistLaunchSound();
    setLaunchState({ kind: "animating", startedAt: performance.now() });

    await Promise.all([
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, PLAYLIST_LAUNCH_MIN_DURATION_MS);
      }),
      router.preloadRoute({ to: "/game", search }),
    ]);

    await navigate({ to: "/game", search });
  };

  const handleStart = async () => {
    if (pendingAction || !selectedPlaylist || !canStartSelectedPlaylist) return;
    setPendingAction("start");
    setNotice(null);
    try {
      await db.singlePlayerSaves.deleteByPlaylist(selectedPlaylist.id);
      await activateSelectedPlaylist();
      await launchSelectedPlaylist(false);
    } catch (error) {
      console.error("Failed to start selected playlist", error);
      setLaunchState({ kind: "idle" });
      setNotice(t`Failed to start selected playlist.`);
    } finally {
      setPendingAction(null);
    }
  };

  const handleResume = async () => {
    if (pendingAction || !selectedPlaylist || !selectedSavedRun || !canStartSelectedPlaylist)
      return;
    setPendingAction("start");
    setNotice(null);
    try {
      await activateSelectedPlaylist();
      await launchSelectedPlaylist(true);
    } catch (error) {
      console.error("Failed to resume selected playlist", error);
      setLaunchState({ kind: "idle" });
      setNotice(t`Failed to resume selected playlist.`);
    } finally {
      setPendingAction(null);
    }
  };

  const handleOpenWorkshop = async () => {
    if (pendingAction) return;
    setPendingAction("workshop");
    setNotice(null);
    try {
      await activateSelectedPlaylist();
      if (selectedPlaylist?.config.boardConfig.mode === "graph") {
        setMapEditorTestSession(selectedPlaylist.id);
        await navigate({ to: "/map-editor" });
      } else {
        await navigate({ to: "/playlist-workshop", search: { open: "active" } });
      }
    } catch (error) {
      console.error("Failed to open playlist workshop", error);
      setNotice(t`Failed to open playlist workshop.`);
    } finally {
      setPendingAction(null);
    }
  };

  const isDesktopLayout = useIsDesktopLayout();

  useControllerSurface({
    id: "single-player-setup-route",
    scopeRef,
    priority: 10,
    initialFocusId: selectedPlaylist
      ? `single-playlist-${selectedPlaylist.id}`
      : "single-open-workshop",
    onBack: () => {
      goBack();
      return true;
    },
  });

  // Launch controls are rendered once: inside the details pane on desktop (lg+), or in the
  // sticky bottom footer on narrower windows so they are always reachable.
  const launchActionsProps: Omit<LaunchActionsProps, "variant"> = {
    primaryLabel:
      selectedPlaylistLevelLocked && !ignoreLevelRequirements
        ? t`Level ${selectedRequiredLevel} Required`
        : selectedPlaylistCacheSummary.hasPending && !playlistCacheOngoingRestrictionDisabled
          ? t`Caching Ongoing`
          : selectedPlaylistCacheSummary.hasPending && playlistCacheOngoingRestrictionDisabled
            ? hasResumeRun
              ? pendingAction === "start"
                ? t`Resuming...`
                : t`Resume With Web Fallback`
              : pendingAction === "start"
                ? t`Starting...`
                : t`Start With Web Fallback`
            : hasResumeRun
              ? pendingAction === "start"
                ? t`Resuming...`
                : t`Resume run`
              : pendingAction === "start"
                ? t`Starting...`
                : t`Start run`,
    primarySubLabel:
      selectedPlaylistLevelLocked && !ignoreLevelRequirements
        ? t`Your current level is ${currentProgressionLevel}`
        : levelRequirementBypassed
          ? t`Experimental bypass active · no XP will be awarded`
          : selectedPlaylistCacheSummary.hasPending && !playlistCacheOngoingRestrictionDisabled
            ? t`Wait until the required web rounds finish caching`
            : selectedPlaylistCacheSummary.hasPending && playlistCacheOngoingRestrictionDisabled
              ? t`Some rounds may not play; uncached rounds use the web version`
              : selectedSavedRun
                ? `${getSaveModeEmoji(selectedSavedRun.saveMode)} ${t`Continue your saved run`}`.trim()
                : undefined,
    primaryBadge: selectedPlaylistLevelLocked
      ? levelRequirementBypassed
        ? t`No XP`
        : t`Locked`
      : selectedPlaylistCacheSummary.hasPending
        ? playlistCacheOngoingRestrictionDisabled
          ? t`Warning`
          : t`Blocked`
        : undefined,
    primaryTone:
      selectedPlaylistLevelLocked || selectedPlaylistCacheSummary.hasPending
        ? "warning"
        : "default",
    canStart: canStartSelectedPlaylist,
    hasResumeRun,
    startNewLabel: pendingAction === "start" ? t`Starting...` : t`Start new run`,
    startNewSubLabel: t`Replaces the saved run`,
    showEdit: !selectedPlaylistIsEndless,
    editLabel: pendingAction === "workshop" ? t`Opening editor...` : t`Edit playlist`,
    editDisabled: pendingAction === "workshop",
    onPrimary: () => {
      playSelectSound();
      void (hasResumeRun ? handleResume() : handleStart());
    },
    onStartNew: () => {
      playSelectSound();
      setFreshStartConfirmOpen(true);
    },
    onEdit: () => {
      playSelectSound();
      void handleOpenWorkshop();
    },
  };

  if (!selectedPlaylist || !boardSummary) {
    return (
      <div ref={scopeRef} className="relative min-h-screen overflow-hidden">
        <AnimatedBackground />

        <div className="relative z-10 h-screen overflow-y-auto px-4 py-8 sm:px-8">
          <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-6">
            <header
              className="animate-entrance rounded-3xl border border-purple-400/35 bg-zinc-950/60 p-6 backdrop-blur-xl shadow-[0_0_50px_rgba(139,92,246,0.28)] noise"
              style={{ animationDelay: "0.05s" }}
            >
              <button
                type="button"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  goBack();
                }}
                className="rounded-xl border border-violet-300/55 bg-violet-500/20 px-4 py-2 font-[family-name:var(--font-jetbrains-mono)] text-xs uppercase tracking-[0.2em] text-violet-100 transition-all duration-200 hover:border-violet-200/80 hover:bg-violet-500/35"
              >
                <Trans>Go Back</Trans>
              </button>
              <p className="font-[family-name:var(--font-jetbrains-mono)] text-xs uppercase tracking-[0.45em] text-purple-200/85">
                <Trans>Single Player</Trans>
              </p>
              <h1 className="mt-3 text-3xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-violet-200 via-purple-100 to-indigo-200 sm:text-5xl drop-shadow-[0_0_30px_rgba(139,92,246,0.4)]">
                <Trans>No Playlist Yet</Trans>
              </h1>
              <p className="mt-3 text-sm text-zinc-300/80">
                <Trans>Create a playlist or import one first, then start your run.</Trans>
              </p>
            </header>

            <section
              className="animate-entrance rounded-3xl border border-purple-400/25 bg-zinc-950/55 p-5 backdrop-blur-xl"
              style={{ animationDelay: "0.12s" }}
            >
              <p className="text-sm text-zinc-200">
                <Trans>
                  Open the playlist workshop to build a linear playlist, or use the map editor if
                  you want a graph-based board.
                </Trans>
              </p>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                <MenuButton
                  label={t`Open Playlist Workshop`}
                  primary
                  onHover={playHoverSound}
                  onClick={() => {
                    playSelectSound();
                    void navigate({ to: "/playlist-workshop" });
                  }}
                  controllerFocusId="single-open-workshop"
                  controllerInitial
                />
                <MenuButton
                  label={t`Open Map Editor`}
                  onHover={playHoverSound}
                  onClick={() => {
                    playSelectSound();
                    void navigate({ to: "/map-editor" });
                  }}
                  controllerFocusId="single-open-map-editor"
                />
              </div>
            </section>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div ref={scopeRef} className="relative min-h-screen overflow-hidden">
      <AnimatedBackground />
      <PlaylistLaunchTransition
        visible={isLaunchAnimating}
        playlistName={selectedPlaylist.name}
        boardModeLabel={boardSummary.modeLabel}
        roundCount={boardSummary.roundNodeCount}
        estimatedDurationLabel={selectedPlaylistDurationLabel}
        progress={launchProgress}
        roadPalette={
          selectedPlaylist.config.boardConfig.mode === "graph"
            ? selectedPlaylist.config.boardConfig.style?.roadPalette
            : undefined
        }
      />

      <div
        className={`relative z-10 flex h-screen flex-col overflow-y-auto lg:flex-row lg:overflow-hidden ${
          isLaunchAnimating ? "pointer-events-none" : ""
        }`}
        style={{
          opacity: isLaunchAnimating ? 1 - launchProgress * 0.3 : 1,
          filter: isLaunchAnimating
            ? `blur(${launchProgress * 8}px) saturate(${1 - launchProgress * 0.18}) brightness(${1 - launchProgress * 0.22})`
            : "none",
          transform: isLaunchAnimating ? `scale(${1 + launchProgress * 0.03})` : "scale(1)",
        }}
      >
        <aside className="animate-entrance flex shrink-0 flex-col border-b border-purple-400/20 bg-zinc-950/70 backdrop-blur-xl lg:w-[24rem] lg:border-b-0 lg:border-r">
          <div className="border-b border-purple-400/15 px-4 py-4 sm:px-6 lg:px-5 lg:py-5">
            {!isDesktopLayout && (
              <button
                type="button"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  goBack();
                }}
                data-controller-focus-id="single-back-compact"
                data-controller-back="true"
                className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-zinc-600/60 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-zinc-400 hover:text-white"
              >
                <span aria-hidden="true">←</span>
                <Trans>Back</Trans>
              </button>
            )}
            <p className="font-[family-name:var(--font-jetbrains-mono)] text-[0.65rem] uppercase tracking-[0.42em] text-purple-200/75">
              <Trans>Single Player</Trans>
            </p>
            <h1 className="mt-2 text-2xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-violet-200 via-purple-100 to-indigo-200 drop-shadow-[0_0_20px_rgba(139,92,246,0.4)]">
              <Trans>Pick and start</Trans>
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              <Trans>Choose a playlist to play.</Trans>
            </p>
          </div>

          <div className="px-3 py-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-3 lg:py-4">
            <div className="mb-3 flex items-center justify-between px-2">
              <h2 className="font-[family-name:var(--font-jetbrains-mono)] text-[0.65rem] uppercase tracking-[0.28em] text-violet-300/80">
                <Trans>Playlists</Trans>
              </h2>
              <span className="rounded-full border border-zinc-700/70 bg-black/30 px-2 py-1 text-[10px] font-[family-name:var(--font-jetbrains-mono)] uppercase tracking-[0.16em] text-zinc-400">
                <Trans>{availablePlaylists.length} total</Trans>
              </span>
            </div>

            <div className="grid gap-2">
              {availablePlaylists.map((playlist) => {
                const isSelected = playlist.id === selectedPlaylist.id;
                const isActive = playlist.id === activePlaylist?.id;
                const summary = describePlaylistBoard(playlist.config);
                const estimatedDurationSec = estimatePlaylistDurationSec(
                  playlist.config,
                  installedRounds
                );
                const isLinear = summary.modeLabel === "Linear";
                const isEndless = summary.modeLabel === "Endless";
                const cacheSummary = playlistCacheSummaryById.get(playlist.id);
                const isCachePending = cacheSummary?.hasPending ?? false;
                const savedRun = savedRunByPlaylistId.get(playlist.id) ?? null;
                const saveEmoji = savedRun ? getSaveModeEmoji(savedRun.saveMode) : "";

                return (
                  <button
                    key={playlist.id}
                    type="button"
                    onMouseEnter={playHoverSound}
                    onFocus={playHoverSound}
                    onClick={() => {
                      playSelectSound();
                      setSelectedPlaylistId(playlist.id);
                    }}
                    data-controller-focus-id={`single-playlist-${playlist.id}`}
                    data-controller-initial={
                      playlist.id === selectedPlaylist.id ? "true" : undefined
                    }
                    className={`settings-sidebar-item is-vertical-list min-w-0 text-left ${isSelected ? "is-active" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-semibold text-zinc-100">
                            {playlist.name}
                          </span>
                          {isBuiltInPlaylist(playlist) && (
                            <span
                              className="shrink-0 rounded-full border border-zinc-600/70 px-1.5 py-px text-[9px] font-medium uppercase tracking-[0.08em] text-zinc-400"
                              title={t`Built-in playlist. It is not listed in the Playlist Workshop.`}
                            >
                              <Trans>Built-in</Trans>
                            </span>
                          )}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          {savedRun && (
                            <span className="rounded-full border border-cyan-300/45 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-cyan-100">
                              {saveEmoji ? `${saveEmoji} ` : ""}
                              <Trans>Resume</Trans>
                            </span>
                          )}
                          {isCachePending && (
                            <span className="rounded-full border border-amber-300/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-100">
                              <Trans>Caching ongoing</Trans>
                            </span>
                          )}
                          <span
                            className={[
                              "rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em]",
                              isEndless
                                ? "border-violet-400/45 bg-violet-500/15 text-violet-200"
                                : isLinear
                                  ? "border-teal-400/45 bg-teal-500/15 text-teal-200"
                                  : "border-amber-400/45 bg-amber-500/15 text-amber-200",
                            ].join(" ")}
                          >
                            {summary.modeLabel}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-[family-name:var(--font-jetbrains-mono)] uppercase tracking-[0.08em] text-zinc-400">
                        <span>
                          <Trans>{summary.roundNodeCount} round tiles</Trans>
                        </span>
                        {/* Durations that cannot be resolved are omitted rather than shown as 0:00. */}
                        {(estimatedDurationSec == null || estimatedDurationSec > 0) && (
                          <>
                            <span>•</span>
                            <span>
                              {estimatedDurationSec == null
                                ? t`Endless`
                                : formatDurationLabel(estimatedDurationSec)}
                            </span>
                          </>
                        )}
                        {isCachePending && (
                          <>
                            <span>•</span>
                            <span className="text-amber-200">
                              <Trans>
                                {cacheSummary?.pendingRoundCount ?? 0} web round
                                {(cacheSummary?.pendingRoundCount ?? 0) === 1 ? "" : "s"} caching
                              </Trans>
                            </span>
                          </>
                        )}
                        {isActive && (
                          <>
                            <span>•</span>
                            <span className="text-emerald-200">
                              <Trans>Active</Trans>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {isDesktopLayout && (
            <div className="border-t border-purple-400/15 px-4 py-4 sm:px-6 lg:px-4 lg:py-4">
              <MenuButton
                label={t`← Back`}
                subLabel={t`Return to main menu`}
                onHover={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  goBack();
                }}
                controllerBack
              />
            </div>
          )}
        </aside>

        {/* Below lg the stacked layout is one page scroll (sidebar list, then this pane).
            At lg: launch actions are never inside a scroller; only the playlist details scroll
            (capped at 40vh), and the map preview takes the remaining height. In a
            very short window the column itself scrolls rather than clipping. */}
        <div className="flex shrink-0 flex-col px-4 py-5 sm:px-6 lg:min-h-0 lg:flex-1 lg:shrink lg:overflow-y-auto lg:px-8 lg:py-7">
          <main className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-5">
            <section
              className="animate-entrance shrink-0 rounded-3xl border border-purple-400/30 bg-zinc-950/60 p-5 backdrop-blur-xl shadow-[0_0_40px_rgba(139,92,246,0.18)] sm:p-6"
              style={{ animationDelay: "0.08s" }}
            >
              <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
                {/* Only the details scroll when tall; the launch actions beside/below never do. */}
                <div className="min-w-0 max-w-2xl lg:max-h-[40vh] lg:overflow-y-auto">
                  <h2 className="text-3xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-violet-100 via-white to-emerald-100 sm:text-4xl">
                    {selectedPlaylist.name}
                  </h2>
                  {selectedPlaylist.description && (
                    <PlaylistDescription
                      key={selectedPlaylist.id}
                      text={selectedPlaylist.description}
                    />
                  )}
                  <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-[family-name:var(--font-jetbrains-mono)] uppercase tracking-[0.08em] text-zinc-300">
                    <span className="rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1.5">
                      <Trans>{boardSummary.modeLabel} board</Trans>
                    </span>
                    <span
                      className="rounded-full border border-zinc-700/70 bg-black/30 px-3 py-1.5"
                      title={t`Board tiles that play a round`}
                    >
                      <Trans>{Math.max(0, boardSummary.roundNodeCount)} round tiles</Trans>
                    </span>
                    <span className="rounded-full border border-zinc-700/70 bg-black/30 px-3 py-1.5">
                      <Trans>{boardSummary.safePointCount} safe points</Trans>
                    </span>
                    {(selectedPlaylistDurationSec === null || selectedPlaylistDurationSec > 0) && (
                      <span className="rounded-full border border-zinc-700/70 bg-black/30 px-3 py-1.5">
                        {selectedPlaylistDurationSec === null
                          ? t`Endless`
                          : t`~${selectedPlaylistDurationLabel} estimated`}
                      </span>
                    )}
                    {selectedRequiredLevel > 1 && (
                      <span
                        className={`rounded-full border px-3 py-1.5 ${
                          selectedPlaylistLevelLocked
                            ? "border-rose-300/45 bg-rose-500/12 text-rose-100"
                            : "border-violet-300/45 bg-violet-500/12 text-violet-100"
                        }`}
                      >
                        <Trans>Level {selectedRequiredLevel}</Trans>
                      </span>
                    )}
                    {selectedPlaylistCacheSummary.hasPending && (
                      <span className="rounded-full border border-amber-300/45 bg-amber-500/12 px-3 py-1.5 text-amber-100">
                        <Trans>Caching ongoing</Trans>
                      </span>
                    )}
                  </div>
                  {selectedPlaylistCacheSummary.hasPending && (
                    <p className="mt-3 text-sm text-amber-100/85">
                      {playlistCacheOngoingRestrictionDisabled ? (
                        <Trans>
                          {selectedPlaylistCacheSummary.pendingRoundCount} required web round
                          {selectedPlaylistCacheSummary.pendingRoundCount === 1 ? "" : "s"} are
                          still caching in the background. Some rounds may not play, and the web
                          version is used instead of the local cache.
                        </Trans>
                      ) : (
                        <Trans>
                          {selectedPlaylistCacheSummary.pendingRoundCount} required web round
                          {selectedPlaylistCacheSummary.pendingRoundCount === 1 ? "" : "s"} are
                          still caching in the background. Playback unlocks automatically when
                          caching finishes.
                        </Trans>
                      )}
                    </p>
                  )}
                  {selectedPlaylistLevelLocked && (
                    <p className="mt-3 text-sm text-rose-100/90">
                      {ignoreLevelRequirements ? (
                        <Trans>
                          Experimental level bypass is active. This run will not award XP.
                        </Trans>
                      ) : (
                        <Trans>
                          Reach level {selectedRequiredLevel} to play this playlist. Your current
                          level is {currentProgressionLevel}.
                        </Trans>
                      )}
                    </p>
                  )}
                  {/* Below lg the notice is shown in the sticky launch footer instead. */}
                  {notice && isDesktopLayout && (
                    <p className="mt-3 text-sm text-rose-200" role="alert">
                      {notice}
                    </p>
                  )}
                </div>

                {isDesktopLayout && (
                  <div className="flex w-full shrink-0 flex-col gap-2 xl:w-[24rem]">
                    <LaunchActions variant="pane" {...launchActionsProps} />
                  </div>
                )}
              </div>
            </section>

            {/* Single frame: the preview draws its own border, so no extra card/frame around it. */}
            <section
              className="animate-entrance relative flex min-h-[16rem] flex-1 flex-col lg:min-h-[12rem]"
              style={{ animationDelay: "0.14s" }}
              aria-label={t`Map preview`}
            >
              <PlaylistMapPreview
                config={selectedPlaylist.config}
                className="min-h-0 w-full flex-1"
                fill
              />
            </section>
          </main>
        </div>

        {/* Narrow windows: launch controls live in a footer that sticks to the bottom of the
            single page scroller. Being in normal flow, it never covers the list or preview. */}
        {!isDesktopLayout && (
          <div
            className="sticky bottom-0 z-20 mt-auto shrink-0 border-t border-purple-400/25 bg-zinc-950/90 px-4 py-2.5 sm:px-6"
            data-testid="single-launch-footer"
          >
            {notice && (
              <div
                className="mx-auto mb-2 flex max-w-5xl items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/12 px-3 py-1.5 text-xs text-rose-100"
                role="alert"
              >
                <span className="min-w-0 flex-1">{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  aria-label={t`Dismiss`}
                  data-controller-focus-id="single-footer-dismiss-notice"
                  className="shrink-0 rounded px-1.5 text-rose-200 transition-colors hover:bg-rose-500/20 hover:text-white"
                >
                  ✕
                </button>
              </div>
            )}
            {/* One compact row; below sm the actions may wrap onto a second row. */}
            <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
              <p
                className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-100"
                title={selectedPlaylist.name}
              >
                {selectedPlaylist.name}
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <LaunchActions variant="footer" {...launchActionsProps} />
              </div>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={freshStartConfirmOpen}
        title={t`Start Fresh Run?`}
        message={t`This will replace the saved run for "${selectedPlaylist.name}". Resume keeps your current progress.`}
        confirmLabel={t`Start Fresh`}
        cancelLabel={t`Cancel`}
        variant="warning"
        isPending={pendingAction === "start"}
        onCancel={() => setFreshStartConfirmOpen(false)}
        onConfirm={() => {
          setFreshStartConfirmOpen(false);
          void handleStart();
        }}
      />
    </div>
  );
}

/** Long descriptions are clamped to three lines with a toggle so they never crowd the actions. */
function PlaylistDescription({ text }: { text: string }) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 180 || text.split("\n").length > 3;

  return (
    <div className="mt-2">
      <p
        className={`whitespace-pre-line text-sm text-zinc-300/85 ${expanded ? "" : "line-clamp-3"}`}
      >
        {text}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="mt-1 text-xs font-semibold text-zinc-400 underline-offset-4 hover:text-zinc-100 hover:underline"
          data-controller-focus-id="single-description-toggle"
        >
          {expanded ? t`Show less` : t`More`}
        </button>
      )}
    </div>
  );
}

type LaunchActionsProps = {
  variant: "pane" | "footer";
  primaryLabel: string;
  primarySubLabel: string | undefined;
  primaryBadge: string | undefined;
  primaryTone: "default" | "warning";
  canStart: boolean;
  hasResumeRun: boolean;
  startNewLabel: string;
  startNewSubLabel: string;
  showEdit: boolean;
  editLabel: string;
  editDisabled: boolean;
  onPrimary: () => void;
  onStartNew: () => void;
  onEdit: () => void;
};

/** Start/Resume, Start new run and Edit playlist; compact sizing in the narrow-window footer. */
function LaunchActions({
  variant,
  primaryLabel,
  primarySubLabel,
  primaryBadge,
  primaryTone,
  canStart,
  hasResumeRun,
  startNewLabel,
  startNewSubLabel,
  showEdit,
  editLabel,
  editDisabled,
  onPrimary,
  onStartNew,
  onEdit,
}: LaunchActionsProps) {
  const footer = variant === "footer";
  const idPrefix = footer ? "single-footer-" : "single-";
  if (footer) {
    // Compact single row: no sublabels; their text moves to tooltips / accessible descriptions.
    return (
      <>
        {hasResumeRun && (
          <button
            type="button"
            onMouseEnter={playHoverSound}
            onClick={onStartNew}
            disabled={!canStart}
            title={startNewSubLabel}
            data-controller-focus-id={`${idPrefix}start`}
            className="whitespace-nowrap rounded-lg border border-zinc-500/50 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-300/70 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {startNewLabel}
          </button>
        )}
        {showEdit && (
          <button
            type="button"
            onMouseEnter={playHoverSound}
            onClick={onEdit}
            disabled={editDisabled}
            data-controller-focus-id={`${idPrefix}workshop`}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-500/50 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-300/70 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60 disabled:cursor-wait disabled:opacity-60"
          >
            <span aria-hidden="true">✎</span>
            {editLabel}
          </button>
        )}
        <span className="block min-w-[10rem]" title={primarySubLabel}>
          <MenuButton
            label={primaryLabel}
            badge={primaryBadge}
            statusTone={primaryTone}
            primary
            size="compact"
            disabled={!canStart}
            onHover={playHoverSound}
            onClick={onPrimary}
            controllerFocusId={`${idPrefix}${hasResumeRun ? "resume" : "start"}`}
          />
        </span>
      </>
    );
  }
  return (
    <>
      <MenuButton
        label={primaryLabel}
        subLabel={primarySubLabel}
        badge={primaryBadge}
        statusTone={primaryTone}
        primary
        disabled={!canStart}
        onHover={playHoverSound}
        onClick={onPrimary}
        controllerFocusId={`${idPrefix}${hasResumeRun ? "resume" : "start"}`}
      />
      {hasResumeRun && (
        <MenuButton
          size="compact"
          label={startNewLabel}
          subLabel={startNewSubLabel}
          disabled={!canStart}
          onHover={playHoverSound}
          onClick={onStartNew}
          controllerFocusId={`${idPrefix}start`}
        />
      )}
      {showEdit && (
        <button
          type="button"
          onMouseEnter={playHoverSound}
          onClick={onEdit}
          disabled={editDisabled}
          data-controller-focus-id={`${idPrefix}workshop`}
          className="flex items-center justify-center gap-2 rounded-lg border border-zinc-500/50 bg-transparent px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-300/70 hover:bg-violet-500/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60 disabled:cursor-wait disabled:opacity-60"
        >
          <span aria-hidden="true">✎</span>
          {editLabel}
        </button>
      )}
    </>
  );
}
