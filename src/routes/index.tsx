import { CrashRecoveryPrompt } from "../components/game/CrashRecoveryPrompt";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Trans, useLingui } from "@lingui/react/macro";
import { startTransition, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatedBackground } from "../components/AnimatedBackground";
import { MenuButton } from "../components/MenuButton";
import { ScoreFlagChips } from "../components/ScoreFlagChips";
import { openGlobalCommandPalette } from "../components/CommandPalette";
import { openGlobalHandyOverlay } from "../components/globalHandyOverlayControls";
import { openGlobalMusicOverlay } from "../components/globalMusicOverlayControls";
import { useControllerSurface } from "../controller";
import {
  CHEAT_MODE_ENABLED_EVENT,
  CHEAT_MODE_ENABLED_KEY,
  DEFAULT_CHEAT_MODE_ENABLED,
  MULTIPLAYER_MINIMUM_ROUNDS,
  MULTIPLAYER_SKIP_ROUNDS_CHECK_KEY,
  normalizeCheatModeEnabled,
} from "../constants/experimentalFeatures";
import {
  DEFAULT_MENU_THEME_ID,
  MENU_THEME_CHANGED_EVENT,
  MENU_THEME_KEY,
  getMainMenuTheme,
  normalizeMainMenuThemeId,
  type MainMenuThemeId,
} from "../constants/menuThemeSettings";
import { useHandy } from "../contexts/HandyContext";
import { useAppUpdate } from "../hooks/useAppUpdate";
import { useUpdateChannel } from "../hooks/useUpdateChannel";
import { useIdleScreenPerformance } from "../hooks/useIdleScreenPerformance";
import { useSfwMode } from "../hooks/useSfwMode";
import { useMenuNavigation, type MenuOption } from "../hooks/useMenuNavigation";
import { getLevelProgress } from "../game/progression";
import { getAssistedTooltip } from "../game/saveMode";
import { db, type InstallScanStatus, type WebsiteVideoScanStatus } from "../services/db";
import { parseStandingsJson } from "../services/multiplayer/results";
import { trpc } from "../services/trpc";
import { LibraryStatusPoller } from "../features/library/components/LibraryStatusPoller";
import { PhashScanStatusPoller } from "../features/phash/components/PhashScanStatusPoller";
import { WebsiteVideoScanStatusPoller } from "../features/webVideo/components/WebsiteVideoScanStatusPoller";
import { abbreviateNsfwText } from "../utils/sfwText";
import "../styles.css";

const FIRST_START_COMPLETED_KEY = "app.firstStart.completed";
const SECONDARY_MENU_OPTION_IDS = new Set(["report-bug", "close"]);
const BUG_REPORT_URL =
  "https://discuss.eroscripts.com/t/fapland-party-edition-public-beta-release-feedback-wanted-handy-integration-update-v0-1-28/308265/";

type OverallHighscore = {
  score: number;
  localCheatMode: boolean;
  localAssisted: boolean;
  localAssistedSaveMode: "checkpoint" | "everywhere" | null;
};

type HomeData = {
  videos: string[];
  overallHighscore: OverallHighscore;
  cumLoadCount: number;
  installedRoundCount: number;
  skipRoundsCheck: boolean;
  currentLevel: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressionCheated: boolean;
};

const DEFAULT_HOME_DATA: HomeData = {
  videos: [],
  overallHighscore: {
    score: 0,
    localCheatMode: false,
    localAssisted: false,
    localAssistedSaveMode: null,
  },
  cumLoadCount: 0,
  installedRoundCount: 0,
  skipRoundsCheck: false,
  currentLevel: 1,
  currentLevelXp: 0,
  xpToNextLevel: 100,
  progressionCheated: false,
};

let pendingHomeDataLoad: Promise<HomeData> | null = null;

const getVideos = async (): Promise<string[]> => {
  try {
    return await db.resource.findBackgroundVideos(6);
  } catch (error) {
    console.error("Error fetching resources", error);
    return [];
  }
};

const getOverallHighscore = async (): Promise<OverallHighscore> => {
  try {
    const [localResult, cachedMatches] = await Promise.all([
      db.gameProfile.getLocalHighscore().catch(() => ({
        highscore: 0,
        highscoreCheatMode: false,
        highscoreAssisted: false,
        highscoreAssistedSaveMode: null,
      })),
      db.multiplayer.listMatchCache(100).catch(() => []),
    ]);

    const localScore = typeof localResult === "number" ? localResult : localResult.highscore;
    const localCheatMode = typeof localResult === "number" ? false : localResult.highscoreCheatMode;
    const localAssisted =
      typeof localResult === "number" ? false : (localResult.highscoreAssisted ?? false);
    const localAssistedSaveMode =
      typeof localResult === "number" ? null : (localResult.highscoreAssistedSaveMode ?? null);

    let maxRemote = 0;
    for (const match of cachedMatches) {
      const standings = parseStandingsJson(match.resultsJson);
      for (const row of standings) {
        if (row.finalScore > maxRemote) {
          maxRemote = row.finalScore;
        }
      }
    }

    const bestScore = Math.max(localScore, maxRemote);
    const isFromLocal = localScore >= maxRemote;
    return {
      score: bestScore,
      localCheatMode: isFromLocal ? localCheatMode : false,
      localAssisted: isFromLocal ? localAssisted : false,
      localAssistedSaveMode: isFromLocal ? localAssistedSaveMode : null,
    };
  } catch (error) {
    console.error("Error fetching overall highscore", error);
    return { score: 0, localCheatMode: false, localAssisted: false, localAssistedSaveMode: null };
  }
};

const loadHomeData = async (): Promise<HomeData> => {
  if (!pendingHomeDataLoad) {
    pendingHomeDataLoad = Promise.all([
      getVideos(),
      getOverallHighscore(),
      db.singlePlayerHistory.getCumLoadCount().catch(() => 0),
      db.round.countInstalled().catch(() => 0),
      trpc.store.get.query({ key: MULTIPLAYER_SKIP_ROUNDS_CHECK_KEY }),
      trpc.progression.getProfile
        .query({ mode: "effective" })
        .then((profile) => ({
          ...getLevelProgress(profile.totalXp),
          isCheated: profile.isCheated,
        }))
        .catch(() => ({ ...getLevelProgress(0), isCheated: false })),
    ])
      .then(
        ([
          videos,
          overallHighscore,
          cumLoadCount,
          installedRoundCount,
          rawSkipRoundsCheck,
          levelProgress,
        ]) => {
          const skipRoundsCheck =
            rawSkipRoundsCheck === true || rawSkipRoundsCheck === "true"
              ? true
              : rawSkipRoundsCheck === false || rawSkipRoundsCheck === "false"
                ? false
                : false;

          return {
            videos,
            overallHighscore,
            cumLoadCount,
            installedRoundCount,
            skipRoundsCheck,
            currentLevel: levelProgress.level,
            currentLevelXp: levelProgress.currentLevelXp,
            xpToNextLevel: levelProgress.xpToNextLevel,
            progressionCheated: levelProgress.isCheated,
          };
        }
      )
      .finally(() => {
        pendingHomeDataLoad = null;
      });
  }

  return pendingHomeDataLoad;
};

const Home = () => {
  useIdleScreenPerformance("home", { reduceEffects: false });
  const [homeData, setHomeData] = useState<HomeData>(DEFAULT_HOME_DATA);
  const [mainMenuThemeId, setMainMenuThemeId] = useState<MainMenuThemeId>(DEFAULT_MENU_THEME_ID);
  const [cheatModeEnabled, setCheatModeEnabled] = useState(DEFAULT_CHEAT_MODE_ENABLED);
  const navigate = useNavigate();
  const { t } = useLingui();
  const { connected, isConnecting, error, connectionKey } = useHandy();
  const appUpdate = useAppUpdate();
  const updateChannel = useUpdateChannel();
  const sfwModeEnabled = useSfwMode();
  const scopeRef = useRef<HTMLDivElement | null>(null);
  const [systemDetailsOpen, setSystemDetailsOpen] = useState(false);
  const scanStatuses = useHomeScanStatuses();

  const {
    videos,
    overallHighscore,
    cumLoadCount,
    installedRoundCount,
    skipRoundsCheck,
    currentLevel,
    currentLevelXp,
    xpToNextLevel,
    progressionCheated,
  } = homeData;
  const mainMenuTheme = useMemo(() => getMainMenuTheme(mainMenuThemeId), [mainMenuThemeId]);

  useEffect(() => {
    let cancelled = false;

    void loadHomeData()
      .then((data) => {
        if (cancelled) return;

        startTransition(() => {
          setHomeData(data);
        });
      })
      .catch((error) => {
        console.error("Failed to load home screen data", error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void trpc.store.get
      .query({ key: MENU_THEME_KEY })
      .then((value) => {
        if (cancelled) return;
        setMainMenuThemeId(normalizeMainMenuThemeId(value));
      })
      .catch((loadError) => {
        console.error("Failed to read main menu theme setting", loadError);
      });

    const handleThemeChange = (event: Event) => {
      setMainMenuThemeId(normalizeMainMenuThemeId((event as CustomEvent<unknown>).detail));
    };

    window.addEventListener(MENU_THEME_CHANGED_EVENT, handleThemeChange);

    return () => {
      cancelled = true;
      window.removeEventListener(MENU_THEME_CHANGED_EVENT, handleThemeChange);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void trpc.store.get
      .query({ key: CHEAT_MODE_ENABLED_KEY })
      .then((value) => {
        if (cancelled) return;
        setCheatModeEnabled(normalizeCheatModeEnabled(value));
      })
      .catch((loadError) => {
        console.error("Failed to read cheat mode setting", loadError);
      });

    const handleCheatModeChange = (event: Event) => {
      setCheatModeEnabled(normalizeCheatModeEnabled((event as CustomEvent<unknown>).detail));
    };

    window.addEventListener(CHEAT_MODE_ENABLED_EVENT, handleCheatModeChange);

    return () => {
      cancelled = true;
      window.removeEventListener(CHEAT_MODE_ENABLED_EVENT, handleCheatModeChange);
    };
  }, []);

  const options: MenuOption[] = useMemo(() => {
    const multiplayerBlockedByDisabledUpdates = updateChannel === null || updateChannel === "none";
    const multiplayerBlockedByUpdate =
      appUpdate.state.status === "update_available" ||
      appUpdate.state.multiplayerUpdateRequired === true;
    const multiplayerBlockedByRounds =
      !skipRoundsCheck && installedRoundCount < MULTIPLAYER_MINIMUM_ROUNDS;

    const nextOptions: MenuOption[] = [
      {
        id: "play",
        label: t`Play`,
        primary: true,
        submenu: [
          {
            id: "singleplayer",
            label: t`Single Player`,
            primary: true,
            action: () => navigate({ to: "/single-player-setup" }),
          },
          {
            id: "multiplayer",
            label: t`Multiplayer`,
            experimental: true,
            disabled:
              sfwModeEnabled ||
              multiplayerBlockedByDisabledUpdates ||
              multiplayerBlockedByUpdate ||
              multiplayerBlockedByRounds,
            subLabel: sfwModeEnabled
              ? t`Unavailable in Safe Mode`
              : multiplayerBlockedByDisabledUpdates
                ? t`Updates Disabled`
                : multiplayerBlockedByUpdate
                  ? t`Update Required`
                  : multiplayerBlockedByRounds
                    ? t`${MULTIPLAYER_MINIMUM_ROUNDS} Rounds Required`
                    : undefined,
            action: () => navigate({ to: "/multiplayer" }),
          },
          ...(multiplayerBlockedByRounds &&
          !sfwModeEnabled &&
          !multiplayerBlockedByDisabledUpdates &&
          !multiplayerBlockedByUpdate
            ? [
                {
                  id: "install-rounds-for-multiplayer",
                  label: t`Install Rounds`,
                  subLabel: t`${installedRoundCount}/${MULTIPLAYER_MINIMUM_ROUNDS} installed`,
                  action: () => navigate({ to: "/rounds", search: { open: "install-rounds" } }),
                },
              ]
            : []),
        ],
      },
      {
        id: "creation",
        label: t`Creation & Workshop`,
        submenu: [
          {
            id: "installedrounds",
            label: t`Installed Rounds`,
            action: () => navigate({ to: "/rounds" }),
          },
          {
            id: "converter",
            label: t`Round Converter`,
            action: () => navigate({ to: "/converter" }),
          },
          {
            id: "playlist-workshop",
            label: t`Playlist Workshop`,
            action: () => navigate({ to: "/playlist-workshop" }),
          },
          {
            id: "map-editor",
            label: t`Map Editor`,
            experimental: true,
            action: () => navigate({ to: "/map-editor" }),
          },
        ],
      },
      {
        id: "progression",
        label: t`Progression & Skill Tree`,
        action: () => navigate({ to: "/progression" }),
      },
      {
        id: "highscores",
        label: t`Highscores`,
        action: () => navigate({ to: "/highscores" }),
      },
      {
        id: "settings",
        label: t`Settings`,
        action: () => navigate({ to: "/settings" }),
      },
    ];

    if (appUpdate.state.status === "update_available") {
      nextOptions.push({
        id: "update",
        label: appUpdate.actionLabel,
        primary: true,
        badge: appUpdate.menuBadge,
        subLabel: appUpdate.state.latestVersion
          ? t`Installed v${appUpdate.state.currentVersion} -> Latest v${appUpdate.state.latestVersion}`
          : t`Installed v${appUpdate.state.currentVersion}`,
        statusTone: appUpdate.menuTone,
        action: () => {
          void appUpdate.triggerPrimaryAction();
        },
      });
    }

    nextOptions.push({
      id: "report-bug",
      label: t`Report Bug`,
      disabled: appUpdate.state.status === "update_available",
      subLabel:
        appUpdate.state.status === "update_available"
          ? t`Update first before reporting a bug`
          : undefined,
      action: () => {
        window.open(BUG_REPORT_URL, "_blank", "noopener,noreferrer");
      },
    });

    nextOptions.push({
      id: "close",
      label: t`Quit`,
      action: () => {
        void window.electronAPI.window.close();
      },
    });

    return nextOptions;
  }, [appUpdate, navigate, installedRoundCount, sfwModeEnabled, skipRoundsCheck, t, updateChannel]);

  const { selectedIndex, handleMouseEnter, handleClick, currentOptions, depth, goBack } =
    useMenuNavigation(options);

  const handleFullscreenToggle = async () => {
    try {
      await window.electronAPI.window.toggleFullscreen();
    } catch (error) {
      console.error("Failed to toggle fullscreen", error);
    }
  };

  const handyLabel = !connectionKey.trim()
    ? t`No Connection Key`
    : isConnecting
      ? t`Connecting`
      : connected
        ? t`Connected`
        : error
          ? t`Connection Error`
          : t`Disconnected`;
  const handyWarning = !connected && error ? error : null;

  // A missing update feed (dev / unofficial builds) is a configuration fact, not a failure the
  // player can act on, so it never surfaces as an alert.
  const updateFeedNotConfigured =
    appUpdate.state.status === "error" &&
    (appUpdate.state.errorMessage ?? "").toLowerCase().includes("not configured");

  const updateStateLabel =
    appUpdate.state.status === "checking"
      ? t`Checking`
      : appUpdate.state.status === "update_available"
        ? t`Update available`
        : appUpdate.state.status === "up_to_date"
          ? t`Up to date`
          : updateFeedNotConfigured
            ? t`Not configured`
            : appUpdate.state.status === "error"
              ? t`Check failed`
              : t`Not checked yet`;

  const systemIssues = useMemo<SystemIssue[]>(() => {
    const issues: SystemIssue[] = [];

    if (appUpdate.state.status === "update_available") {
      issues.push({
        id: "update",
        tone: "warning",
        title: appUpdate.state.latestVersion
          ? t`Update available: v${appUpdate.state.latestVersion}`
          : t`Update available`,
        actionLabel: t`Get update`,
        onSelect: () => {
          void appUpdate.triggerPrimaryAction();
        },
      });
    } else if (appUpdate.state.status === "error" && !updateFeedNotConfigured) {
      issues.push({
        id: "update-check",
        tone: "info",
        title: t`Couldn't check for updates`,
        actionLabel: t`Retry`,
        onSelect: () => {
          void appUpdate.triggerPrimaryAction();
        },
      });
    }

    if (connectionKey.trim() && !connected && !isConnecting) {
      issues.push({
        id: "handy",
        tone: "warning",
        title: t`TheHandy is disconnected`,
        detail: error ?? undefined,
        actionLabel: t`Connect`,
        onSelect: () => openGlobalHandyOverlay(),
      });
    }

    const library = scanStatuses.library;
    if (library?.state === "running") {
      const total = library.stats.totalSidecars;
      const processed =
        library.stats.installed +
        library.stats.updated +
        library.stats.skipped +
        library.stats.failed +
        library.stats.sidecarsSeen;
      const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : null;
      issues.push({
        id: "library-running",
        tone: "info",
        title: percent === null ? t`Importing library…` : t`Importing library… ${percent}%`,
        actionLabel: t`View`,
        onSelect: () => void navigate({ to: "/rounds" }),
      });
    } else if (library?.state === "error") {
      issues.push({
        id: "library-error",
        tone: "warning",
        title: t`Library scan failed`,
        detail: library.lastMessage ?? undefined,
        actionLabel: t`View`,
        onSelect: () => void navigate({ to: "/rounds" }),
      });
    } else if (library && library.state !== "idle" && library.stats.failed > 0) {
      const failed = library.stats.failed;
      // Say which item failed and why; the count alone left players guessing which file it was.
      const firstError = library.lastErrors[0];
      const firstSource = firstError?.source.split(/[\\/]/).filter(Boolean).pop() ?? "";
      issues.push({
        id: "library-failed",
        tone: "warning",
        title: t`${failed} items failed to import`,
        detail: firstError
          ? failed > 1
            ? t`${firstSource}: ${firstError.reason} (and ${failed - 1} more)`
            : t`${firstSource}: ${firstError.reason}`
          : undefined,
        actionLabel: t`View`,
        onSelect: () => void navigate({ to: "/rounds" }),
      });
    }

    const webVideo = scanStatuses.webVideo;
    if (
      webVideo &&
      (webVideo.state === "done" || webVideo.state === "error") &&
      webVideo.failedCount > 0
    ) {
      const failed = webVideo.failedCount;
      issues.push({
        id: "web-video-failed",
        tone: "warning",
        title: t`${failed} web videos not cached`,
        actionLabel: t`Settings`,
        onSelect: () =>
          void navigate({ to: "/settings", search: { focus: "website-video-cache" } }),
      });
    }

    return issues;
  }, [
    appUpdate,
    connected,
    connectionKey,
    error,
    isConnecting,
    navigate,
    scanStatuses,
    t,
    updateFeedNotConfigured,
  ]);

  useEffect(() => {
    let cancelled = false;
    void trpc.store.get
      .query({ key: FIRST_START_COMPLETED_KEY })
      .then((value) => {
        if (cancelled || value === true) return;
        void navigate({ to: "/first-start", search: { returnTo: "menu" } });
      })
      .catch((loadError) => {
        console.error("Failed to read first-start workflow state", loadError);
      });

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  // Construct options for rendering by appending "Back" if not at root
  const renderOptions = useMemo(() => {
    const list = [...currentOptions];
    if (depth > 0) {
      list.push({
        id: "back",
        label: t`Back`,
        action: goBack,
      });
    }
    return list;
  }, [currentOptions, depth, goBack, t]);

  // Keep the original indices so hover/click/selection still map onto useMenuNavigation,
  // while utility actions (Report Bug / Close) render as a compact secondary row.
  const indexedOptions = useMemo(
    () => renderOptions.map((option, index) => ({ option, index })),
    [renderOptions]
  );
  const secondaryOptions = useMemo(
    () => indexedOptions.filter(({ option }) => SECONDARY_MENU_OPTION_IDS.has(option.id)),
    [indexedOptions]
  );

  useControllerSurface({
    id: "home-route",
    scopeRef,
    priority: 10,
    initialFocusId: renderOptions[0] ? `home-option-${renderOptions[0].id}` : undefined,
    onBack:
      depth > 0
        ? () => {
            goBack();
            return true;
          }
        : undefined,
  });

  return (
    <div
      ref={scopeRef}
      data-testid="home-route"
      data-main-menu-theme={mainMenuTheme.id}
      className="relative h-screen select-none overflow-x-hidden overflow-y-auto"
      style={mainMenuTheme.cssVars as CSSProperties}
    >
      <AnimatedBackground videoUris={videos} quality="light" />
      <CrashRecoveryPrompt hideNames={sfwModeEnabled} />

      {/* The page scrolls when the window is too short. Below 700px height the score block and
          footer join the normal flow (and the title shrinks) so nothing overlaps or is cut off;
          at normal heights everything is centered/pinned exactly as before. */}
      <div className="relative flex min-h-full flex-col items-center justify-center [@media(max-height:700px)]:justify-start">
        <HighscoreDisplay
          score={overallHighscore.score}
          cheatMode={overallHighscore.localCheatMode}
          assisted={overallHighscore.localAssisted}
          assistedSaveMode={overallHighscore.localAssistedSaveMode}
          cumLoadCount={cumLoadCount}
          hideCumLoadCount={sfwModeEnabled}
          level={currentLevel}
          currentLevelXp={currentLevelXp}
          xpToNextLevel={xpToNextLevel}
          progressionCheated={progressionCheated}
        />

        <main className="parallax-ui z-10 flex flex-col items-center w-full max-w-lg px-6 text-center">
          {/* ── Game Title ── */}
          <div
            className="relative h-32 mb-10 w-full flex justify-center animate-entrance-fade [@media(max-height:700px)]:mb-4 [@media(max-height:700px)]:h-28"
            style={{ animationDuration: "1.2s" }}
          >
            <div
              className="absolute top-0 flex flex-col items-center transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{
                transform: depth > 0 ? "scale(0.85) translateY(-10px)" : "scale(1) translateY(0)",
                opacity: depth > 0 ? 0.6 : 1,
              }}
            >
              {/* Eyebrow */}
              <p
                className="text-[0.65rem] sm:text-xs font-[family-name:var(--font-jetbrains-mono)] tracking-[0.6em] uppercase mb-3 animate-entrance [@media(max-height:700px)]:mb-2"
                style={{ animationDelay: "0.1s", color: "var(--main-menu-eyebrow)" }}
              >
                {sfwModeEnabled ? t`Safe Mode` : t`Party Edition`}
              </p>

              {/* Main title with animated shimmer gradient */}
              {/* Two stacked copies: the bottom one is static and carries the big glow filter
                  (rasterised once), the top one shimmers on its own layer without a filter.
                  Re-blurring the glow on every shimmer frame was the home screen's most
                  expensive paint. */}
              <h1
                className="relative text-7xl sm:text-8xl md:text-[5.25rem] font-black tracking-tighter leading-none cursor-default animate-title-flicker [@media(max-height:700px)]:text-6xl!"
                data-testid="home-title"
              >
                <span
                  aria-hidden="true"
                  className="block"
                  data-testid="home-title-glow"
                  style={{
                    backgroundImage: "var(--main-menu-title-gradient)",
                    backgroundClip: "text",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    filter: "var(--main-menu-title-shadow)",
                    backgroundSize: "200% auto",
                  }}
                >
                  {abbreviateNsfwText("FAP LAND", sfwModeEnabled)}
                </span>
                <span
                  className="absolute inset-0 block animate-title-shimmer"
                  style={{
                    backgroundImage: "var(--main-menu-title-gradient)",
                    backgroundClip: "text",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                  }}
                >
                  {/* Safe Mode keeps the (abbreviated) brand; the eyebrow says which mode is on. */}
                  {abbreviateNsfwText("FAP LAND", sfwModeEnabled)}
                </span>
              </h1>

              {/* Decorative divider */}
              <div
                className="mt-4 mx-auto animate-entrance"
                style={{
                  width: "120px",
                  height: "2px",
                  background: "var(--main-menu-divider)",
                  animationDelay: "0.3s",
                }}
              />
            </div>
          </div>

          {cheatModeEnabled && (
            <div
              className="mb-6 w-full animate-entrance rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-2.5 text-center"
              style={{ animationDelay: "0.4s", animationDuration: "0.4s" }}
              data-testid="cheat-mode-warning"
            >
              <p className="text-xs font-semibold text-amber-100">
                <Trans>Cheat mode is active — level progression is paused.</Trans>
              </p>
            </div>
          )}

          {/* ── Menu Options ── */}
          <div className="relative w-full">
            <div
              key={`menu-depth-${depth}`}
              className="flex flex-col gap-2 w-full animate-entrance"
              style={{ animationDuration: "0.4s" }}
            >
              {indexedOptions
                .filter(({ option }) => !SECONDARY_MENU_OPTION_IDS.has(option.id))
                .map(({ option: opt, index }) => (
                  <div
                    key={opt.id}
                    className="animate-entrance"
                    style={{ animationDelay: `${0.1 + index * 0.05}s`, animationDuration: "0.3s" }}
                  >
                    <MenuButton
                      label={opt.label}
                      primary={opt.primary}
                      experimental={opt.experimental}
                      badge={opt.badge}
                      subLabel={opt.subLabel}
                      statusTone={opt.statusTone}
                      disabled={opt.disabled}
                      selected={selectedIndex === index}
                      onHover={() => handleMouseEnter(index)}
                      onClick={() => handleClick(index)}
                      controllerFocusId={`home-option-${opt.id}`}
                      controllerInitial={index === 0}
                      controllerBack={opt.id === "back"}
                    />
                  </div>
                ))}
              {secondaryOptions.length > 0 && (
                <div
                  className="mt-3 flex w-full justify-center gap-2 animate-entrance"
                  style={{ animationDelay: "0.45s", animationDuration: "0.3s" }}
                >
                  {secondaryOptions.map(({ option: opt, index }) => (
                    <div key={opt.id} className="min-w-[8.5rem]">
                      <MenuButton
                        size="compact"
                        label={opt.label}
                        subLabel={opt.subLabel}
                        disabled={opt.disabled}
                        selected={selectedIndex === index}
                        onHover={() => handleMouseEnter(index)}
                        onClick={() => handleClick(index)}
                        controllerFocusId={`home-option-${opt.id}`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </main>

        <div className="absolute inset-x-6 bottom-6 z-10 flex items-end justify-between gap-4 [@media(max-height:700px)]:static [@media(max-height:700px)]:mt-auto [@media(max-height:700px)]:w-full [@media(max-height:700px)]:px-6 [@media(max-height:700px)]:pb-4 [@media(max-height:700px)]:pt-6">
          <div className="flex items-center gap-2 font-[family-name:var(--font-jetbrains-mono)] text-[10px] uppercase tracking-[0.1em] text-zinc-500 transition-colors">
            <button
              type="button"
              onClick={() => {
                openGlobalCommandPalette();
              }}
              className="transition-colors hover:text-zinc-300"
              data-controller-focus-id="home-command-palette"
            >
              <span>
                <Trans>Command</Trans>
              </span>{" "}
              <span className="text-zinc-600">Ctrl/Cmd+K</span>
            </button>
            <span className="text-zinc-700">·</span>
            <button
              type="button"
              onClick={() => {
                openGlobalHandyOverlay();
              }}
              className="transition-colors hover:text-zinc-300"
              data-controller-focus-id="home-handy"
            >
              <Trans>Handy</Trans>
            </button>
            <span className="text-zinc-700">·</span>
            <button
              type="button"
              onClick={() => {
                openGlobalMusicOverlay();
              }}
              className="transition-colors hover:text-zinc-300"
              data-controller-focus-id="home-music"
            >
              <Trans>Music</Trans>
            </button>
            <span className="text-zinc-700">·</span>
            <button
              type="button"
              onClick={() => {
                void handleFullscreenToggle();
              }}
              className="transition-colors hover:text-zinc-300"
              data-controller-focus-id="home-fullscreen"
            >
              F11
            </button>
          </div>

          {/* Anchor for the notices and the details popover; typography lives on the inner row so
              the overlays keep their own styles. */}
          <div className="relative">
            {systemIssues.length > 0 && !systemDetailsOpen && (
              <aside
                className="absolute bottom-full right-0 z-10 mb-6 hidden w-72 flex-col gap-1.5 animate-entrance-fade lg:flex"
                style={{ animationDelay: "0.8s", animationDuration: "0.8s" }}
                aria-label={t`System notices`}
                data-testid="home-system-issues"
              >
                {systemIssues.map((issue) => (
                  <SystemIssueRow key={issue.id} issue={issue} />
                ))}
              </aside>
            )}

            {systemDetailsOpen && (
              <div
                id="home-system-details"
                className="absolute bottom-full right-0 z-30 mb-4 w-80 max-w-[calc(100vw-3rem)] rounded-xl border p-3 shadow-2xl backdrop-blur-xl animate-entrance"
                style={{
                  background: "var(--main-menu-system-panel-bg)",
                  borderColor: "var(--main-menu-system-panel-border)",
                  animationDuration: "0.2s",
                }}
                role="region"
                aria-label={t`System details`}
                data-testid="home-system-details"
              >
                {systemIssues.length > 0 && (
                  <div className="mb-2 flex flex-col gap-1.5">
                    {systemIssues.map((issue) => (
                      <SystemIssueRow key={issue.id} issue={issue} />
                    ))}
                  </div>
                )}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 px-1 text-xs">
                  <dt className="text-zinc-500">
                    <Trans>Version</Trans>
                  </dt>
                  <dd className="text-zinc-200">
                    v{import.meta.env.VITE_APP_VERSION}{" "}
                    <span className="text-zinc-500">
                      · <Trans>Early Access</Trans>
                    </span>
                  </dd>
                  <dt className="text-zinc-500">
                    <Trans>TheHandy</Trans>
                  </dt>
                  <dd className="text-zinc-200">
                    {handyLabel}
                    {handyWarning && (
                      <div className="text-[11px] text-zinc-500">{handyWarning}</div>
                    )}
                  </dd>
                  <dt className="text-zinc-500">
                    <Trans>Updates</Trans>
                  </dt>
                  <dd className="text-zinc-200">
                    {updateStateLabel}
                    {appUpdate.state.latestVersion && appUpdate.state.status !== "up_to_date" && (
                      <span className="text-zinc-500"> · v{appUpdate.state.latestVersion}</span>
                    )}
                    {updateFeedNotConfigured ? (
                      <div className="text-[11px] text-zinc-500">
                        {t`Update checks aren't set up for this build.`}
                      </div>
                    ) : null}
                  </dd>
                </dl>
                <div className="mt-2 space-y-1.5 empty:hidden">
                  <LibraryStatusPoller />
                  <PhashScanStatusPoller />
                  <WebsiteVideoScanStatusPoller />
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 font-[family-name:var(--font-jetbrains-mono)] text-[10px] uppercase tracking-[0.1em] text-zinc-500">
              <span className="normal-case">v{import.meta.env.VITE_APP_VERSION}</span>
              <span className="text-zinc-700">·</span>
              <button
                type="button"
                onClick={() => setSystemDetailsOpen((open) => !open)}
                className="flex items-center gap-1.5 transition-colors hover:text-zinc-300"
                aria-expanded={systemDetailsOpen}
                aria-controls="home-system-details"
                data-controller-focus-id="home-system-status"
              >
                {systemIssues.length > 0 && (
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      systemIssues.some((issue) => issue.tone === "warning")
                        ? "bg-amber-300"
                        : "bg-sky-300"
                    }`}
                    aria-hidden="true"
                  />
                )}
                <Trans>System details</Trans>
                <span aria-hidden="true">{systemDetailsOpen ? "▾" : "▴"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const Route = createFileRoute("/")({
  component: Home,
});

function HighscoreDisplay({
  score,
  cheatMode,
  assisted,
  assistedSaveMode,
  cumLoadCount,
  hideCumLoadCount,
  level,
  currentLevelXp,
  xpToNextLevel,
  progressionCheated,
}: {
  score: number;
  cheatMode?: boolean;
  assisted?: boolean;
  assistedSaveMode?: "checkpoint" | "everywhere" | null;
  cumLoadCount: number;
  hideCumLoadCount?: boolean;
  level: number;
  currentLevelXp: number;
  xpToNextLevel: number;
  progressionCheated?: boolean;
}) {
  const { t } = useLingui();
  const [displayScore, setDisplayScore] = useState(0);

  useEffect(() => {
    if (score === 0) return;

    let startTimestamp: number | null = null;
    const duration = 1500;

    const step = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / duration, 1);

      const easing = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);

      setDisplayScore(Math.floor(easing * score));

      if (progress < 1) {
        window.requestAnimationFrame(step);
      }
    };

    window.requestAnimationFrame(step);
  }, [score]);

  const levelProgressPercent = Math.min(100, (currentLevelXp / xpToNextLevel) * 100);

  return (
    <div
      className="absolute top-6 left-6 z-20 animate-entrance-fade [@media(max-height:700px)]:static [@media(max-height:700px)]:self-start [@media(max-height:700px)]:px-6 [@media(max-height:700px)]:pt-4 [@media(max-height:700px)]:pb-2"
      style={{ animationDelay: "0.5s", animationDuration: "1s" }}
    >
      <div
        className="flex flex-col items-start gap-0.5"
        title={
          cheatMode
            ? t`This highscore was achieved with cheat mode active`
            : assisted
              ? getAssistedTooltip(assistedSaveMode)
              : undefined
        }
      >
        <p className="font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.18em] text-zinc-500">
          <Trans>Best</Trans>
        </p>
        <div className="flex items-center gap-1.5">
          <span className="font-[family-name:var(--font-jetbrains-mono)] text-sm font-semibold tabular-nums text-zinc-300">
            {displayScore.toLocaleString()}
          </span>
          <ScoreFlagChips
            cheatMode={cheatMode}
            assisted={assisted}
            assistedSaveMode={assistedSaveMode}
          />
        </div>
        {!hideCumLoadCount && cumLoadCount > 0 && (
          <p className="font-[family-name:var(--font-jetbrains-mono)] text-[9px] tracking-wide text-zinc-500">
            {t`Cum loads: ${cumLoadCount.toLocaleString()}`}
          </p>
        )}
        <div className="mt-3 w-56">
          <div className="mb-1.5 flex items-center gap-2 whitespace-nowrap font-[family-name:var(--font-jetbrains-mono)] text-[10px] uppercase tracking-[0.08em]">
            <span className="font-semibold text-violet-200">
              <Trans>Level {level}</Trans>
            </span>
            {progressionCheated && (
              <span
                className="rounded border border-amber-400/40 bg-amber-500/10 px-1.5 py-px text-[9px] font-medium text-amber-200"
                title={t`Progression includes cheat-mode XP`}
              >
                {t`Cheated`}
              </span>
            )}
          </div>
          <div
            className="main-menu-level-track"
            role="progressbar"
            aria-label={t`Level ${level} progress`}
            aria-valuemin={0}
            aria-valuemax={xpToNextLevel}
            aria-valuenow={currentLevelXp}
          >
            <div className="main-menu-level-fill" style={{ width: `${levelProgressPercent}%` }}>
              <span className="main-menu-level-spark" />
            </div>
          </div>
          <p className="mt-1 whitespace-nowrap font-[family-name:var(--font-jetbrains-mono)] text-[9px] tabular-nums tracking-[0.04em] text-zinc-500">
            {currentLevelXp.toLocaleString()} / {xpToNextLevel.toLocaleString()} XP
          </p>
        </div>
      </div>
    </div>
  );
}

type SystemIssue = {
  id: string;
  tone: "warning" | "info";
  title: string;
  detail?: string;
  actionLabel: string;
  onSelect: () => void;
};

type HomeScanStatuses = {
  library: InstallScanStatus | null;
  webVideo: WebsiteVideoScanStatus | null;
};

/**
 * Lightweight poll of background scan state so the home screen can surface only the
 * results a player might act on (running imports, failures) instead of full status cards.
 */
function useHomeScanStatuses(): HomeScanStatuses {
  const [statuses, setStatuses] = useState<HomeScanStatuses>({ library: null, webVideo: null });

  useEffect(() => {
    let mounted = true;
    let timeout: number | null = null;

    const poll = async () => {
      let nextLibrary: InstallScanStatus | null = null;
      let nextWebVideo: WebsiteVideoScanStatus | null = null;
      if (!document.hidden) {
        const [library, webVideo] = await Promise.all([
          Promise.resolve()
            .then(() => db.install.getScanStatus())
            .catch(() => null),
          Promise.resolve()
            .then(() => db.webVideoCache.getScanStatus())
            .catch(() => null),
        ]);
        nextLibrary = library;
        nextWebVideo = webVideo;
        if (!mounted) return;
        setStatuses((previous) =>
          previous.library === library && previous.webVideo === webVideo
            ? previous
            : { library, webVideo }
        );
      }
      if (!mounted) return;
      const running = nextLibrary?.state === "running" || nextWebVideo?.state === "running";
      timeout = window.setTimeout(() => void poll(), running ? 3_000 : 15_000);
    };

    void poll();

    return () => {
      mounted = false;
      if (timeout) window.clearTimeout(timeout);
    };
  }, []);

  return statuses;
}

function SystemIssueRow({ issue }: { issue: SystemIssue }) {
  return (
    <button
      type="button"
      onClick={issue.onSelect}
      className="group flex w-full items-center gap-2.5 rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-left backdrop-blur-md transition-colors hover:border-white/20 hover:bg-black/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--main-menu-focus-ring)]"
      data-controller-focus-id={`home-system-issue-${issue.id}`}
      title={issue.detail}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
          issue.tone === "warning" ? "bg-amber-300" : "bg-sky-300"
        }`}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-zinc-200">{issue.title}</span>
        {issue.detail && (
          <span className="block truncate text-[11px] text-zinc-500">{issue.detail}</span>
        )}
      </span>
      <span className="shrink-0 text-[11px] font-medium text-zinc-400 transition-colors group-hover:text-zinc-100">
        {issue.actionLabel} →
      </span>
    </button>
  );
}
