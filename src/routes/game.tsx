import {
  clearRecovery,
  readRecovery,
  createRecoveryWriter,
  type RecoveryRun,
  type RoundRecovery,
} from "../game/crashRecovery";
import { msg } from "@lingui/core/macro";
import { i18n } from "../i18n";
import { drawPlaylistSources } from "../game/heroSources";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { GameScene } from "../components/game/GameScene";
import { PlaylistLaunchTransition } from "../components/game/PlaylistLaunchTransition";
import { BlockCommandPalette } from "../contexts/CommandPaletteGuardContext";
import {
  clearMapEditorTestSession,
  getMapEditorTestPlaylistId,
  getMapEditorTestOverride,
  setMapEditorTestSession,
} from "../features/map-editor/testSession";
import { createInitialGameState, isEndlessMode } from "../game/engine";
import { filterPerkIdsByGameplayCapabilities } from "../game/data/perks";
import { resolvePortableRoundRef, toGameConfigFromPlaylist } from "../game/playlistRuntime";
import type { PlaylistConfig } from "../game/playlistSchema";
import { getPlaylistLaunchProgress, PLAYLIST_LAUNCH_MIN_DURATION_MS } from "../game/playlistLaunch";
import { ZSinglePlayerRunSaveSnapshot, type SinglePlayerRunSaveSnapshot } from "../game/saveSchema";
import type { GameConfig, GameState } from "../game/types";
import {
  resolveSessionStartedAtMs,
  shouldClearSinglePlayerSaveOnCompletion,
} from "./gameSavePolicy";
import { isAssistedSaveMode } from "../game/saveMode";
import { describePlaylistBoard } from "../game/playlistStats";
import {
  ANTI_PERK_BEATBAR_ENABLED_KEY,
  DEFAULT_ANTI_PERK_BEATBAR_ENABLED,
  DEFAULT_GAMEPLAY_HAPTICS_PERKS_WITHOUT_DEVICE,
  DEFAULT_HAPTICS_DISCONNECTED_STATUS_VISIBLE,
  GAMEPLAY_HAPTICS_PERKS_WITHOUT_DEVICE_KEY,
  HAPTICS_DISCONNECTED_STATUS_VISIBLE_KEY,
  DEFAULT_ROUND_PROGRESS_BAR_ALWAYS_VISIBLE,
  ROUND_PROGRESS_BAR_ALWAYS_VISIBLE_KEY,
  normalizeAntiPerkBeatbarEnabled,
  normalizeGameplayHapticsPerksWithoutDevice,
  normalizeHapticsDisconnectedStatusVisible,
  normalizeRoundProgressBarAlwaysVisible,
} from "../constants/roundVideoOverlaySettings";
import { db, type InstalledRound } from "../services/db";
import { playlists } from "../services/playlists";
import { trpc } from "../services/trpc";
import { getInstalledRoundRuntimeCatalogCached } from "../services/installedRoundsCache";
import { isGameDevelopmentMode } from "../utils/devFeatures";
import { useGlobalMusic } from "../hooks/useGlobalMusic";
import {
  CHEAT_MODE_ENABLED_KEY,
  DEFAULT_CHEAT_MODE_ENABLED,
  normalizeCheatModeEnabled,
} from "../constants/experimentalFeatures";
import { buildProgressionModifiers } from "../game/progression";
import { progression } from "../services/progression";
import { DEFAULT_INTERMEDIARY_LOADING_PROMPT } from "../constants/booruSettings";
import { useHandy } from "../contexts/HandyContext";
import { useGameplayTelemetrySession } from "../hooks/useGameplayTelemetrySession";
import { formatDurationLabel, getRoundDurationSec } from "../utils/duration";
import {
  DEFAULT_MOANING_ENABLED,
  MOANING_ENABLED_KEY,
  MOANING_QUEUE_KEY,
  MOANING_MUTED_TAGS_KEY,
  playableVoices,
  normalizeMoaningQueue,
} from "../constants/moaningSettings";

const INTERMEDIARY_LOADING_PROMPT_KEY = "game.intermediary.loadingPrompt";
const INTERMEDIARY_LOADING_DURATION_KEY = "game.intermediary.loadingDurationSec";
const INTERMEDIARY_RETURN_PAUSE_KEY = "game.intermediary.returnPauseSec";
const APPLY_PERK_DIRECTLY_KEY = "game.singleplayer.applyPerkDirectly";
const DEFAULT_INTERMEDIARY_LOADING_DURATION_SEC = 5;
const DEFAULT_INTERMEDIARY_RETURN_PAUSE_SEC = 4;
const DEFAULT_APPLY_PERK_DIRECTLY = true;
const PLAYLIST_LAUNCH_FINISH_DURATION_MS = 650;
const PLAYLIST_LAUNCH_MAX_AGE_MS = 60_000;
const ECONOMY_STORE_KEYS = {
  moneyPerCompletedRound: "game.economy.moneyPerCompletedRound",
  startingScore: "game.economy.startingScore",
  scorePerCompletedRound: "game.economy.scorePerCompletedRound",
  scorePerIntermediary: "game.economy.scorePerIntermediary",
  scorePerActiveAntiPerk: "game.economy.scorePerActiveAntiPerk",
} as const;

function estimatePlaylistDurationSec(
  config: PlaylistConfig,
  installedRounds: InstalledRound[]
): number | null {
  if (config.boardConfig.mode === "endless") return null;

  if (config.boardConfig.mode === "linear") {
    const safePointIndices = new Set(config.boardConfig.safePointIndices);
    let orderedRoundIndex = 0;
    let totalDurationSec = 0;

    for (let fieldIndex = 1; fieldIndex <= config.boardConfig.totalIndices; fieldIndex += 1) {
      if (safePointIndices.has(fieldIndex)) continue;
      const explicitRoundRef = config.boardConfig.normalRoundRefsByIndex[String(fieldIndex)];
      const roundRef = explicitRoundRef ?? config.boardConfig.normalRoundOrder[orderedRoundIndex];
      if (!explicitRoundRef) orderedRoundIndex += 1;
      if (!roundRef) continue;
      const round = resolvePortableRoundRef(roundRef, installedRounds);
      if (round) totalDurationSec += getRoundDurationSec(round);
    }

    return totalDurationSec;
  }

  return config.boardConfig.nodes.reduce((totalDurationSec, node) => {
    if (!node.roundRef) return totalDurationSec;
    const round = resolvePortableRoundRef(node.roundRef, installedRounds);
    return round ? totalDurationSec + getRoundDurationSec(round) : totalDurationSec;
  }, 0);
}

const GameSearchSchema = z.object({
  playlistId: z.string().min(1).optional(),
  workshopTest: z.boolean().optional(),
  launchNonce: z.coerce.number().int().nonnegative().optional(),
  recoverAt: z.coerce.number().int().positive().optional(),
  resume: z.coerce.boolean().optional(),
  levelBypass: z.coerce.boolean().optional(),
});

const getInitialHighscore = async (): Promise<{
  highscore: number;
  highscoreCheatMode: boolean;
  highscoreAssisted: boolean;
  highscoreAssistedSaveMode: "checkpoint" | "everywhere" | null;
}> => {
  try {
    const result = await db.gameProfile.getLocalHighscore();
    return {
      highscore: Math.max(0, Math.floor(result.highscore)),
      highscoreCheatMode: result.highscoreCheatMode ?? false,
      highscoreAssisted: result.highscoreAssisted ?? false,
      highscoreAssistedSaveMode: result.highscoreAssistedSaveMode ?? null,
    };
  } catch (error) {
    console.warn("Failed to read highscore from DB", error);
    return {
      highscore: 0,
      highscoreCheatMode: false,
      highscoreAssisted: false,
      highscoreAssistedSaveMode: null,
    };
  }
};

const toSafeNumber = (value: unknown): number | undefined => {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(0, Math.floor(num));
};

const getEconomyOverrides = async (): Promise<Partial<GameConfig["economy"]>> => {
  try {
    const entries = await Promise.all(
      Object.entries(ECONOMY_STORE_KEYS).map(async ([name, key]) => {
        const value = await trpc.store.get.query({ key });
        return [name, toSafeNumber(value)] as const;
      })
    );

    return entries.reduce<Partial<GameConfig["economy"]>>((acc, [name, value]) => {
      if (typeof value === "number") {
        acc[name as keyof GameConfig["economy"]] = value;
      }
      return acc;
    }, {});
  } catch (error) {
    console.warn("Failed to read economy overrides from store", error);
    return {};
  }
};

const getInstalledRounds = async (): Promise<InstalledRound[]> => {
  try {
    return (await getInstalledRoundRuntimeCatalogCached(
      false,
      true
    )) as unknown as InstalledRound[];
  } catch (error) {
    console.error("Failed to fetch installed round runtime catalog for game board", error);
    return [];
  }
};

const getIntermediaryLoadingPrompt = async (): Promise<string> => {
  try {
    const stored = await trpc.store.get.query({ key: INTERMEDIARY_LOADING_PROMPT_KEY });
    if (typeof stored !== "string") return DEFAULT_INTERMEDIARY_LOADING_PROMPT;
    const trimmed = stored.trim();
    return trimmed.length > 0 ? trimmed : DEFAULT_INTERMEDIARY_LOADING_PROMPT;
  } catch (error) {
    console.warn("Failed to read intermediary loading prompt from store", error);
    return DEFAULT_INTERMEDIARY_LOADING_PROMPT;
  }
};

const getIntermediaryLoadingDurationSec = async (): Promise<number> => {
  try {
    const stored = await trpc.store.get.query({ key: INTERMEDIARY_LOADING_DURATION_KEY });
    const parsed = typeof stored === "number" ? stored : Number(stored);
    if (!Number.isFinite(parsed)) return DEFAULT_INTERMEDIARY_LOADING_DURATION_SEC;
    return Math.max(1, Math.min(60, Math.floor(parsed)));
  } catch (error) {
    console.warn("Failed to read intermediary loading duration from store", error);
    return DEFAULT_INTERMEDIARY_LOADING_DURATION_SEC;
  }
};

const getIntermediaryReturnPauseSec = async (): Promise<number> => {
  try {
    const stored = await trpc.store.get.query({ key: INTERMEDIARY_RETURN_PAUSE_KEY });
    const parsed = typeof stored === "number" ? stored : Number(stored);
    if (!Number.isFinite(parsed)) return DEFAULT_INTERMEDIARY_RETURN_PAUSE_SEC;
    return Math.max(0, Math.min(60, Math.floor(parsed)));
  } catch (error) {
    console.warn("Failed to read intermediary return pause from store", error);
    return DEFAULT_INTERMEDIARY_RETURN_PAUSE_SEC;
  }
};

const getRoundProgressBarAlwaysVisible = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: ROUND_PROGRESS_BAR_ALWAYS_VISIBLE_KEY });
    return normalizeRoundProgressBarAlwaysVisible(stored);
  } catch (error) {
    console.warn("Failed to read round progress bar visibility from store", error);
    return DEFAULT_ROUND_PROGRESS_BAR_ALWAYS_VISIBLE;
  }
};

const getAntiPerkBeatbarEnabled = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: ANTI_PERK_BEATBAR_ENABLED_KEY });
    return normalizeAntiPerkBeatbarEnabled(stored);
  } catch (error) {
    console.warn("Failed to read anti-perk beatbar visibility from store", error);
    return DEFAULT_ANTI_PERK_BEATBAR_ENABLED;
  }
};

const getHapticsDisconnectedStatusVisible = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: HAPTICS_DISCONNECTED_STATUS_VISIBLE_KEY });
    return normalizeHapticsDisconnectedStatusVisible(stored);
  } catch (error) {
    console.warn("Failed to read haptics disconnected status visibility from store", error);
    return DEFAULT_HAPTICS_DISCONNECTED_STATUS_VISIBLE;
  }
};

const getGameplayHapticsPerksWithoutDevice = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: GAMEPLAY_HAPTICS_PERKS_WITHOUT_DEVICE_KEY });
    return normalizeGameplayHapticsPerksWithoutDevice(stored);
  } catch (error) {
    console.warn("Failed to read haptics anti-perk capability setting from store", error);
    return DEFAULT_GAMEPLAY_HAPTICS_PERKS_WITHOUT_DEVICE;
  }
};

const getCheatModeEnabled = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: CHEAT_MODE_ENABLED_KEY });
    return normalizeCheatModeEnabled(stored);
  } catch (error) {
    console.warn("Failed to read cheat mode from store", error);
    return DEFAULT_CHEAT_MODE_ENABLED;
  }
};

const getApplyPerkDirectly = async (): Promise<boolean> => {
  try {
    const stored = await trpc.store.get.query({ key: APPLY_PERK_DIRECTLY_KEY });
    if (stored === true || stored === "true") return true;
    if (stored === false || stored === "false") return false;
    return DEFAULT_APPLY_PERK_DIRECTLY;
  } catch (error) {
    console.warn("Failed to read apply perk directly from store", error);
    return DEFAULT_APPLY_PERK_DIRECTLY;
  }
};

const getMoaningAvailability = async (): Promise<boolean> => {
  try {
    const [rawEnabled, rawQueue, muted] = await Promise.all([
      trpc.store.get.query({ key: MOANING_ENABLED_KEY }),
      trpc.store.get.query({ key: MOANING_QUEUE_KEY }),
      trpc.store.get.query({ key: MOANING_MUTED_TAGS_KEY }),
    ]);
    const enabled = typeof rawEnabled === "boolean" ? rawEnabled : DEFAULT_MOANING_ENABLED;
    return enabled && playableVoices(normalizeMoaningQueue(rawQueue), muted).length > 0;
  } catch (error) {
    console.warn("Failed to read moaning availability from store", error);
    return false;
  }
};

function getCheckpointNodeId(state: GameState): string | null {
  const player = state.players[state.currentPlayerIndex];
  if (!player) return null;
  const field = state.config.board.find((entry) => entry.id === player.currentNodeId);
  return field?.kind === "safePoint" ? field.id : null;
}

function shouldAutosaveOnStateChange(
  previousState: GameState | null,
  nextState: GameState,
  saveMode: "none" | "checkpoint" | "everywhere"
): string | null {
  if (saveMode === "none") return null;
  if (nextState.sessionPhase === "completed") return null;
  const checkpointNodeId = getCheckpointNodeId(nextState);
  if (!checkpointNodeId) return null;
  if (!previousState) return null;

  const previousCheckpointNodeId = getCheckpointNodeId(previousState);
  const playerChangedNode =
    previousState.players[previousState.currentPlayerIndex]?.currentNodeId !==
    nextState.players[nextState.currentPlayerIndex]?.currentNodeId;
  const turnChanged = previousState.turn !== nextState.turn;
  const playerIndexChanged = previousState.currentPlayerIndex !== nextState.currentPlayerIndex;

  if (
    previousCheckpointNodeId === checkpointNodeId &&
    !playerChangedNode &&
    !turnChanged &&
    !playerIndexChanged
  ) {
    return null;
  }

  return checkpointNodeId;
}

export const Route = createFileRoute("/game")({
  validateSearch: (search) => GameSearchSchema.parse(search),
  loaderDeps: ({ search }) => ({
    playlistId: search.playlistId ?? null,
    workshopTest: search.workshopTest,
    launchNonce: search.launchNonce ?? null,
    recoverAt: search.recoverAt,
    resume: search.resume ?? false,
    levelBypass: search.levelBypass ?? false,
  }),
  loader: async ({ deps }) => {
    const [
      installedRounds,
      initialHighscoreResult,
      economyOverrides,
      intermediaryLoadingPrompt,
      intermediaryLoadingDurationSec,
      intermediaryReturnPauseSec,
      roundProgressBarAlwaysVisible,
      antiPerkBeatbarEnabled,
      hapticsDisconnectedStatusVisible,
      allowHapticsPerksWithoutDevice,
      cheatModeEnabled,
      initialApplyPerkDirectly,
      moaningAvailable,
      activePlaylist,
      progressionProfile,
    ] = await Promise.all([
      getInstalledRounds(),
      getInitialHighscore(),
      getEconomyOverrides(),
      getIntermediaryLoadingPrompt(),
      getIntermediaryLoadingDurationSec(),
      getIntermediaryReturnPauseSec(),
      getRoundProgressBarAlwaysVisible(),
      getAntiPerkBeatbarEnabled(),
      getHapticsDisconnectedStatusVisible(),
      getGameplayHapticsPerksWithoutDevice(),
      getCheatModeEnabled(),
      getApplyPerkDirectly(),
      getMoaningAvailability(),
      deps.playlistId ? playlists.getById(deps.playlistId) : playlists.getActive(),
      progression.getProfile(),
    ]);

    const recovery = deps.recoverAt ? readRecovery() : null;
    if (
      deps.recoverAt &&
      (!recovery ||
        recovery.savedAtMs !== deps.recoverAt ||
        recovery.playlistId !== deps.playlistId ||
        activePlaylist?.id !== recovery.playlistId ||
        !installedRounds.some((round) => round.id === recovery.position.clipId) ||
        (recovery.position.interruption &&
          !installedRounds.some((round) => round.id === recovery.position.interruption?.roundId)))
    ) {
      throw redirect({
        to: "/single-player-setup",
        search: {
          notice: i18n._(msg`Recovery expired or the playlist or video is unavailable.`),
        },
      });
    }
    if (!activePlaylist) {
      throw new Error("No playlist available.");
    }

    const mapEditorTestOverride = getMapEditorTestOverride(activePlaylist.id, deps.launchNonce);
    const effectivePlaylist = mapEditorTestOverride
      ? { ...activePlaylist, config: mapEditorTestOverride.config }
      : activePlaylist;

    const playedByPool = await playlists.getDistinctPlayedByPool(effectivePlaylist.id);
    let savedSnapshot: SinglePlayerRunSaveSnapshot | typeof recovery = recovery;
    let resumeRedirectNotice: string | null = null;

    if (!recovery && deps.resume && deps.playlistId) {
      const savedRun = await db.singlePlayerSaves.getByPlaylist(deps.playlistId).catch(() => null);
      if (!savedRun) {
        resumeRedirectNotice = "Saved run could not be resumed and was cleared.";
      } else {
        try {
          const parsedSnapshot = ZSinglePlayerRunSaveSnapshot.parse(
            typeof savedRun.snapshotJson === "string"
              ? JSON.parse(savedRun.snapshotJson)
              : savedRun.snapshotJson
          );
          if (parsedSnapshot.playlistId !== effectivePlaylist.id) {
            throw new Error("Saved run playlist mismatch.");
          }
          savedSnapshot = parsedSnapshot;
        } catch (error) {
          console.warn("Failed to validate saved single-player run", error);
          await db.singlePlayerSaves.deleteByPlaylist(deps.playlistId).catch(() => undefined);
          resumeRedirectNotice = "Saved run could not be resumed and was cleared.";
        }
      }
    }

    const historyKey = `playlist.sourceDraw.${effectivePlaylist.id}`;
    const board = effectivePlaylist.config.boardConfig;
    let sourceDraw;
    if (!savedSnapshot && board.mode === "linear" && board.heroSources) {
      let history;
      try {
        history = z
          .object({
            previous: z.array(z.string()),
            remaining: z.record(z.string(), z.array(z.string())),
          })
          .parse(JSON.parse(localStorage.getItem(historyKey) ?? "null"));
      } catch {
        // First run, unavailable storage or invalidated history.
      }
      try {
        sourceDraw = drawPlaylistSources(board, installedRounds, Math.random, history);
      } catch {
        throw redirect({
          to: "/single-player-setup",
          search: {
            notice: i18n._(
              msg`A source has no matching rounds. Check Sources in Playlist Workshop.`
            ),
          },
        });
      }
    }
    return {
      historyKey,
      sourceDraw,
      installedRounds,
      initialHighscore: initialHighscoreResult.highscore,
      initialHighscoreCheatMode: initialHighscoreResult.highscoreCheatMode,
      initialHighscoreAssisted: initialHighscoreResult.highscoreAssisted,
      initialHighscoreAssistedSaveMode: initialHighscoreResult.highscoreAssistedSaveMode,
      economyOverrides,
      intermediaryLoadingPrompt,
      intermediaryLoadingDurationSec,
      intermediaryReturnPauseSec,
      roundProgressBarAlwaysVisible,
      antiPerkBeatbarEnabled,
      hapticsDisconnectedStatusVisible,
      allowHapticsPerksWithoutDevice,
      cheatModeEnabled,
      initialApplyPerkDirectly,
      moaningAvailable,
      activePlaylist: effectivePlaylist,
      mapEditorTestRepair: mapEditorTestOverride?.repair ?? null,
      mapEditorTestStartNodeId: mapEditorTestOverride?.startNodeId ?? null,
      isMapEditorTestRun:
        deps.workshopTest || getMapEditorTestPlaylistId() === effectivePlaylist.id,
      progressionProfile,
      playedByPool,
      recovery,
      savedSnapshot,
      resumeRequested: deps.resume,
      resumeRedirectNotice,
    };
  },
  preloadStaleTime: 10_000,
  component: GameRoute,
});

function GameRoute() {
  const { t } = useLingui();
  const {
    historyKey,
    sourceDraw,
    installedRounds,
    initialHighscore,
    economyOverrides,
    intermediaryLoadingPrompt,
    intermediaryLoadingDurationSec,
    intermediaryReturnPauseSec,
    roundProgressBarAlwaysVisible,
    antiPerkBeatbarEnabled,
    hapticsDisconnectedStatusVisible,
    allowHapticsPerksWithoutDevice,
    cheatModeEnabled,
    initialApplyPerkDirectly,
    moaningAvailable,
    activePlaylist,
    progressionProfile,
    playedByPool,
    recovery,
    savedSnapshot,
    resumeRequested,
    resumeRedirectNotice,
    mapEditorTestRepair,
    mapEditorTestStartNodeId,
    isMapEditorTestRun,
  } = Route.useLoaderData();
  const navigate = useNavigate();
  const search = GameSearchSchema.parse(Route.useSearch());
  const [initialLaunchProgress] = useState(() =>
    typeof search.launchNonce === "number"
      ? getPlaylistLaunchProgress(Date.now() - search.launchNonce)
      : getPlaylistLaunchProgress(PLAYLIST_LAUNCH_MIN_DURATION_MS)
  );
  const hasNavigatedToResultRef = useRef(false);
  const [sessionStartedAtMs] = useState(() => resolveSessionStartedAtMs(savedSnapshot));
  const mapEditorTestPlaylistIdRef = useRef<string | null>(getMapEditorTestPlaylistId());
  const [progressionAwardSourceId] = useState(() => crypto.randomUUID());
  const runProgressionBlockReason =
    savedSnapshot?.progressionBlockReason ??
    (search.levelBypass ? "level_bypass" : isMapEditorTestRun ? "map_editor_test" : null);
  const [runDisabledSkillRanks] = useState(
    () => savedSnapshot?.disabledSkillRanks ?? progressionProfile.disabledSkillRanks
  );
  const [applyPerkDirectly, setApplyPerkDirectly] = useState(initialApplyPerkDirectly);
  const [boardReady, setBoardReady] = useState(false);
  const [launchProgress, setLaunchProgress] = useState(initialLaunchProgress);
  const launchFinishStartProgressRef = useRef(initialLaunchProgress);
  const [showLaunchTransition, setShowLaunchTransition] = useState(
    () =>
      typeof search.launchNonce === "number" &&
      Date.now() - search.launchNonce >= 0 &&
      Date.now() - search.launchNonce < PLAYLIST_LAUNCH_MAX_AGE_MS
  );
  const [saveNotification, setSaveNotification] = useState<{
    nonce: number;
    message: string;
  } | null>(null);
  const { connected: handyConnected } = useHandy();
  const {
    startTemporaryQueueOverride,
    stopTemporaryQueueOverride,
    pause: pauseGlobalMusic,
    play: playGlobalMusic,
    setCurrentTrack: setGlobalMusicTrack,
    setLoopMode: setGlobalMusicLoopMode,
  } = useGlobalMusic();

  const currentPlaylistSaveMode = activePlaylist.config.saveMode;
  const runSaveMode = savedSnapshot?.saveMode ?? currentPlaylistSaveMode;
  const scoringSaveMode = runSaveMode === "none" ? null : runSaveMode;
  const effectiveCheatMode = cheatModeEnabled;
  const effectiveAssisted = Boolean(scoringSaveMode) && isAssistedSaveMode(scoringSaveMode);
  const effectiveAssistedSaveMode = scoringSaveMode;
  const canPersistSinglePlayerSave = !isMapEditorTestRun && currentPlaylistSaveMode !== "none";
  const gameplayTelemetry = useGameplayTelemetrySession({
    enabled: !isMapEditorTestRun,
    mode: "single_player",
    sourceId: `single:${activePlaylist.id}:${sessionStartedAtMs}`,
    playlistId: activePlaylist.id,
    playlistName: activePlaylist.name,
    startedAtMs: sessionStartedAtMs,
    cheatModeActive: effectiveCheatMode,
    assistedActive: effectiveAssisted,
    assistedSaveMode: effectiveAssistedSaveMode,
  });

  const [baseConfig] = useState<GameConfig>(
    () =>
      savedSnapshot?.gameState.config ??
      toGameConfigFromPlaylist(activePlaylist.config, installedRounds, Math.random, sourceDraw)
  );
  useEffect(() => {
    if (!sourceDraw || isMapEditorTestRun) return;
    try {
      localStorage.setItem(historyKey, JSON.stringify(sourceDraw));
    } catch {
      // The current board still enforces exhaustion within this run.
    }
  }, [historyKey, sourceDraw, isMapEditorTestRun]);
  const config = useMemo(() => {
    const runtimeGraph =
      mapEditorTestStartNodeId &&
      baseConfig.runtimeGraph.nodeIndexById[mapEditorTestStartNodeId] !== undefined
        ? { ...baseConfig.runtimeGraph, startNodeId: mapEditorTestStartNodeId }
        : baseConfig.runtimeGraph;
    return {
      ...baseConfig,
      runtimeGraph,
      economy: {
        ...baseConfig.economy,
        ...economyOverrides,
      },
      perkPool: {
        enabledPerkIds: filterPerkIdsByGameplayCapabilities(baseConfig.perkPool.enabledPerkIds, {
          handyConnected,
          moaningAvailable,
          allowHapticsWithoutDevice: allowHapticsPerksWithoutDevice,
        }),
        enabledAntiPerkIds: filterPerkIdsByGameplayCapabilities(
          baseConfig.perkPool.enabledAntiPerkIds,
          {
            handyConnected,
            moaningAvailable,
            allowHapticsWithoutDevice: allowHapticsPerksWithoutDevice,
          }
        ),
      },
    };
  }, [
    baseConfig,
    allowHapticsPerksWithoutDevice,
    economyOverrides,
    handyConnected,
    mapEditorTestStartNodeId,
    moaningAvailable,
  ]);

  const initialState = useMemo(
    () =>
      savedSnapshot
        ? {
            ...savedSnapshot.gameState,
            config: {
              ...savedSnapshot.gameState.config,
              perkPool: config.perkPool,
            },
          }
        : createInitialGameState(config, {
            initialHighscore,
            playedRoundIdsByPool: playedByPool,
            progressionModifiers: buildProgressionModifiers(
              progressionProfile.skillRanks,
              new Set(progressionProfile.disabledSkillIds)
            ),
          }),
    [
      config,
      initialHighscore,
      playedByPool,
      progressionProfile.disabledSkillIds,
      progressionProfile.skillRanks,
      savedSnapshot,
    ]
  );

  const launchBoardSummary = useMemo(
    () => describePlaylistBoard(activePlaylist.config),
    [activePlaylist.config]
  );
  const launchDurationLabel = useMemo(() => {
    if (
      activePlaylist.config.boardConfig.mode === "linear" &&
      activePlaylist.config.boardConfig.heroSources?.length
    ) {
      const byId = new Map<string, InstalledRound>(
        installedRounds.map((round: InstalledRound) => [round.id, round])
      );
      return formatDurationLabel(
        baseConfig.board.reduce((sum, field) => {
          const round = field.fixedRoundId && byId.get(field.fixedRoundId);
          return round ? sum + getRoundDurationSec(round) : sum;
        }, 0)
      );
    }
    const durationSec = estimatePlaylistDurationSec(activePlaylist.config, installedRounds);
    return durationSec === null ? "Endless" : formatDurationLabel(durationSec);
  }, [activePlaylist.config, installedRounds, baseConfig]);

  useEffect(() => {
    if (!showLaunchTransition || !boardReady) return;

    const startedAt = performance.now();
    let rafId = 0;
    const finish = () => {
      const elapsed = performance.now() - startedAt;
      const progress = Math.min(1, elapsed / PLAYLIST_LAUNCH_FINISH_DURATION_MS);
      setLaunchProgress(
        launchFinishStartProgressRef.current + (1 - launchFinishStartProgressRef.current) * progress
      );
      if (progress >= 1) {
        setShowLaunchTransition(false);
        return;
      }
      rafId = window.requestAnimationFrame(finish);
    };
    rafId = window.requestAnimationFrame(finish);
    return () => window.cancelAnimationFrame(rafId);
  }, [boardReady, showLaunchTransition]);

  // Only the parts of the game state this route renders are kept in React state, so it does
  // not re-render (and re-render the board) for game updates it does not show.
  const [runtimeMusicState, setRuntimeMusicState] = useState(initialState.runtimeMusicState);
  const [hasActiveRound, setHasActiveRound] = useState(Boolean(initialState.activeRound));
  // Live game state from the board (its onStateChange only fires on game events).
  const liveStateGetterRef = useRef<(() => GameState) | null>(null);
  const latestStateRef = useRef<GameState>(initialState);
  const previousStateRef = useRef<GameState | null>(initialState);
  const lastAutosaveKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!resumeRequested || !resumeRedirectNotice) return;
    void navigate({
      to: "/single-player-setup",
      search: { notice: resumeRedirectNotice },
      replace: true,
    });
  }, [navigate, resumeRedirectNotice, resumeRequested]);

  useEffect(() => {
    const playlistMusic = config.playlistMusic;
    if (!playlistMusic || playlistMusic.tracks.length === 0) return;
    const overrideId = `playlist:${activePlaylist.id}:${sessionStartedAtMs}`;
    startTemporaryQueueOverride({
      id: overrideId,
      tracks: playlistMusic.tracks.map((track) => ({
        id: track.id,
        filePath: track.uri,
        name: track.name,
      })),
      loop: playlistMusic.loop,
    });
    return () => {
      stopTemporaryQueueOverride(overrideId);
    };
  }, [
    activePlaylist.id,
    config.playlistMusic,
    sessionStartedAtMs,
    startTemporaryQueueOverride,
    stopTemporaryQueueOverride,
  ]);

  useEffect(() => {
    const musicState = runtimeMusicState;
    const playlistMusic = config.playlistMusic;
    if (!playlistMusic || playlistMusic.tracks.length === 0) return;
    void setGlobalMusicLoopMode(musicState.loop ? "queue" : "off");
    if (musicState.currentTrackId) {
      void setGlobalMusicTrack(musicState.currentTrackId);
    }
    if (musicState.isPlaying) {
      void playGlobalMusic();
      return;
    }
    pauseGlobalMusic();
  }, [
    config.playlistMusic,
    runtimeMusicState,
    pauseGlobalMusic,
    playGlobalMusic,
    setGlobalMusicLoopMode,
    setGlobalMusicTrack,
  ]);

  // True only when this run actually has a save on disk: it was resumed from one,
  // or a snapshot was successfully written during this session.
  const [hasRunSave, setHasRunSave] = useState(
    () => (recovery?.hasRunSave ?? Boolean(savedSnapshot)) && !isMapEditorTestRun
  );

  const [recoveryWriter] = useState(createRecoveryWriter);
  const recoveryRun = useMemo<RecoveryRun | null>(
    () =>
      isMapEditorTestRun
        ? null
        : {
            playlistId: activePlaylist.id,
            playlistName: activePlaylist.name,
            sessionStartedAtMs,
            saveMode: runSaveMode,
            hasRunSave,
            progressionBlockReason: runProgressionBlockReason,
            disabledSkillRanks: runDisabledSkillRanks,
          },
    [
      activePlaylist.id,
      activePlaylist.name,
      sessionStartedAtMs,
      runSaveMode,
      hasRunSave,
      runProgressionBlockReason,
      runDisabledSkillRanks,
      isMapEditorTestRun,
    ]
  );
  const roundRecovery = useMemo<RoundRecovery | undefined>(
    () =>
      recoveryRun
        ? {
            initial: recovery?.position ?? null,
            record: (position) =>
              recoveryWriter.record(recoveryRun, latestStateRef.current, position),
          }
        : undefined,
    [recoveryRun, recovery, recoveryWriter]
  );
  useEffect(() => {
    if (isMapEditorTestRun) return;
    window.addEventListener("pagehide", clearRecovery);
    return () => {
      window.removeEventListener("pagehide", clearRecovery);
      clearRecovery();
    };
  }, [isMapEditorTestRun]);

  const clearRunSnapshot = useCallback(async () => {
    if (isMapEditorTestRun) return;
    await db.singlePlayerSaves.deleteByPlaylist(activePlaylist.id);
    setHasRunSave(false);
  }, [activePlaylist.id, isMapEditorTestRun]);

  const persistRunSnapshot = useCallback(
    async (state: GameState) => {
      if (!canPersistSinglePlayerSave || !effectiveAssistedSaveMode) return false;
      const snapshot = ZSinglePlayerRunSaveSnapshot.parse({
        version: 1,
        playlistId: activePlaylist.id,
        playlistFormatVersion: activePlaylist.formatVersion ?? null,
        playlistConfig: activePlaylist.config,
        saveMode: currentPlaylistSaveMode,
        gameState: state,
        sessionStartedAtMs,
        savedAtMs: Date.now(),
        progressionBlockReason: runProgressionBlockReason,
        disabledSkillRanks: runDisabledSkillRanks,
      });
      await db.singlePlayerSaves.upsert({
        playlistId: activePlaylist.id,
        playlistName: activePlaylist.name,
        playlistFormatVersion: activePlaylist.formatVersion,
        saveMode: currentPlaylistSaveMode,
        snapshot,
      });
      setHasRunSave(true);
      return true;
    },
    [
      activePlaylist.config,
      activePlaylist.formatVersion,
      activePlaylist.id,
      activePlaylist.name,
      canPersistSinglePlayerSave,
      currentPlaylistSaveMode,
      runProgressionBlockReason,
      runDisabledSkillRanks,
      sessionStartedAtMs,
    ]
  );

  const showSaveNotification = useCallback((message: string) => {
    setSaveNotification({ nonce: Date.now(), message });
  }, []);

  const handleHighscoreChange = useCallback(
    (highscore: number) => {
      void db.gameProfile
        .setLocalHighscore(Math.max(0, Math.floor(highscore)), {
          cheatMode: effectiveCheatMode,
          assisted: effectiveAssisted,
          assistedSaveMode: effectiveAssistedSaveMode,
        })
        .catch((error) => {
          console.warn("Failed to persist highscore to DB", error);
        });
    },
    [effectiveAssisted, effectiveAssistedSaveMode, effectiveCheatMode]
  );

  const handleBack = useMemo(
    () => () => {
      void gameplayTelemetry
        .finish({
          status: "abandoned",
          completionReason: "gave_up",
          score:
            latestStateRef.current.players[latestStateRef.current.currentPlayerIndex]?.score ?? 0,
          completedRounds: latestStateRef.current.endlessRoundsCompleted,
        })
        .catch((error) => {
          console.warn("Failed to finish gameplay telemetry", error);
        });
      if (search.workshopTest) {
        void navigate({ to: "/playlist-workshop", search: { open: "active" }, replace: true });
        return;
      }
      if (mapEditorTestPlaylistIdRef.current) {
        setMapEditorTestSession(mapEditorTestPlaylistIdRef.current);
        void navigate({ to: "/map-editor" });
        return;
      }
      void navigate({ to: "/" });
    },
    [gameplayTelemetry, navigate, search.workshopTest]
  );

  const handleRoundPlayed = useCallback(
    (payload: { roundId: string; nodeId: string; poolId: string | null }) => {
      void playlists
        .recordRoundPlay({
          playlistId: activePlaylist.id,
          roundId: payload.roundId,
          nodeId: payload.nodeId,
          poolId: payload.poolId,
        })
        .catch((error) => {
          console.warn("Failed to record played round", error);
        });
    },
    [activePlaylist.id]
  );

  const handleStateChange = useCallback(
    (nextState: GameState) => {
      const previousState = previousStateRef.current;
      previousStateRef.current = nextState;
      latestStateRef.current = nextState;
      if (
        recoveryRun &&
        previousState?.activeRound &&
        (!nextState.activeRound || nextState.sessionPhase === "completed")
      )
        recoveryWriter.endRound();
      setRuntimeMusicState(nextState.runtimeMusicState);
      setHasActiveRound(Boolean(nextState.activeRound));

      const checkpointNodeId = shouldAutosaveOnStateChange(
        previousState,
        nextState,
        currentPlaylistSaveMode
      );
      if (checkpointNodeId) {
        const autosaveKey = `${nextState.turn}:${nextState.currentPlayerIndex}:${checkpointNodeId}`;
        if (lastAutosaveKeyRef.current !== autosaveKey) {
          lastAutosaveKeyRef.current = autosaveKey;
          void persistRunSnapshot({ ...nextState, pendingCumPointChoice: null })
            .then((saved) => {
              if (saved) showSaveNotification(t`Checkpoint reached. Game saved.`);
            })
            .catch((error) => {
              console.warn("Failed to autosave single-player run", error);
            });
        }
      }

      if (hasNavigatedToResultRef.current) return;
      if (nextState.sessionPhase !== "completed") return;

      const player = nextState.players[nextState.currentPlayerIndex];
      if (!player) return;
      hasNavigatedToResultRef.current = true;
      if (search.workshopTest) {
        void navigate({ to: "/playlist-workshop", search: { open: "active" }, replace: true });
        return;
      }

      const score = Math.max(0, Math.floor(player.score));
      const survivedDurationSec = Math.max(0, Math.floor((Date.now() - sessionStartedAtMs) / 1000));
      const highscoreBefore = Math.max(0, Math.floor(initialHighscore));
      const highscoreAfter = Math.max(0, Math.floor(nextState.highscore));

      if (shouldClearSinglePlayerSaveOnCompletion(nextState.completionReason ?? null)) {
        void clearRunSnapshot().catch((error) => {
          console.warn("Failed to clear single-player save after completion", error);
        });
      }

      void db.singlePlayerHistory
        .recordRun({
          finishedAtIso: new Date().toISOString(),
          score,
          survivedDurationSec,
          highscoreBefore,
          highscoreAfter,
          wasNewHighscore: score > highscoreBefore,
          completionReason: nextState.completionReason ?? "finished",
          playlistId: activePlaylist.id,
          playlistName: activePlaylist.name,
          playlistFormatVersion: activePlaylist.formatVersion,
          endingPosition: Math.max(0, Math.floor(player.position)),
          turn: Math.max(0, Math.floor(nextState.turn)),
          cheatModeActive: effectiveCheatMode,
          assistedActive: effectiveAssisted,
          assistedSaveMode: effectiveAssistedSaveMode,
        })
        .then((run) =>
          gameplayTelemetry
            .finish({
              status: "completed",
              completionReason: nextState.completionReason ?? "finished",
              score,
              completedRounds: Math.max(0, Math.floor(nextState.endlessRoundsCompleted)),
              singlePlayerRunId: run.id,
            })
            .catch((error) => {
              console.warn("Failed to finish gameplay telemetry", error);
            })
        )
        .catch((error) => {
          console.warn("Failed to persist single-player run history", error);
          void gameplayTelemetry
            .finish({
              status: "completed",
              completionReason: nextState.completionReason ?? "finished",
              score,
              completedRounds: Math.max(0, Math.floor(nextState.endlessRoundsCompleted)),
            })
            .catch((telemetryError) => {
              console.warn("Failed to finish gameplay telemetry", telemetryError);
            });
        });

      const completionReason = nextState.completionReason ?? "finished";
      const successfulCompletion =
        completionReason === "finished" ||
        completionReason === "cum_point" ||
        completionReason === "player_ended_endless";
      const blockReason = effectiveCheatMode ? "cheat_mode" : runProgressionBlockReason;
      void progression
        .awardRun({
          sourceKind: "single_player",
          sourceId: progressionAwardSourceId,
          outcome: successfulCompletion ? "success" : "failure",
          completedRounds: Math.max(0, Math.floor(nextState.endlessRoundsCompleted)),
          playtimeSec: survivedDurationSec,
          blockReason,
          disabledSkillRanks: runDisabledSkillRanks,
        })
        .then((progressionResult) =>
          navigate({
            to: "/single-result",
            search: {
              score,
              highscore: highscoreAfter,
              survivedDurationSec,
              reason: completionReason,
              cheatMode: effectiveCheatMode,
              assisted: effectiveAssisted,
              assistedSaveMode: effectiveAssistedSaveMode ?? undefined,
              xpAwarded: progressionResult.award?.xpAwarded ?? 0,
              skillDeactivationBonusXp: progressionResult.breakdown?.skillDeactivationBonusXp ?? 0,
              skillDeactivationBonusPercent:
                progressionResult.breakdown?.skillDeactivationBonusPercent ?? 0,
              level: progressionResult.profile.level,
              levelsGained: progressionResult.levelsGained,
            },
            replace: true,
          })
        )
        .catch((error) => {
          console.warn("Failed to award run progression", error);
          return navigate({
            to: "/single-result",
            search: {
              score,
              highscore: highscoreAfter,
              survivedDurationSec,
              reason: completionReason,
              cheatMode: effectiveCheatMode,
              assisted: effectiveAssisted,
              assistedSaveMode: effectiveAssistedSaveMode ?? undefined,
            },
            replace: true,
          });
        });

      if (isMapEditorTestRun) {
        clearMapEditorTestSession();
      }
    },
    [
      recoveryRun,
      recoveryWriter,
      search.workshopTest,
      activePlaylist.config.saveMode,
      activePlaylist.formatVersion,
      activePlaylist.id,
      activePlaylist.name,
      clearRunSnapshot,
      effectiveAssisted,
      effectiveAssistedSaveMode,
      effectiveCheatMode,
      gameplayTelemetry,
      initialHighscore,
      isMapEditorTestRun,
      navigate,
      currentPlaylistSaveMode,
      persistRunSnapshot,
      progressionAwardSourceId,
      runProgressionBlockReason,
      runDisabledSkillRanks,
      sessionStartedAtMs,
      showSaveNotification,
    ]
  );

  const handlePrepareCumPoint = useCallback(
    async (resumeState: GameState) => {
      const saved = await persistRunSnapshot({
        ...resumeState,
        sessionPhase: "normal",
        queuedRound: null,
        activeRound: null,
        pendingCumPointChoice: null,
        completionReason: null,
      });
      if (saved) showSaveNotification(t`Cum Point saved. You can resume here later.`);
      return saved;
    },
    [persistRunSnapshot, showSaveNotification, t]
  );

  const handleApplyPerkDirectlyChange = useCallback((value: boolean) => {
    setApplyPerkDirectly(value);
    void trpc.store.set.mutate({ key: APPLY_PERK_DIRECTLY_KEY, value }).catch((error) => {
      console.warn("Failed to persist apply perk directly preference", error);
    });
  }, []);

  const optionsActions = useMemo(() => {
    if (!canPersistSinglePlayerSave || currentPlaylistSaveMode !== "everywhere") return [];
    return [
      {
        id: "save-game",
        label: t`Save Game`,
        disabled: hasActiveRound,
        tone: "default" as const,
        onClick: () => {
          void persistRunSnapshot(liveStateGetterRef.current?.() ?? latestStateRef.current)
            .then((saved) => {
              if (saved) showSaveNotification(t`Game saved.`);
            })
            .catch((error) => {
              console.warn("Failed to manually save single-player run", error);
            });
        },
      },
    ];
  }, [
    canPersistSinglePlayerSave,
    currentPlaylistSaveMode,
    hasActiveRound,
    persistRunSnapshot,
    showSaveNotification,
  ]);

  if (resumeRequested && resumeRedirectNotice) {
    return null;
  }

  return (
    <BlockCommandPalette>
      {mapEditorTestRepair && (
        <div className="pointer-events-none fixed left-1/2 top-3 z-[90] -translate-x-1/2 rounded-full border border-cyan-400/35 bg-zinc-950/90 px-4 py-2 text-xs font-semibold text-cyan-100 shadow-xl backdrop-blur">
          {t`Test mode`}: {mapEditorTestRepair.omittedNodeCount} {t`unreachable nodes skipped`} ·{" "}
          {mapEditorTestRepair.temporaryExitCount} {t`temporary exits added`}
        </div>
      )}
      <GameScene
        roundRecovery={roundRecovery}
        initialState={initialState}
        sessionStartedAtMs={sessionStartedAtMs}
        installedRounds={installedRounds}
        onGiveUp={handleBack}
        giveUpLabel={isMapEditorTestRun ? t`Back to Editor` : t`Give Up`}
        confirmGiveUp={!isMapEditorTestRun}
        hasRunSave={hasRunSave}
        optionsActions={optionsActions}
        allowTestSkip={isMapEditorTestRun}
        allowDebugRoundControls={(isMapEditorTestRun && !search.workshopTest) || cheatModeEnabled}
        showDevPerkMenu={isGameDevelopmentMode() || cheatModeEnabled}
        onHighscoreChange={search.workshopTest ? undefined : handleHighscoreChange}
        onRoundPlayed={search.workshopTest ? undefined : handleRoundPlayed}
        onPlaybackTelemetry={gameplayTelemetry.recordRound}
        onStateChange={handleStateChange}
        liveStateGetterRef={liveStateGetterRef}
        onPrepareCumPoint={handlePrepareCumPoint}
        externalNotification={saveNotification}
        intermediaryLoadingPrompt={intermediaryLoadingPrompt}
        intermediaryLoadingDurationSec={intermediaryLoadingDurationSec}
        intermediaryReturnPauseSec={intermediaryReturnPauseSec}
        initialShowProgressBarAlways={roundProgressBarAlwaysVisible}
        initialShowAntiPerkBeatbar={antiPerkBeatbarEnabled}
        initialShowDisconnectedHapticsStatus={hapticsDisconnectedStatusVisible}
        applyPerkDirectly={applyPerkDirectly}
        onApplyPerkDirectlyChange={handleApplyPerkDirectlyChange}
        endlessMode={isEndlessMode(initialState)}
        onReady={() => setBoardReady(true)}
      />
      <PlaylistLaunchTransition
        visible={showLaunchTransition}
        playlistName={activePlaylist.name}
        boardModeLabel={launchBoardSummary.modeLabel}
        roundCount={launchBoardSummary.roundNodeCount}
        estimatedDurationLabel={launchDurationLabel}
        progress={launchProgress}
        roadPalette={
          activePlaylist.config.boardConfig.mode === "graph"
            ? activePlaylist.config.boardConfig.style?.roadPalette
            : undefined
        }
      />
    </BlockCommandPalette>
  );
}
