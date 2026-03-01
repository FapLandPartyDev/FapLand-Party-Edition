import { RECOVERY_SAMPLE_INTERVAL_MS, type RoundRecovery } from "../../game/crashRecovery";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  createLiveTextStore,
  createPlaybackTimeLabelFormatter,
} from "./roundVideoOverlayLiveStore";
import { LiveText, ManualPauseCountdownLabel } from "./RoundVideoOverlayLiveText";
import { useStableOverlayProps } from "./useStableOverlayProps";
import { useModalFocusScope } from "./useModalFocusScope";
import {
  createDamageSkipState,
  decideDamageSkip,
  findKnownRangeJump,
  formatSkipTime,
  noteKnownRangeResume,
  retargetResume,
  splitForReport,
  type SkipRange,
} from "./damagedMediaSkip";
import { mediaHealth } from "../../services/mediaHealth";
import { getInputModality } from "./inputModality";
import { shouldWakeToolbarOnKey } from "./toolbarWake";

/**
 * True while any modal dialog is open anywhere (Haptics Controls, Options, confirmations,
 * the outcome dialog): background playback shortcuts and the toolbar's Tab wake-up yield.
 */
function anyModalDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  return (
    document.body.dataset.hapticsControlsOpen === "true" ||
    document.querySelector('[aria-modal="true"]') !== null
  );
}
import {
  createMotionGuard,
  deviceMotionBlocked,
  selectReportedPlayback,
} from "./cumReportSnapshot";
import { Trans, useLingui } from "@lingui/react/macro";
import { useControllerSurface, useControllerSubscription } from "../../controller";
import type {
  ActiveRound,
  CompletedRoundSummary,
  CumRoundOutcome,
  RoadPalette,
  PlayerState,
} from "../../game/types";
import { db, type InstalledRound } from "../../services/db";
import { trpc } from "../../services/trpc";
import { useToast } from "../ui/ToastHost";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { normalizeHandyOffsetMs } from "../../services/theHandyConfig";
import { LiveBeatSync } from "./LiveBeatSync";
import { LiveAntiPerkBeatbar } from "./AntiPerkBeatbar";
import ControllerHints from "./ControllerHints";
import {
  getCachedBooruMedia,
  getCachedBooruMediaForDisplay,
  refreshBooruMediaCache,
  isVideoMedia,
  type BooruMediaItem,
} from "../../services/booru";
import { useForegroundVideoRegistration } from "../../hooks/useForegroundVideoRegistration";
import {
  usePlayableVideoFallback,
  isLocalVideoUriForFallback,
} from "../../hooks/usePlayableVideoFallback";
import { useGameplayMoaning } from "../../hooks/useGameplayMoaning";
import { useHandy } from "../../contexts/HandyContext";
import {
  buildIntermediaryQueue,
  computePlaybackRate,
  type FunscriptAction,
  getActivePlaybackModifiers,
  getFunscriptPositionAtMs,
  loadFunscriptTimeline,
  type IntermediaryTrigger,
  type PlaybackModifier,
  type PlaybackResource,
} from "../../game/media/playback";
import {
  createHapticsSession,
  disconnectHapticsSession,
  HAPTICS_SESSION_RENEW_MARGIN_MS,
  pauseHapticsPlayback,
  preloadHapticsScript,
  resumeHapticsPlayback,
  sendHapticsSync,
  stopHapticsPlayback,
  type AnyHapticsSession,
  type HapticsTargetConfig,
  type HapticsDeviceTarget,
} from "../../services/haptics/runtime";
import {
  playDiceResultSound,
  playHoverSound,
  playPerkActionSound,
  playRoundStartSound,
  playSelectSound,
} from "../../utils/audio";
import {
  getEffectiveDurationMs,
  getEffectiveElapsedMs,
  parseRoundCutRangesJson,
  skipCutIfNeeded,
} from "../../utils/roundCuts";
import {
  DEFAULT_ANTI_PERK_BEATBAR_ENABLED,
  DEFAULT_HAPTICS_DISCONNECTED_STATUS_VISIBLE,
  DEFAULT_ROUND_PROGRESS_BAR_ALWAYS_VISIBLE,
  HAPTICS_DISCONNECTED_STATUS_VISIBLE_KEY,
} from "../../constants/roundVideoOverlaySettings";
import { isGameDevelopmentMode } from "../../utils/devFeatures";
import { useSfwMode } from "../../hooks/useSfwMode";
import { abbreviateNsfwText } from "../../utils/sfwText";
import { SfwOneTimeOverridePrompt } from "../SfwGuard";
import { openGlobalHandyOverlay, registerSaveOffsetToRound } from "../globalHandyOverlayControls";
import { normalizeRoadPalette } from "../../features/map-editor/EditorState";
import {
  getAntiPerkSequenceDefinition,
  type AntiPerkSequenceDefinition,
  type AntiPerkSequenceId,
  type BeatbarBeat,
} from "./antiPerkSequences";
import {
  mergeWatchedMediaDelta,
  type RoundCumOutcome,
  type RoundPlaybackTelemetryEvent,
  type RoundPlayStatus,
} from "../../game/gameplayTelemetry";
import { chooseIntermediaryCount } from "./intermediarySelection";
import { inheritScriptIdentity } from "../../services/haptics/scriptEnhancement";
import { syncedHapticsTrajectories } from "../../services/haptics/syncedTrajectory";
import { ScriptEnhancementControl } from "../ScriptEnhancementControl";

// Module constant: a fresh `[]` default on every render invalidated sessionModifiers and
// restarted the per-frame playback loop on each re-render.
const EMPTY_EXTRA_MODIFIERS: PlaybackModifier[] = [];

const DEFAULT_INTERMEDIARY_SELECTION = {
  minPerTriggeredRound: 1,
  maxPerTriggeredRound: 3,
} as const;

export type RoundVideoOverlayProps = {
  roundRecovery?: RoundRecovery;
  activeRound: ActiveRound | null;
  installedRounds: InstalledRound[];
  currentPlayer: PlayerState | undefined;
  roundControl?: {
    limits?: import("../../game/roundControls").Overflow;
    pauseCharges: number;
    skipCharges: number;
    pauseDurationMs?: number;
    onUsePause: () => void;
    onUseSkip: () => void;
  };
  allowPausingDuringFinalCumRound?: boolean;
  intermediaryProbability: number;
  intermediarySelection?: {
    minPerTriggeredRound: number;
    maxPerTriggeredRound: number;
  };
  boardSequence?: "milker" | "jackhammer" | null;
  idleBoardSequence?: "no-rest" | null;
  onCompleteBoardSequence?: (perkId: "milker" | "jackhammer") => void;
  continuousMoaningActive?: boolean;
  allowAutomaticIntermediaries?: boolean;
  allowTimelineSeeking?: boolean;
  showCloseButton?: boolean;
  onClose?: () => void;
  booruSearchPrompt: string;
  intermediaryLoadingDurationSec: number;
  intermediaryReturnPauseSec: number;
  onFinishRound: (summary?: CompletedRoundSummary) => void;
  onRequestCum?: () => void;
  cumRequestSignal?: number;
  showCumRoundOutcomeMenuOnCumRequest?: boolean;
  onOpenOptions?: () => void;
  /** A game dialog (Options, confirmations) is open above the video: ignore playback hotkeys. */
  shortcutsSuspended?: boolean;
  /**
   * The host confirms a normal-round cum report itself ("End run as a loss") and bumps
   * `manualLossSignal` only once the player confirms; the overlay then records
   * `manual_loss`. Without it the overlay records the loss when the report is made.
   */
  deferManualLossAnnotation?: boolean;
  manualLossSignal?: number;
  /** Bumped by the host when its report confirmation is cancelled: resume device sync. */
  resumeAfterReportSignal?: number;
  onOptionsActionsChange?: (actions: RoundOverlayOptionsAction[]) => void;
  onDifficultyControlChange?: (control: RoundOverlayDifficultyControl | null) => void;
  allowDebugRoundControls?: boolean;
  allowTestSkip?: boolean;
  extraModifiers?: PlaybackModifier[];
  onFunscriptFrame?: (payload: { timeMs: number; position: number | null }) => void;
  onUiVisibilityChange?: (visible: boolean) => void;
  onPreviewStateChange?: (state: { active: boolean; loading: boolean }) => void;
  initialShowProgressBarAlways?: boolean;
  initialShowAntiPerkBeatbar?: boolean;
  initialShowDisconnectedHapticsStatus?: boolean;
  roadPalette?: RoadPalette;
  onPlaybackTelemetry?: (event: RoundPlaybackTelemetryEvent) => void;
};

export type RoundOverlayOptionsAction = {
  id: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
};

export type RoundOverlayDifficultyControl = {
  roundId: string;
  roundName: string;
  difficulty: number | null;
  saving: boolean;
  onChange: (difficulty: number) => void;
};

// Ignore answer input (A / Enter / Space / X / Y) for this long after the cum-outcome
// dialog opens, so the press that opened it cannot also pick an answer.
const CUM_OUTCOME_INPUT_GRACE_MS = 350;

type ActiveCumReport = {
  /** Playback record of the media on screen at report time (null while loading). */
  playback: RoundPlaybackTelemetryEvent | null;
};

function toPublicPlaybackTelemetryEvent(
  event: RoundPlaybackTelemetryEvent & {
    lastTimeSec?: number | null;
    lastEmittedAtMs?: number;
  }
): RoundPlaybackTelemetryEvent {
  const publicEvent = { ...event };
  delete publicEvent.lastTimeSec;
  delete publicEvent.lastEmittedAtMs;
  return publicEvent;
}

type LoadingMediaItem =
  | BooruMediaItem
  | {
      id: string;
      source: "fallback";
      url: string;
      previewUrl?: string | null;
    };

type SegmentState =
  | { kind: "main" }
  | {
      kind: "intermediary";
      trigger: IntermediaryTrigger;
      resumeAtSec: number;
    };

type TransitionPlan = {
  nextSegment: SegmentState;
  nextVideoUri: string;
  status: string;
  pendingSeekSec?: number | null;
};

type HandySyncState = "disconnected" | "missing-key" | "connecting" | "synced" | "error";

type ActiveAntiPerkSequenceUi = {
  id: AntiPerkSequenceId;
  definition: AntiPerkSequenceDefinition;
  durationMs: number;
  startedAtMs: number;
  actions: FunscriptAction[];
  beatbarBeats: BeatbarBeat[];
};

const INITIAL_UI_SHOW_MS = 5000;
const UI_SHOW_AFTER_MOUSEMOVE_MS = 2200;
const LOADING_MEDIA_ROTATE_MS = 2400;
const LOADING_MEDIA_FADE_MS = 900;
const EMPTY_HAPTICS_DEVICE_TARGETS: HapticsDeviceTarget[] = [];
const HANDY_PUSH_INTERVAL_MS = 60;
const INTIFACE_PUSH_INTERVAL_MS = 10;
const HANDY_SYNC_STALE_MS = 4_000;
const MAIN_WINDOW_SEEK_EPSILON_SEC = 0.05;
/** How long a damaged opening waits for the saved damage ranges before giving up on them. */
const SKIP_RANGES_WAIT_MS = 3_000;
const MAIN_WINDOW_END_TOLERANCE_SEC = 0.04;
const INTERMEDIARY_WINDOW_SEEK_EPSILON_SEC = 0.05;
const MANUAL_PAUSE_DURATION_MS = 15_000;
const BOARD_VIDEO_VOLUME = 1;
const MEDIA_NOT_FOUND_AUTO_CLOSE_MS = 10_000;
// HTMLMediaElement error code for "the file is there but a packet could not be decoded".
const MEDIA_ERR_DECODE = 3;
const DAMAGE_SKIP_TOAST_THROTTLE_MS = 5_000;
// A remote stream (e.g. Stash) that keeps buffering without any progress for this long is
// treated as broken, so the player shows the "playback failed" panel and can end the round.
const REMOTE_STREAM_STALL_TIMEOUT_MS = 30_000;
const REMOTE_STREAM_STALL_POLL_MS = 1_000;

function getHapticsSessionTopologyKey(config: HapticsTargetConfig): string {
  if (config.provider === "group") {
    return JSON.stringify(
      config.devices.map((device) => [device.id, getHapticsSessionTopologyKey(device.config)])
    );
  }
  if (config.provider === "thehandy") {
    return `thehandy:${config.connectionKey.trim()}:${config.appApiKey.trim()}`;
  }
  if (config.provider === "intiface") {
    return `intiface:${config.websocketUrl.trim()}:${config.deviceIndex ?? "auto"}`;
  }
  if (config.provider === "multifunplayer") return "multifunplayer";
  return config.transport === "serial"
    ? `tcode:serial:${config.serialPath.trim()}:${config.baudRate}`
    : `tcode:websocket:${config.websocketUrl.trim()}`;
}

function getPlayerPlaybackState(
  config: HapticsTargetConfig,
  video: HTMLVideoElement,
  offsetMs: number
) {
  const hasPlayer =
    config.provider === "multifunplayer" ||
    (config.provider === "group" &&
      config.devices.some((device) => device.config.provider === "multifunplayer"));
  return hasPlayer
    ? {
        playing: !video.paused && !video.ended && !video.seeking && video.readyState >= 3,
        mediaTimeMs: Math.max(0, video.currentTime * 1000),
        scriptOffsetMs: offsetMs,
      }
    : {};
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#?([0-9a-f]{6})$/iu.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function colorWithAlpha(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(255, 255, 255, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function teardownVideoElement(video: HTMLVideoElement | null) {
  if (!video) return;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function isIgnorableVideoPlayError(error: unknown): boolean {
  if (!(error instanceof DOMException) && !(error instanceof Error)) {
    return false;
  }

  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  const message = typeof error.message === "string" ? error.message.toLowerCase() : "";
  return (
    name === "AbortError" ||
    message.includes("interrupted by a call to pause") ||
    message.includes("interrupted by a new load request")
  );
}

function isStreamVideoSrc(uri: string): boolean {
  return /^https?:\/\//i.test(uri) || uri.startsWith("app://external/") || uri === "remote-stream";
}

function withRoundReadAhead(src: string | undefined, durationMs?: number | null): string | undefined {
  if (!src?.startsWith("app://media/") || !isDirectLocalVideoSrc(src)) return src;
  const url = new URL(src);
  url.searchParams.set("readAhead", "1");
  if (durationMs && durationMs > 0) url.searchParams.set("durationMs", String(durationMs));
  return url.href;
}

/** The original local file played directly (not a live transcode), so it can be seeked freely. */
function isDirectLocalVideoSrc(src: string | null | undefined): boolean {
  if (typeof src !== "string") return false;
  if (src.startsWith("file://")) return true;
  return src.startsWith("app://media/") && !src.includes("transcode=");
}

/** A local file the health check can map (an installed round may keep a file:// path). */
function isLocalFileVideoUri(uri: string | null | undefined): uri is string {
  return typeof uri === "string" && (uri.startsWith("app://media/") || uri.startsWith("file://"));
}

function isWebsiteVideoProxySrc(uri: string | null | undefined): boolean {
  return (
    typeof uri === "string" &&
    (uri.startsWith("app://external/web-url?") || uri.startsWith("app://external/stash?"))
  );
}

function toFiniteNonNegativeSec(valueMs: number | null | undefined): number {
  return typeof valueMs === "number" && Number.isFinite(valueMs) ? Math.max(0, valueMs / 1000) : 0;
}

function resolvePlaybackWindowForDuration(
  resource: Pick<PlaybackResource, "startTime" | "endTime"> | null | undefined,
  durationSec: number
) {
  const hasFiniteDuration = Number.isFinite(durationSec) && durationSec > 0;
  const startSec = toFiniteNonNegativeSec(resource?.startTime);
  const rawEndSec =
    typeof resource?.endTime === "number" && Number.isFinite(resource.endTime)
      ? Math.max(0, resource.endTime / 1000)
      : null;
  const boundedStartSec = hasFiniteDuration ? Math.min(startSec, durationSec) : startSec;
  let boundedEndSec = rawEndSec;
  if (boundedEndSec !== null && hasFiniteDuration) {
    boundedEndSec = Math.min(boundedEndSec, durationSec);
  }
  if (boundedEndSec !== null && boundedEndSec <= boundedStartSec + 0.001) {
    boundedEndSec = null;
  }
  return { startSec: boundedStartSec, endSec: boundedEndSec };
}

function clampToPlaybackWindow(
  valueSec: number,
  window: { startSec: number; endSec: number | null }
): number {
  return Math.max(window.startSec, Math.min(valueSec, window.endSec ?? valueSec));
}

function applyTimelineIntensityCap(
  timeline: Awaited<ReturnType<typeof loadFunscriptTimeline>>,
  cap: number | null | undefined
): Awaited<ReturnType<typeof loadFunscriptTimeline>> {
  if (!timeline) return timeline;
  if (typeof cap !== "number" || !Number.isFinite(cap)) return timeline;
  const normalizedCap = Math.max(0.1, Math.min(1, cap));
  const maxPos = normalizedCap * 100;
  return {
    actions: inheritScriptIdentity(
      timeline.actions,
      timeline.actions.map((action) => ({
        ...action,
        pos: Math.max(0, Math.min(maxPos, action.pos)),
      }))
    ),
  };
}

function invertTimeline(
  timeline: Awaited<ReturnType<typeof loadFunscriptTimeline>>,
  shouldInvert: boolean
): Awaited<ReturnType<typeof loadFunscriptTimeline>> {
  if (!timeline || !shouldInvert) return timeline;
  return {
    actions: inheritScriptIdentity(
      timeline.actions,
      timeline.actions.map((action) => ({
        ...action,
        pos: 100 - action.pos,
      }))
    ),
  };
}

function RoundLossCount({ roundId }: { roundId: string }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    void db.gameplayStats
      .getRoundLossCount(roundId)
      .then((count) => {
        if (!cancelled) setCount(count);
      })
      .catch((error) => {
        if (!cancelled) console.warn("Failed to load round loss count", error);
      });
    return () => {
      cancelled = true;
    };
  }, [roundId]);

  if (count === null) return null;
  return (
    <span className="whitespace-nowrap text-fuchsia-100/80 tabular-nums">
      <Trans>Losses</Trans> {count}
    </span>
  );
}

/**
 * Host-facing entry point. Hosts (GameScene especially) rebuild inline callbacks and
 * option objects on every render; the overlay body is large, so it is memoised and only
 * re-renders when a prop meaningfully changes (callbacks are forwarded to their latest
 * version through stable proxies).
 */
export function RoundVideoOverlay(props: RoundVideoOverlayProps) {
  const stableProps = useStableOverlayProps(props, {
    valueObjectKeys: ["roundControl", "intermediarySelection"],
    valueArrayKeys: ["extraModifiers", "installedRounds"],
  });
  return <MemoizedRoundVideoOverlayBody {...stableProps} />;
}

function RoundVideoOverlayBody({
  roundRecovery,
  activeRound,
  installedRounds,
  currentPlayer,
  roundControl,
  allowPausingDuringFinalCumRound = false,
  intermediaryProbability,
  intermediarySelection = DEFAULT_INTERMEDIARY_SELECTION,
  boardSequence = null,
  idleBoardSequence = null,
  onCompleteBoardSequence,
  continuousMoaningActive = false,
  allowAutomaticIntermediaries = true,
  allowTimelineSeeking = false,
  showCloseButton = false,
  onClose,
  booruSearchPrompt,
  intermediaryLoadingDurationSec,
  intermediaryReturnPauseSec,
  onFinishRound,
  onRequestCum,
  cumRequestSignal,
  showCumRoundOutcomeMenuOnCumRequest = false,
  onOpenOptions,
  shortcutsSuspended = false,
  deferManualLossAnnotation = false,
  manualLossSignal,
  resumeAfterReportSignal,
  onOptionsActionsChange,
  onDifficultyControlChange,
  allowDebugRoundControls = false,
  allowTestSkip = false,
  extraModifiers = EMPTY_EXTRA_MODIFIERS,
  onFunscriptFrame,
  onUiVisibilityChange,
  onPreviewStateChange,
  initialShowProgressBarAlways = DEFAULT_ROUND_PROGRESS_BAR_ALWAYS_VISIBLE,
  initialShowAntiPerkBeatbar = DEFAULT_ANTI_PERK_BEATBAR_ENABLED,
  initialShowDisconnectedHapticsStatus = DEFAULT_HAPTICS_DISCONNECTED_STATUS_VISIBLE,
  roadPalette,
  onPlaybackTelemetry,
}: RoundVideoOverlayProps) {
  const { t } = useLingui();
  const loadingPalette = useMemo(() => normalizeRoadPalette(roadPalette), [roadPalette]);
  const loadingPaletteStyle = useMemo(
    () =>
      ({
        "--loading-body": loadingPalette.body,
        "--loading-rail-a": loadingPalette.railA,
        "--loading-rail-b": loadingPalette.railB,
        "--loading-glow": loadingPalette.glow,
        "--loading-center": loadingPalette.center,
        "--loading-gate": loadingPalette.gate,
        "--loading-marker": loadingPalette.marker,
        "--loading-body-98": colorWithAlpha(loadingPalette.body, 0.98),
        "--loading-body-90": colorWithAlpha(loadingPalette.body, 0.9),
        "--loading-body-82": colorWithAlpha(loadingPalette.body, 0.82),
        "--loading-body-62": colorWithAlpha(loadingPalette.body, 0.62),
        "--loading-body-38": colorWithAlpha(loadingPalette.body, 0.38),
        "--loading-rail-a-50": colorWithAlpha(loadingPalette.railA, 0.5),
        "--loading-rail-a-16": colorWithAlpha(loadingPalette.railA, 0.16),
        "--loading-rail-b-55": colorWithAlpha(loadingPalette.railB, 0.55),
        "--loading-rail-b-30": colorWithAlpha(loadingPalette.railB, 0.3),
        "--loading-rail-b-15": colorWithAlpha(loadingPalette.railB, 0.15),
        "--loading-glow-50": colorWithAlpha(loadingPalette.glow, 0.5),
        "--loading-glow-20": colorWithAlpha(loadingPalette.glow, 0.2),
        "--loading-gate-55": colorWithAlpha(loadingPalette.gate, 0.55),
        "--loading-gate-18": colorWithAlpha(loadingPalette.gate, 0.18),
        "--loading-center-60": colorWithAlpha(loadingPalette.center, 0.6),
        "--loading-marker-90": colorWithAlpha(loadingPalette.marker, 0.9),
      }) as CSSProperties,
    [loadingPalette]
  );
  const { playRandomOneShot, startContinuousLoop, stopContinuousLoop } = useGameplayMoaning();
  const {
    activeDeviceTargets = EMPTY_HAPTICS_DEVICE_TARGETS,
    provider: hapticsProvider,
    connectionKey,
    appApiKey,
    appApiKeyOverride,
    localIp,
    intifaceWebsocketUrl,
    intifaceDeviceName,
    intifaceDeviceIndex,
    intifaceVibrationSensitivity,
    funscriptRateLimitEnabled,
    funscriptMaxRate,
    funscriptRdpEpsilon,
    tcodeTransport,
    tcodeSerialPath,
    tcodeBaudRate,
    tcodeWebsocketHost,
    tcodeWebsocketUrl,
    tcodeUdpHost,
    tcodePrecision,
    tcodeAxis,
    offsetMs: baseOffsetMs,
    strokeMin,
    strokeMax,
    connected: handyConnected,
    manuallyStopped: handyManuallyStopped,
    sessionRevision: handySessionRevision = 0,
    setSyncStatus,
    toggleManualStop,
    reconnect: reconnectHandy,
    disconnect: disconnectHandy,
    setResourceOffsetOverride,
  } = useHandy();
  const { showToast } = useToast();
  const isDevelopmentMode = isGameDevelopmentMode();
  const sfwMode = useSfwMode();
  const canUseDebugRoundControls = isDevelopmentMode || allowDebugRoundControls;

  const mainVideoRef = useRef<HTMLVideoElement>(null);
  const intermediaryVideoRef = useRef<HTMLVideoElement>(null);
  const foregroundMainVideo = useForegroundVideoRegistration(
    `game-main:${activeRound?.roundId ?? "none"}:${activeRound?.fieldId ?? "none"}`
  );
  const foregroundIntermediaryVideo = useForegroundVideoRegistration(
    `game-intermediary:${activeRound?.roundId ?? "none"}:${activeRound?.fieldId ?? "none"}`
  );
  const initializedRoundKeyRef = useRef<string | null>(null);
  const forceHandySyncMsRef = useRef<number | null>(null);
  const pendingVideoSeekSecRef = useRef<number | null>(null);
  // In-flight patch for damaged files (see damagedMediaSkip.ts).
  const damageSkipStateRef = useRef(createDamageSkipState());
  const knownDamageRangesRef = useRef<SkipRange[]>([]);
  // Whether the main video plays the original file (not a conversion); kept current below.
  const mainPlaysOriginalFileRef = useRef(false);
  const mainHadPlayableDataRef = useRef(false);
  // Set while a reload after damage is pending; TheHandy is resynced once that seek lands.
  const damageResumeSyncPendingRef = useRef(false);
  // A main-video error that arrived while the main video was hidden (an interjection or a
  // transition screen played); handled once the main video is shown again.
  const mainErrorWhileHiddenRef = useRef(false);
  const mainVideoShownRef = useRef(true);
  // The last damage recorded while its reload has not landed yet: if further reloads fail
  // before reaching their targets, the stretch up to where playback finally resumes was
  // skipped as well.
  const openDamageRangeRef = useRef<SkipRange | null>(null);
  const lastDamageToastAtRef = useRef(0);
  // Identifies the file version the skip ranges belong to; sent back with damage reports.
  const mainFileKeyRef = useRef<string | null>(null);
  // Set while the skip ranges for the current main video are still loading.
  const skipRangesLoadRef = useRef<Promise<void> | null>(null);
  const skipRangesGenerationRef = useRef(0);
  const damageRoundGenerationRef = useRef(0);
  const mainResumePositionSecRef = useRef<number | null>(null);
  const allowPauseRef = useRef(false);
  const firedTriggersRef = useRef(new Set<string>());
  const sessionStartedAtRef = useRef(0);
  const antiPerkCountAtRoundStartRef = useRef(0);
  const playbackTelemetryRef = useRef<
    Record<
      "main" | "intermediary",
      | (RoundPlaybackTelemetryEvent & {
          lastTimeSec: number | null;
          lastEmittedAtMs: number;
        })
      | null
    >
  >({ main: null, intermediary: null });
  const lastMainTelemetryRef = useRef<RoundPlaybackTelemetryEvent | null>(null);
  const timelineCacheRef = useRef(
    new Map<string, Awaited<ReturnType<typeof loadFunscriptTimeline>>>()
  );

  const countdownTimerRef = useRef<number | null>(null);
  const loadingRotateTimerRef = useRef<number | null>(null);
  const videoDiagnosticTimersRef = useRef<Record<string, number | null>>({});
  const loadingFetchTokenRef = useRef(0);
  const loadingMediaCacheRef = useRef(new Map<string, LoadingMediaItem[]>());
  const uiHideTimerRef = useRef<number | null>(null);
  const manualPauseTimerRef = useRef<number | null>(null);
  const generatedSequenceTimerRef = useRef<number | null>(null);
  const generatedSequenceSyncTokenRef = useRef(0);
  const activeGeneratedSequenceRef = useRef<AntiPerkSequenceId | null>(null);
  const onCompleteBoardSequenceRef = useRef(onCompleteBoardSequence);
  const onUiVisibilityChangeRef = useRef(onUiVisibilityChange);
  onUiVisibilityChangeRef.current = onUiVisibilityChange;
  const onPreviewStateChangeRef = useRef(onPreviewStateChange);
  onPreviewStateChangeRef.current = onPreviewStateChange;
  const lastPreviewStateRef = useRef<{ active: boolean; loading: boolean } | null>(null);
  const lastMouseMoveAtRef = useRef(0);

  const lastPlaybackRateLabelRef = useRef("1.00");
  const lastFramePositionRef = useRef<number | null>(null);
  const lastFrameTimeMsRef = useRef<number | null>(null);
  const finishRequestedRef = useRef(false);
  const needsMainWindowSeekRef = useRef(false);
  const missingMediaCloseHandledRef = useRef(false);

  const handySessionRef = useRef<AnyHapticsSession | null>(null);
  const handySessionConfigRef = useRef<HapticsTargetConfig | null>(null);
  const handyInitPromiseRef = useRef<Promise<AnyHapticsSession | null> | null>(null);
  const handyTeardownPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const handySessionGenerationRef = useRef(0);
  const handledHandySessionRevisionRef = useRef(handySessionRevision);
  const disconnectHandySessionRef = useRef<() => Promise<void>>(async () => undefined);
  const handyPushInFlightRef = useRef(false);
  const handyLastPushAtRef = useRef(0);
  const handyLastPushPosRef = useRef<number | null>(null);
  const handyLastSuccessAtRef = useRef(0);
  const handyOffsetRevisionRef = useRef(0);
  const handyOffsetMsRef = useRef(baseOffsetMs);
  const pushHandySyncRef = useRef<(() => void) | null>(null);
  const handyForceTimeSyncRef = useRef(false);
  const handySyncStateRef = useRef<HandySyncState>("disconnected");
  const handyManuallyStoppedRef = useRef(handyManuallyStopped);
  const handyBootstrapKeyRef = useRef<string | null>(null);
  const handyBootstrapInFlightRef = useRef<string | null>(null);
  const pendingVideoActivationTokenRef = useRef(0);

  const [segment, setSegment] = useState<SegmentState>({ kind: "main" });
  const [difficultyOverride, setDifficultyOverride] = useState<{
    roundId: string;
    difficulty: number;
  } | null>(null);
  const [difficultySavingRoundId, setDifficultySavingRoundId] = useState<string | null>(null);
  const [activeVideoUri, setActiveVideoUri] = useState<string | null>(null);
  const [status, setStatus] = useState(t`Preparing playback...`);
  // The original file URI that failed with a decode error. Kept even if the live-conversion
  // fallback fails afterwards, so the message still says the file is damaged.
  const [damagedVideoUri, setDamagedVideoUri] = useState<string | null>(null);
  const [playbackRateLabel, setPlaybackRateLabel] = useState("1.00");
  // The playback timer changes every second; it lives in a tiny store read by leaf
  // components so the tick never re-renders this whole overlay.
  const [playbackTimeLabelStore] = useState(() => createLiveTextStore("0:00 / 0:00"));
  const [formatPlaybackTimeLabel] = useState(createPlaybackTimeLabelFormatter);
  const playbackProgressElementRef = useRef<HTMLDivElement | null>(null);
  const playbackSeekElementRef = useRef<HTMLInputElement | null>(null);
  const playbackProgressRef = useRef(0);
  const [funscriptCount, setFunscriptCount] = useState(0);
  const funscriptPositionRef = useRef<number | null>(null);
  const handyPreviewRef = useRef<HTMLDivElement | null>(null);
  const handyPreviewOrbRef = useRef<HTMLDivElement | null>(null);
  const handyPreviewComparisonRef = useRef<HTMLDivElement | null>(null);
  const handyPreviewPositionsRef = useRef<{
    adjusted: number | null;
    original: number | null;
  }>({ adjusted: null, original: null });
  const funscriptDebugValueRef = useRef<HTMLSpanElement | null>(null);
  const updateHandyPreview = useCallback((adjusted: number | null, original: number | null) => {
    handyPreviewPositionsRef.current = { adjusted, original };
    const rail = handyPreviewRef.current;
    if (!rail) return;
    rail.style.visibility = adjusted === null ? "hidden" : "visible";
    const comparison = handyPreviewComparisonRef.current;
    if (comparison) {
      comparison.style.visibility = adjusted === null || original === null ? "hidden" : "visible";
    }
    if (adjusted === null) return;

    const adjustedTop = 100 - Math.max(0, Math.min(100, adjusted));
    if (handyPreviewOrbRef.current) handyPreviewOrbRef.current.style.top = `${adjustedTop}%`;
    if (!comparison || original === null) return;

    const originalTop = 100 - Math.max(0, Math.min(100, original));
    comparison.style.setProperty("--original-top", `${originalTop}%`);
    comparison.style.setProperty("--gap-top", `${Math.min(adjustedTop, originalTop)}%`);
    comparison.style.setProperty("--gap-height", `${Math.abs(adjustedTop - originalTop)}%`);
    comparison.style.setProperty("--gap-direction", adjustedTop < originalTop ? "180deg" : "0deg");
  }, []);
  const setFunscriptPosition = useCallback(
    (position: number | null) => {
      funscriptPositionRef.current = position;
      if (position === null) updateHandyPreview(null, null);
      if (funscriptDebugValueRef.current) {
        funscriptDebugValueRef.current.textContent =
          typeof position === "number" ? String(Math.trunc(position)) : "-";
      }
    },
    [updateHandyPreview]
  );
  const setPlaybackProgress = useCallback((progress: number) => {
    const clampedProgress = Math.max(0, Math.min(1, progress));
    if (Math.abs(playbackProgressRef.current - clampedProgress) < 0.002) return;
    playbackProgressRef.current = clampedProgress;
    if (playbackSeekElementRef.current) {
      playbackSeekElementRef.current.value = String(clampedProgress);
    }
    playbackProgressElementRef.current?.style.setProperty(
      "transform",
      `scaleX(${clampedProgress})`
    );
  }, []);
  const [randomIntermediaryQueue, setRandomIntermediaryQueue] = useState<IntermediaryTrigger[]>([]);
  const [loadingCountdown, setLoadingCountdown] = useState<number | null>(null);
  const loadingCountdownRef = useRef<number | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string>("");
  const [loadingMedia, setLoadingMedia] = useState<LoadingMediaItem[]>([]);
  const [loadingMediaIndex, setLoadingMediaIndex] = useState(0);
  const [isUiVisible, setIsUiVisible] = useState(true);
  const isUiVisibleRef = useRef(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const moreId = useId();
  const beatSyncBack = useRef<(() => void) | null>(null);
  const registerBeatSyncBack = useCallback((handler: (() => void) | null) => {
    beatSyncBack.current = handler;
  }, []);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const closeMore = useCallback(() => {
    setMoreOpen(false);
    moreButtonRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!moreOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || anyModalDialogOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      closeMore();
    };
    const outside = (event: PointerEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    window.addEventListener("keydown", dismiss, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("keydown", dismiss, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [moreOpen, closeMore]);
  const [beatSyncSlot, setBeatSyncSlot] = useState<HTMLSpanElement | null>(null);
  const [showProgressBarAlways, setShowProgressBarAlways] = useState(initialShowProgressBarAlways);
  const [showAntiPerkBeatbar, setShowAntiPerkBeatbar] = useState(initialShowAntiPerkBeatbar);
  const [showDisconnectedHapticsStatus, setShowDisconnectedHapticsStatus] = useState(
    initialShowDisconnectedHapticsStatus
  );
  const [isRemoteVideoLoading, setIsRemoteVideoLoading] = useState(false);
  const [allowUnsafeMediaOnce, setAllowUnsafeMediaOnce] = useState(false);
  const [pendingCumRoundSummary, setPendingCumRoundSummary] =
    useState<CompletedRoundSummary | null>(null);
  const [activeAntiPerkSequence, setActiveAntiPerkSequence] =
    useState<ActiveAntiPerkSequenceUi | null>(null);
  const activeAntiPerkSequenceRef = useRef<ActiveAntiPerkSequenceUi | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const cumOutcomeRef = useRef<HTMLDivElement | null>(null);
  // True when the cum-outcome dialog was opened by a report during playback (it can be
  // dismissed); false when playback ended and an outcome is mandatory.
  const [cumOutcomeDismissible, setCumOutcomeDismissible] = useState(false);
  const [cumOutcomeRequiredHint, setCumOutcomeRequiredHint] = useState(false);
  const cumOutcomeOpenedAtRef = useRef(0);
  /**
   * The one in-flight cum report, created when a report is made and cleared on every
   * resolution (answer, close, confirm, cancel). Nothing about a report outlives it.
   */
  const activeReportRef = useRef<ActiveCumReport | null>(null);
  /**
   * A pending report suspends device sync exactly like a manual stop does for the sync
   * logic (shouldUseHandySync is false, so the start gate never pauses the video), but
   * without touching the player's real manual-stop state. Cancelling lifts it and the
   * normal sync path takes over (respecting pauses); a real manual stop stays in force.
   */
  // Lives exactly as long as the pending report (until Cancel or the confirmed teardown),
  // not the round: a round ending / auto-rolling under an open dialog must not resume motion.
  // Hosts that never resolve reports (no deferManualLossAnnotation, e.g. multiplayer) keep
  // the old behaviour: the suspension lapses with the round it was made in.
  // State (for the UI) and ref (for async paths) always change together.
  const reportRoundKey = activeRound ? `${activeRound.roundId}:${activeRound.fieldId}` : "board";
  const [reportSuspendedRoundKey, setReportSuspendedRoundKey] = useState<string | null>(null);
  const reportSuspendedRoundKeyRef = useRef<string | null>(null);
  const reportSuspended =
    reportSuspendedRoundKey !== null &&
    (deferManualLossAnnotation || reportSuspendedRoundKey === reportRoundKey);
  const reportSuspendedRef = useRef(false);
  // Bumped on every report: device commands started earlier are discarded before dispatch.
  const motionEpochRef = useRef(0);
  const isReportSuspendedNow = useCallback(() => reportSuspendedRef.current, []);
  const setReportSuspension = useCallback(
    (value: boolean) => {
      reportSuspendedRef.current = value;
      reportSuspendedRoundKeyRef.current = value ? reportRoundKey : null;
      setReportSuspendedRoundKey(value ? reportRoundKey : null);
    },
    [reportRoundKey]
  );
  useEffect(() => {
    if (deferManualLossAnnotation) return;
    if (
      reportSuspendedRoundKeyRef.current !== null &&
      reportSuspendedRoundKeyRef.current !== reportRoundKey
    ) {
      reportSuspendedRef.current = false;
    }
  }, [deferManualLossAnnotation, reportRoundKey]);
  // Resolves a report. `resume` (cancel paths) lifts the device suspension.
  // Every resolution lifts the suspension: on cancel the normal sync path resumes; on an
  // answer / close / confirmed loss the round is ending and its own stop takes over.
  const endReport = useCallback(() => {
    activeReportRef.current = null;
    setReportSuspension(false);
  }, [setReportSuspension]);
  // Focus moves into the outcome dialog and stays there: Cancel for a dismissible report,
  // the heading (nothing pre-selected) when an outcome is required.
  useModalFocusScope({
    open: Boolean(pendingCumRoundSummary),
    containerRef: cumOutcomeRef,
    initialFocusSelector: cumOutcomeDismissible
      ? '[data-controller-focus-id="round-cum-outcome-close"]'
      : "#round-cum-outcome-title",
  });
  // When an open report dialog turns mandatory (the video ended), its focused Cancel
  // button unmounts: move focus to the heading instead of letting it drop to the page.
  useEffect(() => {
    if (!pendingCumRoundSummary || cumOutcomeDismissible) return;
    const container = cumOutcomeRef.current;
    if (!container || container.contains(document.activeElement)) return;
    container
      .querySelector<HTMLElement>("#round-cum-outcome-title")
      ?.focus({ preventScroll: true });
  }, [cumOutcomeDismissible, pendingCumRoundSummary]);

  const [timeline, setTimeline] = useState<Awaited<ReturnType<typeof loadFunscriptTimeline>>>(null);
  const [hardModeFunscriptUri, setHardModeFunscriptUri] = useState<string | null>(null);
  const [isConvertingHardMode, setIsConvertingHardMode] = useState(false);
  const [showHardModeConversionPrompt, setShowHardModeConversionPrompt] = useState(false);
  const [recalculateHardModeDifficulty, setRecalculateHardModeDifficulty] = useState(true);
  const [isRevertingHardMode, setIsRevertingHardMode] = useState(false);
  const [overrideInvertFunscript, setOverrideInvertFunscript] = useState<boolean | null>(null);
  const [isInvertingFunscript, setIsInvertingFunscript] = useState(false);
  const [hardModeStatus, setHardModeStatus] = useState<{
    roundId: string;
    converted: boolean;
  } | null>(null);

  useEffect(() => {
    loadingCountdownRef.current = loadingCountdown;
  }, [loadingCountdown]);

  useEffect(() => {
    setFunscriptPosition(funscriptPositionRef.current);
    const { adjusted, original } = handyPreviewPositionsRef.current;
    updateHandyPreview(adjusted, original);
  }, [handyConnected, setFunscriptPosition, timeline, updateHandyPreview]);

  // A cum request stops haptics only for the round it ends. Without the round
  // in the dependencies, every later round on the board waits for a sync that
  // never starts until the overlay remounts.
  const manualStopRoundKey = activeRound ? `${activeRound.roundId}:${activeRound.fieldId}` : null;
  useEffect(() => {
    handyManuallyStoppedRef.current = handyManuallyStopped;
  }, [handyManuallyStopped, manualStopRoundKey]);
  const [timelineUri, setTimelineUri] = useState<string | null>(null);

  const [handySyncState, setHandySyncState] = useState<HandySyncState>("disconnected");
  const [handySyncError, setHandySyncError] = useState<string | null>(null);
  const [failedVideoUri, setFailedVideoUri] = useState<string | null>(null);
  const [missingLocalUri, setMissingLocalUri] = useState<string | null>(null);
  useEffect(() => {
    if (!isLocalFileVideoUri(failedVideoUri)) return;
    let cancelled = false;
    void mediaHealth
      .getSkipRanges(failedVideoUri)
      .then(({ fileKey }) => {
        if (!cancelled && fileKey === null) setMissingLocalUri(failedVideoUri);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [failedVideoUri]);
  const [missingMediaAutoCloseRemainingSec, setMissingMediaAutoCloseRemainingSec] = useState<
    number | null
  >(null);
  const recoveryRef = useRef(roundRecovery?.initial);
  const interruptionSeekRef = useRef<number | null>(null);
  const recoveringVideoRef = useRef(false);
  const [playlistIndex, setPlaylistIndex] = useState(() => {
    const ids = [...new Set(activeRound?.playlistRoundIds ?? [])];
    return Math.max(0, ids.indexOf(roundRecovery?.initial?.clipId ?? ""));
  });
  const liveSyncKey = JSON.stringify([
    reportRoundKey,
    playlistIndex,
    segment.kind,
    activeVideoUri,
    timelineUri,
    overrideInvertFunscript,
  ]);
  const [liveSync, setLiveSync] = useState<{ key: string; ms: number } | null>(null);
  const applyLiveCorrection = useCallback(
    (ms: number) => {
      setLiveSync(ms === 0 ? null : { key: liveSyncKey, ms });
    },
    [liveSyncKey]
  );
  const liveCorrectionMs = liveSync?.key === liveSyncKey ? liveSync.ms : 0;
  const offsetMs = normalizeHandyOffsetMs(baseOffsetMs + liveCorrectionMs);
  const [awaitingPlaybackUnmute, setAwaitingPlaybackUnmute] = useState(false);
  const { getVideoSrc, ensurePlayableVideo, handleVideoError } = usePlayableVideoFallback(
    undefined,
    `${reportRoundKey}:${playlistIndex}`
  );

  useEffect(() => {
    handyOffsetRevisionRef.current += 1;
    handyForceTimeSyncRef.current = true;
  }, [offsetMs]);

  const recordVideoDiagnosticEvent = useCallback(
    (eventName: string, params: { role: "main" | "intermediary"; src?: string | null }) => {
      void window.electronAPI?.debug?.recordVideoEvent({
        event: eventName,
        role: params.role,
        route: window.location.pathname,
        activeRoundId: activeRound?.roundId ?? null,
        activeFieldId: activeRound?.fieldId ?? null,
        phaseKind: activeRound?.phaseKind ?? null,
        segmentKind: segment.kind,
        loading: loadingCountdown !== null,
        srcScheme: params.src ? params.src.split(":", 1)[0] : null,
        atIso: new Date().toISOString(),
      });
    },
    [
      activeRound?.fieldId,
      activeRound?.phaseKind,
      activeRound?.roundId,
      loadingCountdown,
      segment.kind,
    ]
  );

  const recordDelayedVideoDiagnosticEvent = useCallback(
    (eventName: string, params: { role: "main" | "intermediary"; src?: string | null }) => {
      const key = `${params.role}:${eventName}`;
      if (
        videoDiagnosticTimersRef.current[key] !== null &&
        videoDiagnosticTimersRef.current[key] !== undefined
      ) {
        window.clearTimeout(videoDiagnosticTimersRef.current[key]!);
      }
      videoDiagnosticTimersRef.current[key] = window.setTimeout(() => {
        videoDiagnosticTimersRef.current[key] = null;
        recordVideoDiagnosticEvent(eventName, params);
      }, 2000);
    },
    [recordVideoDiagnosticEvent]
  );

  const clearDelayedVideoDiagnosticEvent = useCallback((role: "main" | "intermediary") => {
    for (const eventName of ["waiting", "stalled"]) {
      const key = `${role}:${eventName}`;
      const timer = videoDiagnosticTimersRef.current[key];
      if (timer !== null && timer !== undefined) {
        window.clearTimeout(timer);
        videoDiagnosticTimersRef.current[key] = null;
      }
    }
  }, []);

  const applyHandyOffsetMs = useCallback(
    (baseTimeMs: number) => Math.max(0, Math.floor(baseTimeMs + offsetMs)),
    [offsetMs]
  );

  const formatHandyOffsetLabel = useCallback(
    (valueMs: number) => `${valueMs >= 0 ? "+" : ""}${valueMs}ms`,
    []
  );

  const activateVideoUri = useCallback(
    (nextVideoUri: string | null) => {
      const activationToken = pendingVideoActivationTokenRef.current + 1;
      pendingVideoActivationTokenRef.current = activationToken;

      if (!nextVideoUri) {
        setActiveVideoUri(null);
        return;
      }

      setActiveVideoUri(null);
      void ensurePlayableVideo(nextVideoUri)
        .catch(() => null)
        .finally(() => {
          if (pendingVideoActivationTokenRef.current !== activationToken) return;
          setActiveVideoUri(nextVideoUri);
        });
    },
    [ensurePlayableVideo]
  );

  useEffect(() => {
    onCompleteBoardSequenceRef.current = onCompleteBoardSequence;
  }, [onCompleteBoardSequence]);

  useEffect(() => {
    if (!continuousMoaningActive) {
      stopContinuousLoop();
      return;
    }
    void startContinuousLoop();
    return () => {
      stopContinuousLoop();
    };
  }, [continuousMoaningActive, startContinuousLoop, stopContinuousLoop]);

  useEffect(() => {
    handySyncStateRef.current = handySyncState;
  }, [handySyncState]);

  useEffect(() => {
    setAllowUnsafeMediaOnce(false);
  }, [activeRound?.fieldId, activeRound?.roundId]);

  useEffect(() => {
    setAwaitingPlaybackUnmute(false);
  }, [activeRound?.fieldId, activeRound?.roundId]);

  useEffect(() => {
    if (!activeRound?.roundId) setPlaylistIndex(0);
    setHardModeFunscriptUri(null);
    setOverrideInvertFunscript(null);
  }, [activeRound?.fieldId, activeRound?.roundId]);

  const playlistRoundIds = useMemo(() => {
    if (!activeRound) return [];
    const ids = activeRound.playlistRoundIds?.length
      ? activeRound.playlistRoundIds
      : [activeRound.roundId];
    return [...new Set(ids.filter(Boolean))];
  }, [activeRound]);

  const activePlaylistRoundId = playlistRoundIds[playlistIndex] ?? playlistRoundIds[0] ?? null;
  const hasNextPlaylistVideo = playlistIndex < playlistRoundIds.length - 1;

  const resolvedRound = useMemo(() => {
    if (!activeRound) return null;
    return installedRounds.find((round) => round.id === activePlaylistRoundId) ?? null;
  }, [activePlaylistRoundId, activeRound, installedRounds]);
  const displayedRoundId = resolvedRound?.id ?? activeRound?.roundId;

  useEffect(() => {
    let cancelled = false;
    if (!resolvedRound) return;
    const roundId = resolvedRound.id;
    void db.round
      .getHardModeFunscriptStatus(roundId)
      .then(({ converted }) => {
        if (!cancelled) setHardModeStatus({ roundId, converted });
      })
      .catch(() => {
        if (!cancelled) setHardModeStatus({ roundId, converted: false });
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedRound]);
  const isHardModeConverted = Boolean(
    hardModeStatus && hardModeStatus.roundId === resolvedRound?.id && hardModeStatus.converted
  );

  const displayedDifficulty =
    difficultyOverride && difficultyOverride.roundId === resolvedRound?.id
      ? difficultyOverride.difficulty
      : (resolvedRound?.difficulty ?? null);
  const isDifficultySaving = difficultySavingRoundId === resolvedRound?.id;

  const updateDisplayedRoundDifficulty = useCallback(
    async (difficulty: number) => {
      if (!resolvedRound || isDifficultySaving || difficulty < 1 || difficulty > 5) return;
      const previousDifficulty = displayedDifficulty;
      setDifficultyOverride({ roundId: resolvedRound.id, difficulty });
      setDifficultySavingRoundId(resolvedRound.id);
      try {
        await db.round.updateDifficulty({ id: resolvedRound.id, difficulty });
      } catch (error) {
        setDifficultyOverride(
          previousDifficulty === null
            ? null
            : { roundId: resolvedRound.id, difficulty: previousDifficulty }
        );
        showToast(error instanceof Error ? error.message : t`Failed to update round.`, "error");
      } finally {
        setDifficultySavingRoundId((savingRoundId) =>
          savingRoundId === resolvedRound.id ? null : savingRoundId
        );
      }
    },
    [displayedDifficulty, isDifficultySaving, resolvedRound, showToast, t]
  );

  useEffect(() => {
    if (!onDifficultyControlChange) return;
    if (!resolvedRound || segment.kind !== "main") {
      onDifficultyControlChange(null);
      return;
    }
    onDifficultyControlChange({
      roundId: resolvedRound.id,
      roundName: resolvedRound.name,
      difficulty: displayedDifficulty,
      saving: isDifficultySaving,
      onChange: (difficulty) => void updateDisplayedRoundDifficulty(difficulty),
    });
    return () => onDifficultyControlChange(null);
  }, [
    displayedDifficulty,
    isDifficultySaving,
    onDifficultyControlChange,
    resolvedRound,
    segment.kind,
    updateDisplayedRoundDifficulty,
  ]);
  const resolvedMainResource = useMemo<PlaybackResource | null>(() => {
    const resource = resolvedRound?.resources[0];
    if (!resource) return null;
    return {
      id: resource.id,
      roundId: resolvedRound.id,
      videoUri: resource.videoUri,
      durationMs: resource.durationMs,
      funscriptUri: hardModeFunscriptUri ?? resource.funscriptUri,
      funscriptOffsetMs: resource.funscriptOffsetMs,
      invertFunscript: overrideInvertFunscript ?? resource.invertFunscript,
      startTime: resolvedRound?.startTime,
      endTime: resolvedRound?.endTime,
      cutRanges: parseRoundCutRangesJson(
        resolvedRound?.cutRangesJson ?? null,
        resolvedRound?.startTime,
        resolvedRound?.endTime
      ),
    };
  }, [hardModeFunscriptUri, overrideInvertFunscript, resolvedRound]);

  const intermediaryVideoUri =
    segment.kind === "intermediary" ? segment.trigger.resource.videoUri : null;

  useEffect(() => {
    setFailedVideoUri(null);
  }, [resolvedMainResource?.videoUri, intermediaryVideoUri]);

  const mainResourceDurationSec = useMemo(() => {
    const durationMs = resolvedRound?.resources[0]?.durationMs;
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
      return null;
    }
    return durationMs / 1000;
  }, [resolvedRound]);

  const resolveMainWindowForDuration = useCallback(
    (durationSec: number) => resolvePlaybackWindowForDuration(resolvedMainResource, durationSec),
    [resolvedMainResource]
  );

  const intermediaryResourcePool = useMemo<PlaybackResource[]>(() => {
    const pool = installedRounds
      .filter((round) => round.type === "Interjection")
      .map<PlaybackResource | null>((round) => {
        const resource = round.resources[0];
        if (!resource) return null;
        return {
          id: resource.id,
          roundId: round.id,
          videoUri: resource.videoUri,
          durationMs: resource.durationMs,
          funscriptUri: resource.funscriptUri,
          funscriptOffsetMs: resource.funscriptOffsetMs,
          startTime: round.startTime,
          endTime: round.endTime,
          cutRanges: parseRoundCutRangesJson(
            round.cutRangesJson ?? null,
            round.startTime,
            round.endTime
          ),
        } satisfies PlaybackResource;
      })
      .filter((resource): resource is PlaybackResource => Boolean(resource));

    if (!resolvedMainResource) return pool;
    return pool.filter((resource) => resource.videoUri !== resolvedMainResource.videoUri);
  }, [installedRounds, resolvedMainResource]);

  const emitPlaybackTelemetry = useCallback(
    (event: RoundPlaybackTelemetryEvent) => onPlaybackTelemetry?.(event),
    [onPlaybackTelemetry]
  );

  const calculateScheduledDurationMs = useCallback(
    (resource: PlaybackResource, durationSec: number) => {
      const bounds = resolvePlaybackWindowForDuration(resource, durationSec);
      const endSec =
        bounds.endSec ?? (Number.isFinite(durationSec) ? durationSec : bounds.startSec);
      let durationMs = Math.max(0, Math.floor((endSec - bounds.startSec) * 1000));
      for (const cut of resource.cutRanges ?? []) {
        const overlapStart = Math.max(cut.startTimeMs, Math.floor(bounds.startSec * 1000));
        const overlapEnd = Math.min(cut.endTimeMs, Math.floor(endSec * 1000));
        durationMs -= Math.max(0, overlapEnd - overlapStart);
      }
      return Math.max(0, durationMs);
    },
    []
  );

  const ensurePlaybackTelemetry = useCallback(
    (role: "main" | "intermediary", video: HTMLVideoElement) => {
      const resource =
        role === "main"
          ? resolvedMainResource
          : segment.kind === "intermediary"
            ? segment.trigger.resource
            : null;
      if (!resource) return null;
      const roundId = resource.roundId ?? (role === "main" ? resolvedRound?.id : null);
      if (!roundId) return null;
      const installedRound = installedRounds.find((round) => round.id === roundId);
      const key = `${activeRound?.fieldId ?? "none"}:${roundId}:${resource.videoUri}`;
      const current = playbackTelemetryRef.current[role];
      if (current && current.id.endsWith(key)) return current;
      if (current) {
        const finished = {
          ...current,
          lastTimeSec: undefined,
          status: "abandoned" as const,
          finishedAtIso: new Date().toISOString(),
        };
        emitPlaybackTelemetry(finished);
      }
      const startedAtIso = new Date().toISOString();
      const event: RoundPlaybackTelemetryEvent & {
        lastTimeSec: number | null;
        lastEmittedAtMs: number;
      } = {
        id: `${crypto.randomUUID()}:${key}`,
        roundId,
        roundName: installedRound?.name ?? activeRound?.roundName ?? roundId,
        roundType: installedRound?.type ?? (role === "intermediary" ? "Interjection" : "Normal"),
        phaseKind: role === "intermediary" ? "interjection" : (activeRound?.phaseKind ?? "normal"),
        nodeId: activeRound?.nodeId ?? null,
        poolId: activeRound?.poolId ?? null,
        startedAtIso,
        scheduledDurationMs: calculateScheduledDurationMs(resource, video.duration),
        watchedDurationMs: 0,
        status: "playing",
        cumOutcome: null,
        lastTimeSec: video.currentTime,
        lastEmittedAtMs: Date.now(),
      };
      playbackTelemetryRef.current[role] = event;
      emitPlaybackTelemetry(event);
      return event;
    },
    [
      activeRound,
      calculateScheduledDurationMs,
      emitPlaybackTelemetry,
      installedRounds,
      resolvedMainResource,
      resolvedRound,
      segment,
    ]
  );

  const trackPlaybackTime = useCallback(
    (role: "main" | "intermediary", video: HTMLVideoElement) => {
      const event = ensurePlaybackTelemetry(role, video);
      if (!event) return;
      const deltaSec = mergeWatchedMediaDelta({
        previousTimeSec: event.lastTimeSec,
        currentTimeSec: video.currentTime,
        seeking: video.seeking,
      });
      event.lastTimeSec = video.currentTime;
      if (deltaSec <= 0) return;
      event.watchedDurationMs += Math.floor(deltaSec * 1000);
      if (Date.now() - event.lastEmittedAtMs < 5_000) return;
      event.lastEmittedAtMs = Date.now();
      emitPlaybackTelemetry(toPublicPlaybackTelemetryEvent(event));
    },
    [emitPlaybackTelemetry, ensurePlaybackTelemetry]
  );

  const finishPlaybackTelemetry = useCallback(
    (
      role: "main" | "intermediary",
      status: RoundPlayStatus,
      cumOutcome?: RoundCumOutcome | null
    ) => {
      const current = playbackTelemetryRef.current[role];
      if (!current) return;
      const finished: RoundPlaybackTelemetryEvent = {
        ...toPublicPlaybackTelemetryEvent(current),
        status,
        cumOutcome: cumOutcome ?? current.cumOutcome,
        finishedAtIso: new Date().toISOString(),
      };
      emitPlaybackTelemetry(finished);
      if (role === "main") lastMainTelemetryRef.current = finished;
      playbackTelemetryRef.current[role] = null;
    },
    [emitPlaybackTelemetry]
  );

  const annotateLastMainCumOutcome = useCallback(
    (cumOutcome: RoundCumOutcome, target?: RoundPlaybackTelemetryEvent | null) => {
      // With a target (the playback that was running when the report was made), annotate
      // that record — even if the video has since ended — using its freshest copy.
      const live = playbackTelemetryRef.current.main;
      const last = lastMainTelemetryRef.current;
      const current = target
        ? live?.id === target.id
          ? live
          : last?.id === target.id
            ? last
            : target
        : (live ?? last);
      if (!current) return;
      const updated: RoundPlaybackTelemetryEvent = {
        ...toPublicPlaybackTelemetryEvent(current),
        cumOutcome,
        finishedAtIso: current.finishedAtIso ?? new Date().toISOString(),
        status: current.status === "playing" ? "completed" : current.status,
      };
      emitPlaybackTelemetry(updated);
      if (!target || last?.id === current.id || !last) lastMainTelemetryRef.current = updated;
      if (
        playbackTelemetryRef.current.main &&
        playbackTelemetryRef.current.main.id === current.id
      ) {
        playbackTelemetryRef.current.main = {
          ...playbackTelemetryRef.current.main,
          cumOutcome,
          status: "completed",
          finishedAtIso: updated.finishedAtIso,
        };
      }
    },
    [emitPlaybackTelemetry]
  );

  const deterministicTestIntermediary = useMemo<PlaybackResource | null>(() => {
    if (!canUseDebugRoundControls) return null;
    return (
      intermediaryResourcePool.find((resource) =>
        resource.videoUri.includes("Fugtrup%20Zelda%20x%20Bokoblin.mp4")
      ) ?? null
    );
  }, [canUseDebugRoundControls, intermediaryResourcePool]);

  const sessionModifiers = useMemo(() => {
    if (!allowAutomaticIntermediaries) return [];
    if (!resolvedMainResource || !currentPlayer) return [];
    return getActivePlaybackModifiers(
      {
        playerPerks: currentPlayer.perks,
        playerAntiPerks: currentPlayer.antiPerks,
        mainResource: resolvedMainResource,
        intermediaryResources: intermediaryResourcePool,
      },
      extraModifiers
    );
  }, [
    allowAutomaticIntermediaries,
    currentPlayer,
    extraModifiers,
    intermediaryResourcePool,
    resolvedMainResource,
  ]);

  const intermediaryQueue = useMemo(() => {
    if (!allowAutomaticIntermediaries) return [];
    if (!resolvedMainResource || !currentPlayer) return [];
    return buildIntermediaryQueue(sessionModifiers, {
      playerPerks: currentPlayer.perks,
      playerAntiPerks: currentPlayer.antiPerks,
      mainResource: resolvedMainResource,
      intermediaryResources: intermediaryResourcePool,
    });
  }, [
    allowAutomaticIntermediaries,
    currentPlayer,
    intermediaryResourcePool,
    resolvedMainResource,
    sessionModifiers,
  ]);

  const fullIntermediaryQueue = useMemo(
    () =>
      [...intermediaryQueue, ...randomIntermediaryQueue].sort(
        (a, b) => a.atProgress - b.atProgress
      ),
    [intermediaryQueue, randomIntermediaryQueue]
  );

  const activeSegmentResource = useMemo<PlaybackResource | null>(() => {
    if (segment.kind === "intermediary") return segment.trigger.resource;
    return resolvedMainResource;
  }, [resolvedMainResource, segment]);
  const activeSegmentRoundName = useMemo(() => {
    if (segment.kind !== "intermediary") return resolvedRound?.name ?? activeRound?.roundName;
    const roundId = segment.trigger.resource.roundId;
    return roundId ? installedRounds.find((round) => round.id === roundId)?.name : undefined;
  }, [activeRound?.roundName, installedRounds, resolvedRound?.name, segment]);

  useEffect(() => {
    if (!activeSegmentResource) {
      setResourceOffsetOverride(null);
      return;
    }
    setResourceOffsetOverride(activeSegmentResource.funscriptOffsetMs ?? null);
  }, [
    activeSegmentResource?.funscriptOffsetMs,
    activeSegmentResource?.id,
    activeSegmentResource?.videoUri,
    setResourceOffsetOverride,
  ]);

  useEffect(() => {
    return () => setResourceOffsetOverride(null);
  }, [setResourceOffsetOverride]);

  const handleSaveOffsetToRound = useCallback(() => {
    const resourceId = activeSegmentResource?.id;
    if (!resourceId || !activeRound) return;

    void db.round
      .updateResourceFunscriptOffset({
        resourceId,
        roundId: activeSegmentResource.roundId ?? activeRound.roundId,
        offsetMs: baseOffsetMs,
      })
      .then(() => {
        setResourceOffsetOverride(baseOffsetMs);
        showToast(t`Offset saved to round.`, "success");
      })
      .catch((error) => {
        console.error("Failed to save funscript offset", error);
        showToast(
          error instanceof Error ? error.message : t`Failed to save offset to round.`,
          "error"
        );
      });
  }, [activeRound, activeSegmentResource, baseOffsetMs, setResourceOffsetOverride, showToast, t]);

  const canSaveOffsetToRound = Boolean(
    activeRound && activeSegmentResource?.id && activeSegmentResource.funscriptUri
  );

  useEffect(() => {
    registerSaveOffsetToRound(canSaveOffsetToRound ? handleSaveOffsetToRound : null);
    return () => registerSaveOffsetToRound(null);
  }, [canSaveOffsetToRound, handleSaveOffsetToRound]);

  const isIntermediaryScreenActive = loadingCountdown !== null;
  const isMainVideoShown = segment.kind === "main" && !isIntermediaryScreenActive;
  // A layout effect, so a callback resolving right after a commit already sees the new state.
  useLayoutEffect(() => {
    mainVideoShownRef.current = isMainVideoShown;
  }, [isMainVideoShown]);
  const handleTimelineSeek = useCallback(
    (progress: number) => {
      if (!allowTimelineSeeking || segment.kind !== "main" || isIntermediaryScreenActive) return;

      const video = mainVideoRef.current;
      if (
        !video ||
        video.readyState < HTMLMediaElement.HAVE_METADATA ||
        !Number.isFinite(video.duration) ||
        video.duration <= 0
      ) {
        return;
      }

      const { startSec, endSec } = resolveMainWindowForDuration(video.duration);
      const windowEndSec = endSec ?? video.duration;
      const windowDurationSec = Math.max(0, windowEndSec - startSec);
      if (windowDurationSec <= 0) return;

      const clampedProgress = Math.max(0, Math.min(1, progress));
      const requestedTimeSec = startSec + windowDurationSec * clampedProgress;
      const cutAdjustedTimeSec =
        skipCutIfNeeded(requestedTimeSec, resolvedMainResource?.cutRanges) ?? requestedTimeSec;
      const playbackWindow = { startSec, endSec: windowEndSec };
      const scrubbedTimeSec = clampToPlaybackWindow(cutAdjustedTimeSec, playbackWindow);
      // Seeking into known damage would stop playback before the frame loop can jump it.
      const damageJumpSec =
        mainPlaysOriginalFileRef.current && isDirectLocalVideoSrc(video.currentSrc || video.src)
          ? findKnownRangeJump(scrubbedTimeSec, knownDamageRangesRef.current)
          : null;
      const targetTimeSec =
        damageJumpSec === null
          ? scrubbedTimeSec
          : clampToPlaybackWindow(damageJumpSec, playbackWindow);

      video.currentTime = targetTimeSec;
      forceHandySyncMsRef.current = Math.max(0, targetTimeSec * 1000);
      handyForceTimeSyncRef.current = true;

      const elapsedInWindowSec =
        getEffectiveElapsedMs(
          targetTimeSec * 1000,
          startSec * 1000,
          resolvedMainResource?.cutRanges
        ) / 1000;
      const effectiveDurationSec =
        getEffectiveDurationMs(
          startSec * 1000,
          windowEndSec * 1000,
          resolvedMainResource?.cutRanges
        ) / 1000;
      const effectiveProgress =
        effectiveDurationSec > 0
          ? Math.max(0, Math.min(1, elapsedInWindowSec / effectiveDurationSec))
          : 0;

      setPlaybackProgress(effectiveProgress);
      playbackTimeLabelStore.set(formatPlaybackTimeLabel(elapsedInWindowSec, effectiveDurationSec));
    },
    [
      allowTimelineSeeking,
      isIntermediaryScreenActive,
      resolveMainWindowForDuration,
      resolvedMainResource?.cutRanges,
      segment.kind,
      setPlaybackProgress,
      formatPlaybackTimeLabel,
      playbackTimeLabelStore,
    ]
  );
  const resolvedMainVideoSrc = resolvedMainResource
    ? getVideoSrc(resolvedMainResource.videoUri)
    : undefined;
  const isMainVideoKnownDamaged =
    damagedVideoUri !== null && damagedVideoUri === resolvedMainResource?.videoUri;
  // The patch is for the original file: a cached or live conversion already decoded around
  // its damage, so its times must not be skipped or reported against the original.
  const mainPlaysOriginalFile = Boolean(
    resolvedMainResource && resolvedMainVideoSrc === resolvedMainResource.videoUri
  );
  useEffect(() => {
    mainPlaysOriginalFileRef.current = mainPlaysOriginalFile;
  }, [mainPlaysOriginalFile]);
  const isPlayingOriginalFile = useCallback(
    (video: HTMLVideoElement | null | undefined) =>
      Boolean(video) &&
      mainPlaysOriginalFileRef.current &&
      isDirectLocalVideoSrc(video!.currentSrc || video!.src),
    []
  );
  const resolvedIntermediaryVideoSrc =
    segment.kind === "intermediary" ? getVideoSrc(segment.trigger.resource.videoUri) : undefined;
  const activeResolvedVideoSrc = activeSegmentResource
    ? (getVideoSrc(activeSegmentResource.videoUri) ?? null)
    : null;
  const isResolvedMainVideoRemote = useMemo(
    () =>
      Boolean(
        resolvedMainVideoSrc &&
        (/^https?:\/\//i.test(resolvedMainVideoSrc) ||
          resolvedMainVideoSrc.startsWith("app://external/"))
      ),
    [resolvedMainVideoSrc]
  );
  const isResolvedIntermediaryVideoRemote = useMemo(
    () =>
      Boolean(
        resolvedIntermediaryVideoSrc &&
        (/^https?:\/\//i.test(resolvedIntermediaryVideoSrc) ||
          resolvedIntermediaryVideoSrc.startsWith("app://external/"))
      ),
    [resolvedIntermediaryVideoSrc]
  );
  const isActiveResolvedVideoRemote = useMemo(
    () => (segment.kind === "main" ? isResolvedMainVideoRemote : isResolvedIntermediaryVideoRemote),
    [isResolvedIntermediaryVideoRemote, isResolvedMainVideoRemote, segment.kind]
  );

  useEffect(() => {
    if (isActiveResolvedVideoRemote) return;
    setIsRemoteVideoLoading(false);
  }, [activeResolvedVideoSrc, isActiveResolvedVideoRemote]);

  const handlePlayableVideoError = useCallback(
    async (originalUri: string | null | undefined, failedSrc: string | null | undefined) => {
      if (!originalUri) return;
      const srcBeforeFallback = getVideoSrc(originalUri);
      const fallback = await handleVideoError(originalUri);
      // Only retry when the fallback is a different source. Stash and other stream URIs
      // resolve to themselves, so treating that as a fix left a stream that broke mid-video
      // stuck forever with no way to end the round.
      if (fallback && fallback !== srcBeforeFallback && fallback !== failedSrc) {
        setFailedVideoUri(null);
        return;
      }
      setMissingLocalUri(null);
      setFailedVideoUri(failedSrc || srcBeforeFallback || originalUri);
    },
    [getVideoSrc, handleVideoError]
  );

  // A red toast each time damaged parts are skipped, at most one per few seconds so a run of
  // nearby skips (the back-off sequence) reads as one event.
  const showDamageSkipNotice = useCallback(
    (atSec: number) => {
      const now = Date.now();
      if (now - lastDamageToastAtRef.current < DAMAGE_SKIP_TOAST_THROTTLE_MS) return;
      lastDamageToastAtRef.current = now;
      const at = formatSkipTime(atSec);
      showToast(t`Skipped damaged parts of the video file at ${at}`, "error");
    },
    [showToast, t]
  );

  const jumpPastKnownDamage = useCallback(
    (
      video: HTMLVideoElement,
      targetSec: number,
      window: { startSec: number; endSec: number | null }
    ) => {
      if (!isPlayingOriginalFile(video)) return targetSec;
      const jumpSec = findKnownRangeJump(targetSec, knownDamageRangesRef.current);
      return jumpSec === null ? targetSec : clampToPlaybackWindow(jumpSec, window);
    },
    [isPlayingOriginalFile]
  );

  // Each new main video starts with a fresh back-off and the damage map known for its file.
  const mainOriginalVideoUri = resolvedMainResource?.videoUri ?? null;
  // Every playlist entry looks the ranges up again, even for the same video: the file may have
  // been replaced (e.g. a download finished) since the previous entry played it.
  const mainPlaybackEntryKey = `${activeRound?.roundId}:${activeRound?.fieldId}:${playlistIndex}`;
  useEffect(() => {
    damageSkipStateRef.current = createDamageSkipState();
    knownDamageRangesRef.current = [];
    mainHadPlayableDataRef.current = false;
    damageResumeSyncPendingRef.current = false;
    openDamageRangeRef.current = null;
    mainFileKeyRef.current = null;
    skipRangesLoadRef.current = null;
    const generation = ++skipRangesGenerationRef.current;
    if (!isLocalFileVideoUri(mainOriginalVideoUri)) return;
    const isCurrent = () => skipRangesGenerationRef.current === generation;
    const load = Promise.resolve()
      .then(() => mediaHealth.getSkipRanges(mainOriginalVideoUri))
      .then((result) => {
        if (!isCurrent() || !result || !Array.isArray(result.ranges)) return;
        // Merge: a skip may already have been recorded while this request was in flight.
        knownDamageRangesRef.current = [...result.ranges, ...knownDamageRangesRef.current];
        mainFileKeyRef.current = result.fileKey;
      })
      .catch(() => {})
      .finally(() => {
        if (isCurrent()) skipRangesLoadRef.current = null;
      });
    skipRangesLoadRef.current = load;
    return () => {
      skipRangesGenerationRef.current += 1;
    };
  }, [mainOriginalVideoUri, mainPlaybackEntryKey]);

  /**
   * Chromium ends playback for good at a packet it cannot decode. For a local file that
   * already played, reload it and resume a little past the damage instead of ending the
   * round, and remember the spot so the next playthrough jumps over it smoothly.
   * Returns false when the error is not damage (e.g. the file cannot be opened at all).
   */
  const failMainVideo = useCallback(() => {
    const video = mainVideoRef.current;
    const originalUri = resolvedMainResource?.videoUri;
    if (!originalUri) return;
    finishPlaybackTelemetry("main", "abandoned");
    damageResumeSyncPendingRef.current = false;
    // Only the original file can be "damaged"; a failed live conversion is not.
    if (video?.error?.code === MEDIA_ERR_DECODE && isPlayingOriginalFile(video)) {
      setDamagedVideoUri(originalUri);
    }
    if (originalUri.startsWith("app://external/stash?") && video && video.currentTime > 0) {
      pendingVideoSeekSecRef.current = video.currentTime;
    }
    void handlePlayableVideoError(originalUri, video?.currentSrc);
  }, [
    finishPlaybackTelemetry,
    handlePlayableVideoError,
    isPlayingOriginalFile,
    resolvedMainResource?.videoUri,
  ]);

  /** Remembers damage for this playthrough and saves it for the file's next one. */
  const rememberMainDamage = useCallback((originalUri: string, range: SkipRange) => {
    knownDamageRangesRef.current = [...knownDamageRangesRef.current, range];
    // The file key arrives with the skip ranges; wait for it so the report is not dropped.
    const generation = skipRangesGenerationRef.current;
    void Promise.resolve(skipRangesLoadRef.current)
      .then(() => {
        if (skipRangesGenerationRef.current !== generation || !mainFileKeyRef.current) return;
        const fileKey = mainFileKeyRef.current;
        return Promise.all(
          splitForReport(range).map((piece) =>
            mediaHealth.reportPlaybackDamage(originalUri, piece, fileKey)
          )
        );
      })
      .catch(() => {});
  }, []);

  const resumePastDamagedMainVideo = useCallback((): boolean => {
    const video = mainVideoRef.current;
    const originalUri = resolvedMainResource?.videoUri;
    if (!video || !originalUri) return false;
    if (video.error?.code !== MEDIA_ERR_DECODE) return false;
    // A conversion (live or cached) already decodes around damage itself.
    if (!isPlayingOriginalFile(video)) return false;

    const reloadAt = (resumeAtSec: number, skippedFromSec: number) => {
      showDamageSkipNotice(skippedFromSec);
      setFailedVideoUri(null);
      pendingVideoSeekSecRef.current = resumeAtSec;
      damageResumeSyncPendingRef.current = true;
      video.load();
    };

    // Unexpected damage: skip a little further each time it repeats (see damagedMediaSkip.ts).
    const resumeWithBackoff = (): boolean => {
      // Where the pending reload was sent; read before the decision moves it on.
      const pendingTargetSec = damageSkipStateRef.current.lastResumeAtSec;
      const durationSec =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const playbackWindow = resolveMainWindowForDuration(durationSec);
      const decision = decideDamageSkip(damageSkipStateRef.current, {
        errorAtSec: video.currentTime,
        endSec: playbackWindow.endSec ?? (durationSec > 0 ? durationSec : null),
        hadPlayableData: mainHadPlayableDataRef.current,
        resumePending: damageResumeSyncPendingRef.current,
      });
      if (decision.action !== "resume") return false;

      // A reload that failed before it got to the spot it was sent to (no metadata yet, or
      // not seeking there yet) is retried further on, but nothing is remembered as damage
      // nobody saw.
      const reachedTarget =
        !damageResumeSyncPendingRef.current ||
        (video.readyState >= HTMLMediaElement.HAVE_METADATA &&
          pendingTargetSec !== null &&
          Math.abs(video.currentTime - pendingTargetSec) <= 1);
      if (!reachedTarget) {
        reloadAt(decision.resumeAtSec, decision.skippedFromSec);
        return true;
      }

      // The reload got to its target and failed there: everything the failed reloads before
      // it skipped, since the last recorded damage, was skipped too.
      const openRange = openDamageRangeRef.current;
      if (openRange && decision.skippedFromSec > openRange.endSec + 0.5) {
        rememberMainDamage(originalUri, {
          startSec: openRange.endSec,
          endSec: decision.skippedFromSec,
        });
      }
      const range = { startSec: decision.skippedFromSec, endSec: decision.resumeAtSec };
      rememberMainDamage(originalUri, range);
      openDamageRangeRef.current = range;
      reloadAt(decision.resumeAtSec, decision.skippedFromSec);
      return true;
    };

    // Nothing played yet: the start itself is damaged. A full check may already know where
    // the file becomes playable, even if that answer is still on its way. Only once: if the
    // reload fails as well, the bounded back-off below takes over.
    if (!mainHadPlayableDataRef.current && !damageResumeSyncPendingRef.current) {
      const errorAtSec = video.currentTime;
      const knownJumpSec = () => findKnownRangeJump(errorAtSec, knownDamageRangesRef.current);
      const jumpPastKnownRange = (jumpSec: number) => {
        noteKnownRangeResume(damageSkipStateRef.current, jumpSec);
        reloadAt(jumpSec, errorAtSec);
      };
      const jumpSec = knownJumpSec();
      if (jumpSec !== null) {
        jumpPastKnownRange(jumpSec);
        return true;
      }
      const pendingLoad = skipRangesLoadRef.current;
      if (pendingLoad) {
        const generation = skipRangesGenerationRef.current;
        const roundGeneration = damageRoundGenerationRef.current;
        // A lookup stuck on an unreachable drive must not leave the player hanging.
        let giveUpTimer = 0;
        const giveUpAfter = new Promise<void>((resolve) => {
          giveUpTimer = window.setTimeout(resolve, SKIP_RANGES_WAIT_MS);
        });
        void Promise.race([pendingLoad, giveUpAfter]).then(() => {
          window.clearTimeout(giveUpTimer);
          // Stale once the video or the round changed (the next playlist entry can reuse it).
          if (
            skipRangesGenerationRef.current !== generation ||
            damageRoundGenerationRef.current !== roundGeneration
          ) {
            return;
          }
          // Meanwhile the player may have moved on (e.g. to a working conversion).
          if (
            mainVideoRef.current !== video ||
            video.error?.code !== MEDIA_ERR_DECODE ||
            !isPlayingOriginalFile(video)
          ) {
            return;
          }
          if (!mainVideoShownRef.current) {
            mainErrorWhileHiddenRef.current = true;
            return;
          }
          const lateJumpSec = knownJumpSec();
          if (lateJumpSec !== null) jumpPastKnownRange(lateJumpSec);
          else if (!resumeWithBackoff()) failMainVideo();
        });
        return true;
      }
    }

    return resumeWithBackoff();
  }, [
    failMainVideo,
    isPlayingOriginalFile,
    rememberMainDamage,
    resolveMainWindowForDuration,
    resolvedMainResource?.videoUri,
    showDamageSkipNotice,
  ]);

  const hasUsableActiveTimeline =
    Boolean(activeSegmentResource?.funscriptUri) &&
    timelineUri === activeSegmentResource?.funscriptUri &&
    (timeline?.actions.length ?? 0) > 0;
  const hapticsConfig = useMemo<HapticsTargetConfig>(() => {
    if (activeDeviceTargets.length === 1) {
      const config = activeDeviceTargets[0]!.config;
      return config.provider === "multifunplayer"
        ? {
            ...config,
            videoUri: activeSegmentResource?.videoUri,
            scriptUri: activeSegmentResource?.funscriptUri,
            roundName: activeSegmentRoundName,
          }
        : config;
    }
    if (activeDeviceTargets.length > 1) {
      return {
        provider: "group",
        devices: activeDeviceTargets.map((device) => ({
          ...device,
          config:
            device.config.provider === "multifunplayer"
              ? {
                  ...device.config,
                  videoUri: activeSegmentResource?.videoUri,
                  scriptUri: activeSegmentResource?.funscriptUri,
                  roundName: activeSegmentRoundName,
                }
              : device.config,
        })),
      };
    }
    if (hapticsProvider === "multifunplayer")
      return {
        provider: "multifunplayer",
        stroke: { min: strokeMin, max: strokeMax, minAbsolute: null, maxAbsolute: null },
        videoUri: activeSegmentResource?.videoUri,
        scriptUri: activeSegmentResource?.funscriptUri,
        roundName: activeSegmentRoundName,
      };
    if (hapticsProvider === "intiface") {
      return {
        provider: "intiface",
        websocketUrl: intifaceWebsocketUrl,
        deviceName: intifaceDeviceName,
        deviceIndex: intifaceDeviceIndex,
        stroke: {
          min: strokeMin,
          max: strokeMax,
          minAbsolute: null,
          maxAbsolute: null,
        },
        vibrationSensitivity: intifaceVibrationSensitivity,
        funscriptRateLimitEnabled,
        funscriptMaxRate,
        funscriptRdpEpsilon,
      };
    }
    if (hapticsProvider === "tcode") {
      return {
        provider: "tcode",
        transport: tcodeTransport,
        serialPath: tcodeSerialPath,
        baudRate: tcodeBaudRate,
        websocketHost: tcodeWebsocketHost,
        websocketUrl: tcodeWebsocketUrl,
        udpHost: tcodeUdpHost,
        precision: tcodePrecision,
        axis: tcodeAxis,
        stroke: {
          min: strokeMin,
          max: strokeMax,
          minAbsolute: null,
          maxAbsolute: null,
        },
      };
    }

    return {
      provider: "thehandy",
      connectionKey: connectionKey.trim(),
      appApiKey: appApiKey.trim(),
      appApiKeyOverride,
      localIp,
      funscriptRateLimitEnabled,
      funscriptMaxRate,
      funscriptRdpEpsilon,
    };
  }, [
    activeSegmentResource?.videoUri,
    activeSegmentResource?.funscriptUri,
    activeSegmentRoundName,
    activeDeviceTargets,
    appApiKey,
    appApiKeyOverride,
    connectionKey,
    funscriptRateLimitEnabled,
    funscriptMaxRate,
    funscriptRdpEpsilon,
    hapticsProvider,
    intifaceDeviceIndex,
    intifaceDeviceName,
    intifaceVibrationSensitivity,
    intifaceWebsocketUrl,
    localIp,
    strokeMax,
    strokeMin,
    tcodeAxis,
    tcodeBaudRate,
    tcodePrecision,
    tcodeSerialPath,
    tcodeTransport,
    tcodeUdpHost,
    tcodeWebsocketHost,
    tcodeWebsocketUrl,
  ]);
  const hasRequiredHapticsConnection =
    activeDeviceTargets.length > 0 ||
    hapticsProvider === "intiface" ||
    hapticsProvider === "multifunplayer" ||
    (hapticsProvider === "tcode" &&
      (tcodeTransport === "serial"
        ? tcodeSerialPath.trim().length > 0
        : tcodeTransport === "udp"
          ? tcodeUdpHost.trim().length > 0
          : tcodeWebsocketUrl.trim().length > 0)) ||
    (connectionKey.trim().length > 0 && appApiKey.trim().length > 0);
  const hapticsPushIntervalMs =
    activeDeviceTargets.some((device) => device.config.provider === "intiface") ||
    (activeDeviceTargets.length === 0 && hapticsProvider === "intiface")
      ? INTIFACE_PUSH_INTERVAL_MS
      : HANDY_PUSH_INTERVAL_MS;

  const shouldUseHandySync =
    hasUsableActiveTimeline &&
    handyConnected &&
    !handyManuallyStopped &&
    !reportSuspended &&
    hasRequiredHapticsConnection;
  const isWaitingForHandyStart = shouldUseHandySync && handySyncState !== "synced";
  const shouldGatePlaybackForHandyStart =
    shouldUseHandySync &&
    handySyncState !== "synced" &&
    (forceHandySyncMsRef.current !== null || handyBootstrapKeyRef.current === null);
  const handyWaitHint =
    handySyncState === "error"
      ? t`The device reported a sync error. Retrying handshake...`
      : handySyncState === "connecting"
        ? t`Aligning timeline with haptics before playback starts.`
        : t`Preparing haptics synchronization.`;
  const isOnlyNoRest = useMemo(
    () => idleBoardSequence === "no-rest" && !activeRound && !boardSequence,
    [idleBoardSequence, activeRound, boardSequence]
  );

  const fallbackLoadingMedia = useMemo<LoadingMediaItem[]>(
    () =>
      intermediaryResourcePool.slice(0, 24).map((resource, index) => ({
        id: `fallback-${index}-${resource.videoUri}`,
        source: "fallback",
        url: getVideoSrc(resource.videoUri) ?? resource.videoUri,
        previewUrl: null,
      })),
    [getVideoSrc, intermediaryResourcePool]
  );

  useEffect(() => {
    const originalUri = activeSegmentResource?.videoUri;
    if (!originalUri) return;
    if (isLocalVideoUriForFallback(originalUri)) {
      let cancelled = false;
      void ensurePlayableVideo(originalUri).then(() => {
        if (cancelled) return;
      });
      return () => {
        cancelled = true;
      };
    }
    if (!isWebsiteVideoProxySrc(activeResolvedVideoSrc)) return;

    let cancelled = false;
    let timeoutId: number | null = null;

    const pollForCachedPlayback = async () => {
      const resolved = await ensurePlayableVideo(originalUri);
      if (cancelled || resolved) return;
      timeoutId = window.setTimeout(() => {
        void pollForCachedPlayback();
      }, 2500);
    };

    void pollForCachedPlayback();

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [activeResolvedVideoSrc, activeSegmentResource?.videoUri, ensurePlayableVideo]);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const clearLoadingMediaTimers = useCallback(() => {
    if (loadingRotateTimerRef.current !== null) {
      window.clearInterval(loadingRotateTimerRef.current);
      loadingRotateTimerRef.current = null;
    }
    loadingFetchTokenRef.current += 1;
  }, []);

  const clearUiHideTimer = useCallback(() => {
    if (uiHideTimerRef.current !== null) {
      window.clearTimeout(uiHideTimerRef.current);
      uiHideTimerRef.current = null;
    }
  }, []);

  // Mirrors manualPauseTimerRef for the UI (Resync is disabled during a paid pause).
  const [manualPauseActive, setManualPauseActive] = useState(false);
  const [manualPauseEndsAtMs, setManualPauseEndsAtMs] = useState(0);
  const clearManualPauseTimer = useCallback(() => {
    if (manualPauseTimerRef.current !== null) {
      window.clearTimeout(manualPauseTimerRef.current);
      manualPauseTimerRef.current = null;
    }
    setManualPauseActive(false);
  }, []);

  const clearGeneratedSequenceTimer = useCallback(() => {
    generatedSequenceSyncTokenRef.current += 1;
    if (generatedSequenceTimerRef.current !== null) {
      window.clearInterval(generatedSequenceTimerRef.current);
      generatedSequenceTimerRef.current = null;
    }
  }, []);

  const clearAntiPerkBeatUi = useCallback(() => {
    activeAntiPerkSequenceRef.current = null;
    setActiveAntiPerkSequence(null);
  }, []);

  useEffect(() => {
    const existing = loadingMediaCacheRef.current.get(booruSearchPrompt);
    if (existing && existing.length > 0) return;

    let cancelled = false;
    void getCachedBooruMedia(booruSearchPrompt).then((cachedMedia) => {
      if (cancelled || cachedMedia.length === 0) return;
      loadingMediaCacheRef.current.set(booruSearchPrompt, cachedMedia);
    });

    return () => {
      cancelled = true;
    };
  }, [booruSearchPrompt]);

  const showUiTemporarily = useCallback(
    (durationMs: number) => {
      clearUiHideTimer();
      setIsUiVisible(true);
      isUiVisibleRef.current = true;
      const hideLater = () => {
        uiHideTimerRef.current = window.setTimeout(() => {
          // Stay visible while a paid pause counts down on the toolbar, or while keyboard /
          // controller focus is inside a player control (focus left by a mouse click does
          // not pin it).
          if (
            manualPauseTimerRef.current !== null ||
            ((toolbarRef.current?.contains(document.activeElement) ||
              document.activeElement?.closest("[data-live-sync-control]")) &&
              getInputModality() !== "pointer")
          ) {
            hideLater();
            return;
          }
          isUiVisibleRef.current = false;
          setMoreOpen(false);
          setIsUiVisible(false);
        }, durationMs);
      };
      hideLater();
    },
    [clearUiHideTimer]
  );

  const resetHandySync = useCallback(
    (nextState: HandySyncState, message: string | null = null) => {
      handySessionGenerationRef.current += 1;
      handySessionRef.current = null;
      handySessionConfigRef.current = null;
      handyInitPromiseRef.current = null;
      handyPushInFlightRef.current = false;
      handyLastPushAtRef.current = 0;
      handyLastPushPosRef.current = null;
      handyLastSuccessAtRef.current = 0;
      setHandySyncState(nextState);
      setHandySyncError(message);
      setSyncStatus({ synced: false, error: message });
    },
    [setSyncStatus]
  );

  const disconnectHandySessionIfNeeded = useCallback(async () => {
    handySessionGenerationRef.current += 1;
    handyInitPromiseRef.current = null;
    const session = handySessionRef.current;
    if (!session) {
      await handyTeardownPromiseRef.current;
      return;
    }
    const config = handySessionConfigRef.current ?? hapticsConfig;
    handySessionRef.current = null;
    handySessionConfigRef.current = null;
    const teardown = handyTeardownPromiseRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await disconnectHapticsSession(config, session);
        } catch {
          // ignore teardown failures
        }
      });
    handyTeardownPromiseRef.current = teardown;
    await teardown;
  }, [hapticsConfig]);
  disconnectHandySessionRef.current = disconnectHandySessionIfNeeded;

  const abortHandySyncLocally = useCallback(
    (options?: { manualStop?: boolean }) => {
      handySessionGenerationRef.current += 1;
      if (options?.manualStop !== false) handyManuallyStoppedRef.current = true;
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      handyPushInFlightRef.current = false;
      forceHandySyncMsRef.current = null;
      setHandySyncState("disconnected");
      setHandySyncError(null);
      setSyncStatus({ synced: false, error: null });
    },
    [setSyncStatus]
  );

  const stopHandyIfNeeded = useCallback(async () => {
    if (!handyConnected) return;
    if (!hasRequiredHapticsConnection) return;
    const session = handySessionRef.current;
    if (!session) return;
    try {
      await stopHapticsPlayback(hapticsConfig, session);
    } catch {
      // ignore teardown failures
    }
  }, [handyConnected, hapticsConfig, hasRequiredHapticsConnection]);

  const pauseHandyIfNeeded = useCallback(async () => {
    if (!handyConnected) return;
    if (!hasRequiredHapticsConnection) return;
    const session = handySessionRef.current;
    if (!session) return;
    const config = handySessionConfigRef.current ?? hapticsConfig;
    try {
      await pauseHapticsPlayback(config, session);
    } catch {
      // ignore teardown failures
    }
  }, [handyConnected, hapticsConfig, hasRequiredHapticsConnection]);

  const handleMainVideoError = useCallback(() => {
    // Skipping past damage keeps the same play going, so it is not "abandoned".
    if (resumePastDamagedMainVideo()) {
      // The video stalls until the reload lands; play() resumes the device.
      void pauseHandyIfNeeded();
      return;
    }
    failMainVideo();
  }, [failMainVideo, pauseHandyIfNeeded, resumePastDamagedMainVideo]);

  // The main video stays loaded behind an interjection or a transition screen; an error it
  // raised meanwhile is handled when it is shown again, so whatever plays (and drives the
  // device) in between is left alone.
  useEffect(() => {
    if (!isMainVideoShown || !mainErrorWhileHiddenRef.current) return;
    mainErrorWhileHiddenRef.current = false;
    if (mainVideoRef.current?.error) handleMainVideoError();
  }, [isMainVideoShown, handleMainVideoError]);

  const resumeHandyIfNeeded = useCallback(async () => {
    if (!handyConnected) return;
    if (!hasRequiredHapticsConnection) return;
    const isCurrent = createMotionGuard(
      handyManuallyStoppedRef,
      reportSuspendedRef,
      motionEpochRef
    );
    if (!isCurrent()) return;
    const session = handySessionRef.current;
    if (!session) return;
    const config = handySessionConfigRef.current ?? hapticsConfig;
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;

    try {
      const timeMs = Math.max(0, video.currentTime * 1000);
      const effectiveTimeMs = applyHandyOffsetMs(timeMs);
      const playbackRate = video.playbackRate ?? 1;
      if (!isCurrent()) return;

      await resumeHapticsPlayback(config, session, effectiveTimeMs, playbackRate);
    } catch {
      // ignore resume failures
    }
  }, [
    applyHandyOffsetMs,
    handyConnected,
    handyManuallyStopped,
    hapticsConfig,
    hasRequiredHapticsConnection,
    segment.kind,
  ]);

  const ensureHandySession = useCallback(async (): Promise<AnyHapticsSession | null> => {
    if (!handyConnected) return null;
    if (!hasRequiredHapticsConnection) return null;

    await handyTeardownPromiseRef.current.catch(() => undefined);
    const now = Date.now();
    const existing = handySessionRef.current;
    if (existing && existing.expiresAtMs - now > HAPTICS_SESSION_RENEW_MARGIN_MS) {
      return existing;
    }
    // A session that is still valid keeps playing while its renewal runs.
    const current = existing && existing.expiresAtMs > now ? existing : null;
    if (handyInitPromiseRef.current) {
      return current ?? handyInitPromiseRef.current;
    }

    if (!current) {
      setHandySyncState("connecting");
      setHandySyncError(null);
    }

    const generation = handySessionGenerationRef.current;
    const initPromise = createHapticsSession(hapticsConfig, existing)
      .then((session) => {
        if (handySessionGenerationRef.current !== generation) {
          // Session creation only obtains credentials and samples server time;
          // it does not own the device's HSP stream yet. Stopping this stale
          // session could stop a newer round that already completed setup.
          return null;
        }
        handySessionRef.current = session;
        handySessionConfigRef.current = hapticsConfig;
        return session;
      })
      .catch((error) => {
        // A stale (superseded) session attempt must not reset the newer sync state.
        if (handySessionGenerationRef.current !== generation) return null;
        const message =
          error instanceof Error ? error.message : t`Failed to initialize haptics session.`;
        resetHandySync("error", message);
        return null;
      })
      .finally(() => {
        if (handyInitPromiseRef.current === initPromise) {
          handyInitPromiseRef.current = null;
        }
      });

    handyInitPromiseRef.current = initPromise;
    return current ?? initPromise;
  }, [handyConnected, hapticsConfig, hasRequiredHapticsConnection, resetHandySync]);

  const createActiveAntiPerkSequenceUi = useCallback(
    (sequenceId: AntiPerkSequenceId): ActiveAntiPerkSequenceUi => {
      const definition = getAntiPerkSequenceDefinition(sequenceId);
      const durationMs = definition.durationSec * 1000;
      const actions = definition.createActions(durationMs);
      const beatbarBeats = definition.createBeatbarBeats(actions);
      const startedAtMs = performance.now();
      return {
        id: sequenceId,
        definition,
        durationMs,
        startedAtMs,
        actions,
        beatbarBeats,
      };
    },
    []
  );

  const startGeneratedSequenceSync = useCallback(
    (input: {
      sequenceId: AntiPerkSequenceId;
      durationMs: number;
      actions: FunscriptAction[];
      startedAtMs: number;
      loop?: boolean;
    }) => {
      clearGeneratedSequenceTimer();
      if (!handyConnected) return;
      if (!hasRequiredHapticsConnection) return null;

      const syncToken = generatedSequenceSyncTokenRef.current;
      const sourceId = `anti-${input.sequenceId}-${Date.now()}`;
      let preloadStarted = false;
      let syncInFlight = false;
      let queuedElapsedMs: number | null = null;

      const getCurrentElapsedMs = () => {
        const rawElapsedMs = Math.max(0, Math.floor(performance.now() - input.startedAtMs));
        return input.loop
          ? input.durationMs > 0
            ? rawElapsedMs % input.durationMs
            : 0
          : Math.max(0, Math.min(input.durationMs, rawElapsedMs));
      };

      const runSync = (elapsedMs: number) => {
        const motionEpochAtStart = motionEpochRef.current;
        if (generatedSequenceSyncTokenRef.current !== syncToken) return;
        if (
          deviceMotionBlocked(
            handyManuallyStoppedRef,
            reportSuspendedRef,
            motionEpochRef,
            motionEpochAtStart
          )
        )
          return;
        if (syncInFlight) {
          queuedElapsedMs = elapsedMs;
          return;
        }

        syncInFlight = true;
        void (async () => {
          try {
            if (
              deviceMotionBlocked(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef,
                motionEpochAtStart
              )
            )
              return;
            const session = await ensureHandySession();
            if (
              !session ||
              generatedSequenceSyncTokenRef.current !== syncToken ||
              deviceMotionBlocked(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef,
                motionEpochAtStart
              )
            ) {
              return;
            }
            if (!preloadStarted) {
              preloadStarted = true;
              if (
                ("loadedScriptId" in session && session.loadedScriptId !== null) ||
                ("activeScriptId" in session && session.activeScriptId !== null) ||
                ("streamedPoints" in session && session.streamedPoints !== null)
              ) {
                await stopHapticsPlayback(hapticsConfig, session);
                if (
                  generatedSequenceSyncTokenRef.current !== syncToken ||
                  deviceMotionBlocked(
                    handyManuallyStoppedRef,
                    reportSuspendedRef,
                    motionEpochRef,
                    motionEpochAtStart
                  )
                ) {
                  return;
                }
              }
              await preloadHapticsScript(hapticsConfig, session, sourceId, input.actions, 0);
              if (
                generatedSequenceSyncTokenRef.current !== syncToken ||
                deviceMotionBlocked(
                  handyManuallyStoppedRef,
                  reportSuspendedRef,
                  motionEpochRef,
                  motionEpochAtStart
                )
              ) {
                return;
              }
            }
            const effectiveElapsedMs = getCurrentElapsedMs();
            if (
              generatedSequenceSyncTokenRef.current !== syncToken ||
              deviceMotionBlocked(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef,
                motionEpochAtStart
              )
            ) {
              return;
            }
            const syncResult = await sendHapticsSync(
              hapticsConfig,
              session,
              effectiveElapsedMs,
              1,
              sourceId,
              input.actions,
              {
                isCurrent: createMotionGuard(
                  handyManuallyStoppedRef,
                  reportSuspendedRef,
                  motionEpochRef
                ),
              }
            );
            // Dropped as stale before dispatch: never publish success for it.
            if (syncResult === "cancelled") return;
            if (
              generatedSequenceSyncTokenRef.current !== syncToken ||
              deviceMotionBlocked(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef,
                motionEpochAtStart
              )
            ) {
              return;
            }
            const syncedAt = Date.now();
            handyLastPushAtRef.current = syncedAt;
            handyLastSuccessAtRef.current = syncedAt;
            handyLastPushPosRef.current = getFunscriptPositionAtMs(
              { actions: input.actions },
              effectiveElapsedMs
            );
            setHandySyncState("synced");
            setHandySyncError(null);
            setSyncStatus({ synced: true, error: null });
          } catch (error) {
            if (
              generatedSequenceSyncTokenRef.current !== syncToken ||
              deviceMotionBlocked(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef,
                motionEpochAtStart
              )
            ) {
              return;
            }
            const message =
              error instanceof Error ? error.message : t`Generated sequence sync failed.`;
            setHandySyncState("error");
            setHandySyncError(message);
            setSyncStatus({ synced: false, error: message });
          } finally {
            syncInFlight = false;
            if (generatedSequenceSyncTokenRef.current === syncToken && queuedElapsedMs !== null) {
              const nextElapsedMs = queuedElapsedMs;
              queuedElapsedMs = null;
              runSync(nextElapsedMs);
            }
          }
        })();
      };

      const tick = () => {
        const elapsedMs = getCurrentElapsedMs();
        runSync(elapsedMs);
      };

      tick();
      generatedSequenceTimerRef.current = window.setInterval(tick, HANDY_PUSH_INTERVAL_MS);
    },
    [
      clearGeneratedSequenceTimer,
      ensureHandySession,
      handyConnected,
      hapticsConfig,
      hasRequiredHapticsConnection,
      setSyncStatus,
    ]
  );

  const applySegmentSwitch = useCallback(
    (plan: TransitionPlan) => {
      const seekSec = plan.pendingSeekSec;
      const hasSeekTarget = seekSec != null && seekSec !== undefined;
      forceHandySyncMsRef.current = hasSeekTarget ? Math.max(0, seekSec * 1000) : null;
      pendingVideoSeekSecRef.current = hasSeekTarget ? Math.max(0, seekSec) : null;

      setSegment(plan.nextSegment);
      activateVideoUri(plan.nextVideoUri);
      setStatus(plan.status);
      setLoadingMedia([]);
      setLoadingMediaIndex(0);
    },
    [activateVideoUri]
  );

  const runSegmentTransition = useCallback(
    (params: {
      label: string;
      countdownSec: number;
      plan: TransitionPlan;
      statusWhileCountdown: string;
      sound: "intermediary" | "return" | "default";
      onComplete?: () => void;
    }) => {
      clearCountdownTimer();
      clearLoadingMediaTimers();

      if (params.sound === "intermediary") {
        playPerkActionSound();
      } else if (params.sound === "return") {
        playRoundStartSound();
      } else {
        playSelectSound();
      }

      const clamped = Math.max(0, Math.min(60, Math.floor(params.countdownSec)));
      if (clamped <= 0) {
        setLoadingLabel("");
        setLoadingCountdown(null);
        setLoadingMedia([]);
        setLoadingMediaIndex(0);
        applySegmentSwitch(params.plan);
        params.onComplete?.();
        return;
      }

      setLoadingLabel(params.label);
      setLoadingCountdown(clamped);
      setStatus(params.statusWhileCountdown);
      setActiveVideoUri(null);
      setFunscriptPosition(null);
      setLoadingMediaIndex(0);

      const token = loadingFetchTokenRef.current + 1;
      loadingFetchTokenRef.current = token;
      const cachedLoadingMedia = loadingMediaCacheRef.current.get(booruSearchPrompt);
      if (cachedLoadingMedia && cachedLoadingMedia.length > 0) {
        setLoadingMedia(cachedLoadingMedia);
      } else {
        setLoadingMedia(fallbackLoadingMedia);
        void getCachedBooruMediaForDisplay(booruSearchPrompt, 18).then((cachedMedia) => {
          if (loadingFetchTokenRef.current !== token) return;
          if (cachedMedia.length === 0) return;
          loadingMediaCacheRef.current.set(booruSearchPrompt, cachedMedia);
          setLoadingMedia(cachedMedia);
        });
      }

      void refreshBooruMediaCache(booruSearchPrompt, 18).then((media) => {
        if (loadingFetchTokenRef.current !== token) return;
        if ((loadingCountdownRef.current ?? 0) <= 1) return;
        const nextMedia =
          media.length > 0
            ? media
            : cachedLoadingMedia && cachedLoadingMedia.length > 0
              ? cachedLoadingMedia
              : fallbackLoadingMedia;
        loadingMediaCacheRef.current.set(booruSearchPrompt, nextMedia);
        setLoadingMedia(nextMedia);
      });

      countdownTimerRef.current = window.setInterval(() => {
        setLoadingCountdown((prev) => {
          if (prev === null) return null;
          if (prev <= 1) {
            clearCountdownTimer();
            clearLoadingMediaTimers();
            setLoadingCountdown(null);
            setLoadingLabel("");
            setLoadingMedia([]);
            setLoadingMediaIndex(0);
            playDiceResultSound();
            window.requestAnimationFrame(() => {
              applySegmentSwitch(params.plan);
              params.onComplete?.();
            });
            return null;
          }
          return prev - 1;
        });
      }, 1000);

      loadingRotateTimerRef.current = window.setInterval(() => {
        setLoadingMediaIndex((prev) => prev + 1);
      }, LOADING_MEDIA_ROTATE_MS);
    },
    [
      applySegmentSwitch,
      booruSearchPrompt,
      clearCountdownTimer,
      clearLoadingMediaTimers,
      fallbackLoadingMedia,
    ]
  );

  const tryPlayVideo = useCallback(() => {
    // A paid timed pause is never cut short (e.g. when a report lifts the sync gate);
    // its timer calls this again once it expires.
    if (manualPauseTimerRef.current !== null) return;
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;
    // Chromium can report NETWORK_NO_SOURCE with an empty currentSrc while selecting
    // a newly mounted video. Let the media error handlers decide when to convert.
    if (isIntermediaryScreenActive) {
      setStatus(t`Playback paused for transition...`);
      return;
    }

    if (shouldGatePlaybackForHandyStart) {
      setStatus(t`Waiting for haptics sync before playback...`);
      return;
    }
    if (!video.paused) return;
    void video
      .play()
      .then(() => {
        if (
          shouldUseHandySync &&
          !deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef) &&
          handySyncState === "synced"
        ) {
          void resumeHandyIfNeeded();
        }
      })
      .catch((error) => {
        if (isIgnorableVideoPlayError(error)) {
          return;
        }
        if (error instanceof DOMException && error.name === "NotAllowedError" && !video.muted) {
          video.muted = true;
          video.defaultMuted = true;
          setAwaitingPlaybackUnmute(true);
          const restoreBlockedAutoplayAudio = () => {
            window.removeEventListener("pointerdown", restoreBlockedAutoplayAudio, true);
            window.removeEventListener("keydown", restoreBlockedAutoplayAudio, true);
            video.muted = false;
            video.defaultMuted = false;
            video.volume = BOARD_VIDEO_VOLUME;
            setAwaitingPlaybackUnmute(false);
            if (video.paused) {
              void video.play().catch((retryError) => {
                if (!isIgnorableVideoPlayError(retryError)) {
                  console.warn("Video autoplay failed", retryError);
                }
              });
            }
          };
          window.addEventListener("pointerdown", restoreBlockedAutoplayAudio, {
            once: true,
            capture: true,
          });
          window.addEventListener("keydown", restoreBlockedAutoplayAudio, {
            once: true,
            capture: true,
          });
          void video.play().catch((mutedError) => {
            if (!isIgnorableVideoPlayError(mutedError)) {
              console.warn("Video autoplay failed", mutedError);
            }
          });
          return;
        }
        console.warn("Video autoplay failed", error);
      });
  }, [
    activeVideoUri,
    isIntermediaryScreenActive,
    shouldGatePlaybackForHandyStart,
    segment.kind,
    shouldUseHandySync,
    handyManuallyStopped,
    handySyncState,
    resumeHandyIfNeeded,
  ]);

  const restorePlaybackAudio = useCallback(() => {
    if (!awaitingPlaybackUnmute) return;
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;
    video.muted = false;
    video.defaultMuted = false;
    video.volume = BOARD_VIDEO_VOLUME;
    setAwaitingPlaybackUnmute(false);
    if (video.paused) {
      tryPlayVideo();
    }
  }, [awaitingPlaybackUnmute, segment.kind, tryPlayVideo]);

  const finishWithSummary = useCallback(
    (reason?: "test-skip") => {
      if (finishRequestedRef.current) return;
      finishRequestedRef.current = true;
      playDiceResultSound();
      const summary: CompletedRoundSummary = {
        intermediaryCount: firedTriggersRef.current.size,
        activeAntiPerkCount: antiPerkCountAtRoundStartRef.current,
      };
      if (
        reason !== "test-skip" &&
        (activeRound?.phaseKind === "cum" || activeRound?.phaseKind === "cumPoint")
      ) {
        // If a report dialog is already open it becomes mandatory: say so right away (its
        // Cancel button disappears; focus moves to the heading).
        const reportDialogWasOpen = Boolean(pendingCumRoundSummary);
        if (!reportDialogWasOpen) cumOutcomeOpenedAtRef.current = performance.now();
        setCumOutcomeDismissible(false);
        setCumOutcomeRequiredHint(reportDialogWasOpen);
        setPendingCumRoundSummary(summary);
        void stopHandyIfNeeded();
        return;
      }
      void stopHandyIfNeeded().finally(() => {
        onFinishRound(summary);
      });
    },
    [activeRound?.phaseKind, onFinishRound, pendingCumRoundSummary, stopHandyIfNeeded]
  );

  const advancePlaylistOrFinish = useCallback(() => {
    if (hasNextPlaylistVideo) {
      foregroundMainVideo.handleEnded();
      setPlaylistIndex((index) => Math.min(index + 1, playlistRoundIds.length - 1));
      return;
    }
    foregroundMainVideo.handleEnded();
    finishWithSummary();
  }, [finishWithSummary, foregroundMainVideo, hasNextPlaylistVideo, playlistRoundIds.length]);

  const skipToNextPlaylistVideo = useCallback(() => {
    if (!hasNextPlaylistVideo || segment.kind !== "main") return;
    finishPlaybackTelemetry("main", "skipped");
    advancePlaylistOrFinish();
  }, [advancePlaylistOrFinish, finishPlaybackTelemetry, hasNextPlaylistVideo, segment.kind]);

  const resolveCumRoundOutcome = useCallback(
    (cumOutcome: CumRoundOutcome) => {
      annotateLastMainCumOutcome(
        cumOutcome === "came_as_told"
          ? "came_as_told"
          : cumOutcome === "failed_instruction"
            ? "failed_instruction"
            : "did_not_cum"
      );
      const summary = pendingCumRoundSummary ?? {
        intermediaryCount: firedTriggersRef.current.size,
        activeAntiPerkCount: antiPerkCountAtRoundStartRef.current,
      };
      setPendingCumRoundSummary(null);
      // The round is ending: no sync may restart in the moment before it unmounts.
      finishRequestedRef.current = true;
      endReport();
      void stopHandyIfNeeded().finally(() => {
        onFinishRound({
          ...summary,
          cumOutcome,
        });
      });
    },
    [
      annotateLastMainCumOutcome,
      endReport,
      onFinishRound,
      pendingCumRoundSummary,
      stopHandyIfNeeded,
    ]
  );

  const handleCloseCumDialog = useCallback(() => {
    setPendingCumRoundSummary(null);
    endReport();
    if (!onClose) return;
    void stopHandyIfNeeded().finally(() => {
      onClose();
    });
  }, [endReport, onClose, stopHandyIfNeeded]);

  const handleCumRequest = useCallback(() => {
    // A report stops the device at once (player intent / safety) by suspending sync; it
    // snapshots the playback the report is about: the media on screen right now (main
    // video or interjection), or nothing while the next media is loading.
    // Nothing is on screen during an interjection countdown / loading screen.
    const foreground = selectReportedPlayback({
      countdownActive: isIntermediaryScreenActive,
      segmentKind: segment.kind,
      main: playbackTelemetryRef.current.main,
      intermediary: playbackTelemetryRef.current.intermediary,
    });
    activeReportRef.current = {
      playback: foreground ? toPublicPlaybackTelemetryEvent(foreground) : null,
    };
    setReportSuspension(true);
    motionEpochRef.current += 1;
    abortHandySyncLocally({ manualStop: false });
    void stopHandyIfNeeded();
    if (
      showCumRoundOutcomeMenuOnCumRequest &&
      (activeRound?.phaseKind === "cum" || activeRound?.phaseKind === "cumPoint")
    ) {
      if (pendingCumRoundSummary) return;
      cumOutcomeOpenedAtRef.current = performance.now();
      setCumOutcomeDismissible(true);
      setCumOutcomeRequiredHint(false);
      setPendingCumRoundSummary({
        intermediaryCount: firedTriggersRef.current.size,
        activeAntiPerkCount: antiPerkCountAtRoundStartRef.current,
      });
      void stopHandyIfNeeded();
      return;
    }
    if (!deferManualLossAnnotation) annotateLastMainCumOutcome("manual_loss");
    onRequestCum?.();
  }, [
    abortHandySyncLocally,
    activeRound?.phaseKind,
    annotateLastMainCumOutcome,
    deferManualLossAnnotation,
    isIntermediaryScreenActive,
    onRequestCum,
    pendingCumRoundSummary,
    segment.kind,
    setReportSuspension,
    showCumRoundOutcomeMenuOnCumRequest,
    stopHandyIfNeeded,
  ]);

  // Recorded only once the host's "End run as a loss" confirmation is accepted, on the
  // playback that was running when the report was made.
  const lastHandledManualLossSignalRef = useRef(manualLossSignal);
  useEffect(() => {
    if (manualLossSignal === undefined) return;
    if (manualLossSignal === lastHandledManualLossSignalRef.current) return;
    lastHandledManualLossSignalRef.current = manualLossSignal;
    // No playback of the active media at report time: the run loss is still recorded by the
    // engine, just without a per-playback annotation.
    const playback = activeReportRef.current?.playback ?? null;
    if (playback) annotateLastMainCumOutcome("manual_loss", playback);
    endReport();
  }, [annotateLastMainCumOutcome, endReport, manualLossSignal]);

  // Cancelled report (host confirmation): resume device sync for the current video.
  const lastHandledResumeSignalRef = useRef(resumeAfterReportSignal);
  useEffect(() => {
    if (resumeAfterReportSignal === undefined) return;
    if (resumeAfterReportSignal === lastHandledResumeSignalRef.current) return;
    lastHandledResumeSignalRef.current = resumeAfterReportSignal;
    endReport();
  }, [endReport, resumeAfterReportSignal]);

  // Esc / B / Close on the outcome dialog: a report made during playback is only dismissed
  // (no outcome recorded, the round continues). Once playback has ended an outcome is
  // required, so the dialog stays and points the player at the choices.
  const dismissCumOutcomeDialog = useCallback(() => {
    if (!pendingCumRoundSummary) return;
    if (cumOutcomeDismissible) {
      setPendingCumRoundSummary(null);
      setCumOutcomeRequiredHint(false);
      endReport();
      return;
    }
    // Preview shells (onClose, no run at stake) may still close the whole overlay.
    if (onClose) {
      handleCloseCumDialog();
      return;
    }
    setCumOutcomeRequiredHint(true);
  }, [cumOutcomeDismissible, endReport, handleCloseCumDialog, onClose, pendingCumRoundSummary]);

  const lastHandledCumRequestSignalRef = useRef(cumRequestSignal);
  useEffect(() => {
    if (cumRequestSignal === undefined) return;
    if (cumRequestSignal === lastHandledCumRequestSignalRef.current) return;
    lastHandledCumRequestSignalRef.current = cumRequestSignal;
    handleCumRequest();
  }, [cumRequestSignal, handleCumRequest]);

  const startIntermediary = useCallback(
    (trigger: IntermediaryTrigger, resumeAtSec: number, statusText: string) => {
      firedTriggersRef.current.add(trigger.id);
      mainResumePositionSecRef.current = Math.max(0, resumeAtSec);
      runSegmentTransition({
        label: t`LOADING INTERMEDIARY`,
        countdownSec: intermediaryLoadingDurationSec,
        statusWhileCountdown: t`Loading intermediary assets...`,
        sound: "intermediary",
        plan: {
          nextSegment: { kind: "intermediary", trigger, resumeAtSec },
          nextVideoUri: trigger.resource.videoUri,
          status: statusText,
        },
      });
    },
    [intermediaryLoadingDurationSec, runSegmentTransition]
  );

  const endIntermediaryAndResume = useCallback(
    (statusText = t`Returning to main round video.`) => {
      if (!resolvedMainResource) return;
      if (segment.kind !== "intermediary") return;
      const knownDurationSec =
        Number.isFinite(mainVideoRef.current?.duration) && (mainVideoRef.current?.duration ?? 0) > 0
          ? (mainVideoRef.current?.duration ?? 0)
          : (mainResourceDurationSec ?? Number.NaN);
      const mainWindow = resolveMainWindowForDuration(knownDurationSec);
      const resumeAtSec = clampToPlaybackWindow(
        mainResumePositionSecRef.current ?? segment.resumeAtSec,
        mainWindow
      );
      mainResumePositionSecRef.current = resumeAtSec;

      runSegmentTransition({
        label: t`RETURNING TO MAIN`,
        countdownSec: intermediaryReturnPauseSec,
        statusWhileCountdown: t`Preparing main round resume...`,
        sound: "return",
        plan: {
          nextSegment: { kind: "main" },
          nextVideoUri: resolvedMainResource.videoUri,
          status: statusText,
          pendingSeekSec: resumeAtSec,
        },
      });
    },
    [
      intermediaryReturnPauseSec,
      mainResourceDurationSec,
      resolveMainWindowForDuration,
      resolvedMainResource,
      runSegmentTransition,
      segment,
    ]
  );

  const handleMissingMediaClose = useCallback(
    ({ playSound }: { playSound: boolean }) => {
      if (missingMediaCloseHandledRef.current) return;
      missingMediaCloseHandledRef.current = true;
      setFailedVideoUri(null);
      setMissingMediaAutoCloseRemainingSec(null);

      if (playSound) {
        playSelectSound();
      }

      if (showCloseButton && onClose) {
        void stopHandyIfNeeded().finally(() => {
          onClose();
        });
        return;
      }

      if (segment.kind === "intermediary" && resolvedMainResource) {
        void stopHandyIfNeeded().finally(() => {
          endIntermediaryAndResume(t`Intermediary media was not found. Returning to main video.`);
        });
        return;
      }

      finishWithSummary();
    },
    [
      endIntermediaryAndResume,
      finishWithSummary,
      onClose,
      resolvedMainResource,
      segment.kind,
      showCloseButton,
      stopHandyIfNeeded,
      t,
    ]
  );
  const handleMissingMediaCloseRef = useRef(handleMissingMediaClose);

  useEffect(() => {
    handleMissingMediaCloseRef.current = handleMissingMediaClose;
  }, [handleMissingMediaClose]);

  const isMissingMediaUiVisible =
    Boolean(activeRound) && (Boolean(failedVideoUri) || !resolvedMainResource);

  useEffect(() => {
    if (!isMissingMediaUiVisible) {
      missingMediaCloseHandledRef.current = false;
      setMissingMediaAutoCloseRemainingSec(null);
      return;
    }

    missingMediaCloseHandledRef.current = false;
    setMissingMediaAutoCloseRemainingSec(Math.ceil(MEDIA_NOT_FOUND_AUTO_CLOSE_MS / 1000));

    const startedAtMs = Date.now();
    const intervalId = window.setInterval(() => {
      const elapsedMs = Date.now() - startedAtMs;
      const remainingMs = Math.max(0, MEDIA_NOT_FOUND_AUTO_CLOSE_MS - elapsedMs);
      setMissingMediaAutoCloseRemainingSec(Math.max(1, Math.ceil(remainingMs / 1000)));
    }, 250);
    const timeoutId = window.setTimeout(() => {
      handleMissingMediaCloseRef.current({ playSound: false });
    }, MEDIA_NOT_FOUND_AUTO_CLOSE_MS);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(timeoutId);
    };
  }, [
    activeRound?.fieldId,
    activeRound?.roundId,
    failedVideoUri,
    isMissingMediaUiVisible,
    segment.kind,
  ]);

  const triggerTestIntermediary = useCallback(() => {
    if (!activeRound || !resolvedMainResource) return;
    if (segment.kind !== "main") {
      setStatus(t`Already inside an intermediary segment.`);
      return;
    }
    if (intermediaryResourcePool.length === 0) {
      setStatus(t`No intermediary resources available for this round.`);
      return;
    }

    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;

    const resource =
      deterministicTestIntermediary ??
      intermediaryResourcePool[Math.floor(Math.random() * intermediaryResourcePool.length)];
    if (!resource) return;

    const trigger: IntermediaryTrigger = {
      id: `dev-test-${Date.now()}`,
      atProgress: 0.5,
      resource,
    };

    const { startSec, endSec } = resolveMainWindowForDuration(video.duration);
    const resumeAtSec = Math.max(
      startSec,
      Math.min(video.currentTime, endSec ?? video.currentTime)
    );

    allowPauseRef.current = true;
    video.pause();
    startIntermediary(trigger, resumeAtSec, t`Development: forced intermediary clip.`);
  }, [
    activeRound,
    deterministicTestIntermediary,
    intermediaryResourcePool,
    resolveMainWindowForDuration,
    resolvedMainResource,
    segment.kind,
    startIntermediary,
  ]);

  const resyncHandyTiming = useCallback(async () => {
    const motionEpochAtStart = motionEpochRef.current;
    if (isReportSuspendedNow()) {
      setStatus(t`Paused for report`);
      return;
    }
    // A paid timed pause is never bypassed: resync waits until the pause timer ends.
    if (manualPauseTimerRef.current !== null) {
      setStatus(t`Resync is available when the pause ends.`);
      return;
    }
    if (
      deviceMotionBlocked(
        handyManuallyStoppedRef,
        reportSuspendedRef,
        motionEpochRef,
        motionEpochAtStart
      )
    ) {
      setStatus(t`TheHandy stopped manually.`);
      return;
    }
    if (!activeRound || !activeVideoUri) {
      setStatus(t`No active video to resync.`);
      return;
    }
    if (!shouldUseHandySync) {
      setStatus(t`No active TheHandy timeline to resync.`);
      return;
    }
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    const actions = timeline?.actions ?? [];
    if (!video || actions.length === 0) return;

    setStatus(t`Resyncing TheHandy timing...`);
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });

    try {
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return;

      if (!hasRequiredHapticsConnection) {
        setHandySyncState("missing-key");
        setSyncStatus({ synced: false, error: t`Missing haptics connection settings.` });
        setStatus(t`Cannot resync: missing haptics connection settings.`);
        return;
      }

      const session = await ensureHandySession();
      if (
        !session ||
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      ) {
        setStatus(t`Failed to initialize haptics session for resync.`);
        return;
      }

      const timeMs = Math.max(0, video.currentTime * 1000);
      const effectiveTimeMs = applyHandyOffsetMs(timeMs);
      const playbackRate = video.playbackRate ?? 1;
      const syncResult = await sendHapticsSync(
        hapticsConfig,
        session,
        effectiveTimeMs,
        playbackRate,
        `${activeVideoUri}:${segment.kind}`,
        actions,
        {
          isCurrent: createMotionGuard(
            handyManuallyStoppedRef,
            reportSuspendedRef,
            motionEpochRef,
            () => manualPauseTimerRef.current === null
          ),
          forceTimeSync: true,
          forceClockSync: true,
          timeFilter: null,
          ...getPlayerPlaybackState(hapticsConfig, video, offsetMs),
        }
      );
      // Dropped as stale before dispatch: never publish success for it.
      if (syncResult === "cancelled") return;
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return;

      const syncedAt = Date.now();
      handyLastPushAtRef.current = syncedAt;
      handyLastSuccessAtRef.current = syncedAt;
      handyLastPushPosRef.current = getFunscriptPositionAtMs(timeline, effectiveTimeMs);
      setHandySyncState("synced");
      setHandySyncError(null);
      setSyncStatus({ synced: true, error: null });
      setStatus(t`Haptics timing resynced.`);
    } catch (error) {
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return;
      const message =
        error instanceof Error ? error.message : t`Failed to resync timing with haptics.`;
      setHandySyncState("error");
      setHandySyncError(message);
      setSyncStatus({ synced: false, error: message });
      setStatus(t`Resync failed: ${message}`);
    }
  }, [
    isReportSuspendedNow,
    activeRound,
    activeVideoUri,
    applyHandyOffsetMs,
    ensureHandySession,
    hapticsConfig,
    hasRequiredHapticsConnection,
    offsetMs,
    segment.kind,
    setSyncStatus,
    shouldUseHandySync,
    timeline,
  ]);

  const convertActiveRoundToHardMode = useCallback(
    async (recalculateDifficulty: boolean) => {
      if (
        isConvertingHardMode ||
        !resolvedRound ||
        !resolvedMainResource?.funscriptUri ||
        segment.kind !== "main"
      ) {
        return;
      }

      const video = mainVideoRef.current;
      const shouldResume = Boolean(video && !video.paused);
      const resumeAtMs = Math.max(0, Math.floor((video?.currentTime ?? 0) * 1000));
      if (video && !video.paused) {
        allowPauseRef.current = true;
        video.pause();
      }

      setIsConvertingHardMode(true);
      setStatus(t`Converting attached script to hard mode...`);
      try {
        await stopHandyIfNeeded();
        await disconnectHandySessionIfNeeded();
        resetHandySync("connecting");
        handyBootstrapKeyRef.current = null;
        handyBootstrapInFlightRef.current = null;

        const result = await db.round.convertFunscriptToHardMode(
          resolvedRound.id,
          recalculateDifficulty
        );
        const loaded = await loadFunscriptTimeline(result.funscriptUri);
        timelineCacheRef.current.set(result.funscriptUri, loaded);
        const intensityCap = currentPlayer?.pendingIntensityCap ?? null;
        const shouldInvert =
          Boolean(resolvedMainResource.invertFunscript) ||
          Boolean(currentPlayer?.antiPerks.includes("antigravity"));
        const nextTimeline = invertTimeline(
          applyTimelineIntensityCap(loaded, intensityCap),
          shouldInvert
        );

        setHardModeFunscriptUri(result.funscriptUri);
        setHardModeStatus({ roundId: resolvedRound.id, converted: true });
        setTimeline(nextTimeline);
        setTimelineUri(result.funscriptUri);
        setFunscriptCount(nextTimeline?.actions.length ?? 0);

        const handyReconnected = handyConnected
          ? await disconnectHandy().then(() => reconnectHandy())
          : false;

        if (
          handyReconnected &&
          !deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef) &&
          hasRequiredHapticsConnection &&
          nextTimeline?.actions.length
        ) {
          const session = await ensureHandySession();
          if (session) {
            const effectiveTimeMs = applyHandyOffsetMs(resumeAtMs);
            const scriptId = `${resolvedMainResource.videoUri}:main:hard-mode`;
            await preloadHapticsScript(
              hapticsConfig,
              session,
              scriptId,
              nextTimeline.actions,
              effectiveTimeMs
            );
            const syncResult = await sendHapticsSync(
              hapticsConfig,
              session,
              effectiveTimeMs,
              video?.playbackRate ?? 1,
              scriptId,
              nextTimeline.actions,
              {
                ...(video ? getPlayerPlaybackState(hapticsConfig, video, offsetMs) : undefined),
                isCurrent: createMotionGuard(
                  handyManuallyStoppedRef,
                  reportSuspendedRef,
                  motionEpochRef
                ),
              }
            );
            // Dropped as stale before dispatch: never publish success for it.
            if (syncResult === "cancelled") return;
            handyBootstrapKeyRef.current = null;
            setHandySyncState("synced");
            setHandySyncError(null);
            setSyncStatus({ synced: true, error: null });
          }
        }

        const scopeMessage =
          result.scope === "hero"
            ? t`Hard mode is live for ${result.updatedResources} rounds in this hero.`
            : t`Hard mode is live for this round.`;
        setStatus(scopeMessage);
        showToast(scopeMessage, "success");
        if (shouldResume && video) {
          await video.play().catch((error) => {
            if (!isIgnorableVideoPlayError(error)) throw error;
          });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : t`Failed to convert the legacy funscript.`;
        setStatus(message);
        showToast(message, "error");
        handyBootstrapKeyRef.current = null;
        forceHandySyncMsRef.current = resumeAtMs;
        if (shouldResume && video) {
          void video.play().catch(() => undefined);
        }
      } finally {
        setIsConvertingHardMode(false);
      }
    },
    [
      applyHandyOffsetMs,
      offsetMs,
      currentPlayer,
      disconnectHandy,
      disconnectHandySessionIfNeeded,
      ensureHandySession,
      handyConnected,
      hapticsConfig,
      hasRequiredHapticsConnection,
      isConvertingHardMode,
      resetHandySync,
      reconnectHandy,
      resolvedMainResource,
      resolvedRound,
      segment.kind,
      setSyncStatus,
      showToast,
      stopHandyIfNeeded,
      t,
    ]
  );

  const revertActiveRoundHardMode = useCallback(async () => {
    if (
      isRevertingHardMode ||
      !resolvedRound ||
      !resolvedMainResource?.funscriptUri ||
      segment.kind !== "main"
    ) {
      return;
    }

    const video = mainVideoRef.current;
    const shouldResume = Boolean(video && !video.paused);
    const resumeAtMs = Math.max(0, Math.floor((video?.currentTime ?? 0) * 1000));
    if (video && !video.paused) {
      allowPauseRef.current = true;
      video.pause();
    }

    setIsRevertingHardMode(true);
    setStatus(t`Restoring the previous script...`);
    try {
      await stopHandyIfNeeded();
      await disconnectHandySessionIfNeeded();
      resetHandySync("connecting");
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;

      const result = await db.round.revertHardModeFunscript(resolvedRound.id);
      if (!result.funscriptUri) {
        throw new Error(t`The previous funscript attachment was empty.`);
      }
      const loaded = await loadFunscriptTimeline(result.funscriptUri);
      timelineCacheRef.current.set(result.funscriptUri, loaded);
      const nextTimeline = invertTimeline(
        applyTimelineIntensityCap(loaded, currentPlayer?.pendingIntensityCap ?? null),
        Boolean(resolvedMainResource.invertFunscript) ||
          Boolean(currentPlayer?.antiPerks.includes("antigravity"))
      );

      setHardModeFunscriptUri(result.funscriptUri);
      setHardModeStatus({ roundId: resolvedRound.id, converted: false });
      setTimeline(nextTimeline);
      setTimelineUri(result.funscriptUri);
      setFunscriptCount(nextTimeline?.actions.length ?? 0);

      if (
        handyConnected &&
        !deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef) &&
        hasRequiredHapticsConnection &&
        nextTimeline?.actions.length
      ) {
        const session = await ensureHandySession();
        if (session) {
          const effectiveTimeMs = applyHandyOffsetMs(resumeAtMs);
          const scriptId = `${resolvedMainResource.videoUri}:main:restored`;
          await preloadHapticsScript(
            hapticsConfig,
            session,
            scriptId,
            nextTimeline.actions,
            effectiveTimeMs
          );
          const syncResult = await sendHapticsSync(
            hapticsConfig,
            session,
            effectiveTimeMs,
            video?.playbackRate ?? 1,
            scriptId,
            nextTimeline.actions,
            {
              ...(video ? getPlayerPlaybackState(hapticsConfig, video, offsetMs) : undefined),
              isCurrent: createMotionGuard(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef
              ),
            }
          );
          // Dropped as stale before dispatch: never publish success for it.
          if (syncResult === "cancelled") return;
          setHandySyncState("synced");
          setHandySyncError(null);
          setSyncStatus({ synced: true, error: null });
        }
      }

      const message =
        result.scope === "hero"
          ? t`Previous scripts restored for ${result.updatedResources} hero rounds.`
          : t`Previous script restored.`;
      setStatus(message);
      showToast(message, "success");
      if (shouldResume && video) {
        await video.play().catch((error) => {
          if (!isIgnorableVideoPlayError(error)) throw error;
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t`Failed to restore the previous funscript.`;
      setStatus(message);
      showToast(message, "error");
      forceHandySyncMsRef.current = resumeAtMs;
      if (shouldResume && video) void video.play().catch(() => undefined);
    } finally {
      setIsRevertingHardMode(false);
    }
  }, [
    applyHandyOffsetMs,
    offsetMs,
    currentPlayer,
    disconnectHandySessionIfNeeded,
    ensureHandySession,
    handyConnected,
    hapticsConfig,
    hasRequiredHapticsConnection,
    isRevertingHardMode,
    resetHandySync,
    resolvedMainResource,
    resolvedRound,
    segment.kind,
    setSyncStatus,
    showToast,
    stopHandyIfNeeded,
    t,
  ]);

  const toggleActiveRoundFunscriptInvert = useCallback(async () => {
    if (
      isInvertingFunscript ||
      !resolvedRound ||
      !resolvedMainResource?.funscriptUri ||
      segment.kind !== "main"
    ) {
      return;
    }

    const video = mainVideoRef.current;
    const shouldResume = Boolean(video && !video.paused);
    const resumeAtMs = Math.max(0, Math.floor((video?.currentTime ?? 0) * 1000));
    if (video && !video.paused) {
      allowPauseRef.current = true;
      video.pause();
    }

    setIsInvertingFunscript(true);
    setStatus(t`Updating funscript inversion...`);
    try {
      await stopHandyIfNeeded();
      await disconnectHandySessionIfNeeded();
      resetHandySync("connecting");
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;

      const result = await db.round.invertFunscript(resolvedRound.id);
      setOverrideInvertFunscript(result.invertFunscript);

      const rawTimeline =
        timelineCacheRef.current.get(resolvedMainResource.funscriptUri) ??
        (await loadFunscriptTimeline(resolvedMainResource.funscriptUri));
      if (rawTimeline) {
        timelineCacheRef.current.set(resolvedMainResource.funscriptUri, rawTimeline);
      }

      const intensityCap = currentPlayer?.pendingIntensityCap ?? null;
      const shouldInvert =
        result.invertFunscript !== Boolean(currentPlayer?.antiPerks.includes("antigravity"));
      const nextTimeline = invertTimeline(
        applyTimelineIntensityCap(rawTimeline, intensityCap),
        shouldInvert
      );

      setTimeline(nextTimeline);
      setFunscriptCount(nextTimeline?.actions.length ?? 0);

      const handyReconnected = handyConnected
        ? await disconnectHandy().then(() => reconnectHandy())
        : false;

      if (
        handyReconnected &&
        !deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef) &&
        hasRequiredHapticsConnection &&
        nextTimeline?.actions.length
      ) {
        const session = await ensureHandySession();
        if (session) {
          const effectiveTimeMs = applyHandyOffsetMs(resumeAtMs);
          const scriptId = `${resolvedMainResource.videoUri}:main:inverted:${result.invertFunscript ? "1" : "0"}`;
          await preloadHapticsScript(
            hapticsConfig,
            session,
            scriptId,
            nextTimeline.actions,
            effectiveTimeMs
          );
          const syncResult = await sendHapticsSync(
            hapticsConfig,
            session,
            effectiveTimeMs,
            video?.playbackRate ?? 1,
            scriptId,
            nextTimeline.actions,
            {
              ...(video ? getPlayerPlaybackState(hapticsConfig, video, offsetMs) : undefined),
              isCurrent: createMotionGuard(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef
              ),
            }
          );
          // Dropped as stale before dispatch: never publish success for it.
          if (syncResult === "cancelled") return;
          handyBootstrapKeyRef.current = null;
          setHandySyncState("synced");
          setHandySyncError(null);
          setSyncStatus({ synced: true, error: null });
        }
      }

      let message = t`Funscript inverted for this round.`;
      if (result.invertFunscript && result.scope === "hero") {
        message = t`Funscript inverted for ${result.updatedResources} rounds in this hero.`;
      }
      if (!result.invertFunscript && result.scope === "hero") {
        message = t`Funscript motion restored for ${result.updatedResources} rounds in this hero.`;
      }
      if (!result.invertFunscript && result.scope !== "hero") {
        message = t`Funscript motion restored for this round.`;
      }

      setStatus(message);
      showToast(message, "success");
      if (shouldResume && video) {
        await video.play().catch((error) => {
          if (!isIgnorableVideoPlayError(error)) throw error;
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t`Failed to invert the funscript.`;
      setStatus(message);
      showToast(message, "error");
      handyBootstrapKeyRef.current = null;
      forceHandySyncMsRef.current = resumeAtMs;
      if (shouldResume && video) {
        void video.play().catch(() => undefined);
      }
    } finally {
      setIsInvertingFunscript(false);
    }
  }, [
    applyHandyOffsetMs,
    offsetMs,
    currentPlayer,
    disconnectHandy,
    disconnectHandySessionIfNeeded,
    ensureHandySession,
    handyConnected,
    hapticsConfig,
    hasRequiredHapticsConnection,
    isInvertingFunscript,
    reconnectHandy,
    resetHandySync,
    resolvedMainResource,
    resolvedRound,
    segment.kind,
    setSyncStatus,
    showToast,
    stopHandyIfNeeded,
    t,
  ]);

  useEffect(() => {
    if (!onOptionsActionsChange) return;
    if (
      !resolvedMainResource?.funscriptUri ||
      segment.kind !== "main" ||
      hardModeStatus?.roundId !== resolvedRound?.id
    ) {
      onOptionsActionsChange([]);
      return;
    }
    const actions: RoundOverlayOptionsAction[] = [];
    if (isHardModeConverted) {
      actions.push({
        id: "restore-script",
        label: isRevertingHardMode ? t`Restoring...` : t`Restore Script`,
        disabled: isRevertingHardMode || isConvertingHardMode || isInvertingFunscript,
        onClick: () => void revertActiveRoundHardMode(),
      });
    }
    if (!isHardModeConverted) {
      actions.push({
        id: "convert-hard-mode",
        label: isConvertingHardMode ? t`Converting...` : t`Convert to Hard Mode`,
        disabled: isConvertingHardMode || isInvertingFunscript,
        onClick: () => {
          setRecalculateHardModeDifficulty(true);
          setShowHardModeConversionPrompt(true);
        },
      });
    }

    const isInverted = overrideInvertFunscript ?? Boolean(resolvedMainResource.invertFunscript);
    actions.push({
      id: "invert-funscript",
      label: isInvertingFunscript
        ? t`Inverting...`
        : isInverted
          ? t`Uninvert Funscript`
          : t`Invert Funscript`,
      disabled: isConvertingHardMode || isRevertingHardMode || isInvertingFunscript,
      onClick: () => void toggleActiveRoundFunscriptInvert(),
    });

    onOptionsActionsChange(actions);
    return () => onOptionsActionsChange([]);
  }, [
    isConvertingHardMode,
    hardModeStatus?.roundId,
    isHardModeConverted,
    isInvertingFunscript,
    isRevertingHardMode,
    onOptionsActionsChange,
    overrideInvertFunscript,
    resolvedMainResource?.funscriptUri,
    resolvedMainResource?.invertFunscript,
    resolvedRound?.id,
    revertActiveRoundHardMode,
    segment.kind,
    t,
    toggleActiveRoundFunscriptInvert,
  ]);

  const bootstrapHandySyncIfReady = useCallback(async (): Promise<boolean> => {
    const motionEpochAtStart = motionEpochRef.current;
    if (
      deviceMotionBlocked(
        handyManuallyStoppedRef,
        reportSuspendedRef,
        motionEpochRef,
        motionEpochAtStart
      )
    )
      return false;
    // No device bootstrap during a paid timed pause; the timer resumes playback (and sync).
    if (manualPauseTimerRef.current !== null) return false;
    if (!shouldUseHandySync) return false;
    if (!activeRound || !activeVideoUri) return false;
    if (isIntermediaryScreenActive) return false;

    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    const actions = timeline?.actions ?? [];
    if (!video || actions.length === 0) return false;
    if (video.readyState < HTMLMediaElement.HAVE_METADATA) return false;

    const bootstrapKey = [
      activeRound.roundId,
      activeRound.fieldId,
      segment.kind,
      activeVideoUri,
      timelineUri ?? activeSegmentResource?.funscriptUri ?? "",
    ].join(":");
    if (
      handyBootstrapKeyRef.current === bootstrapKey &&
      handySyncStateRef.current === "synced" &&
      forceHandySyncMsRef.current === null
    ) {
      return true;
    }
    if (handyBootstrapInFlightRef.current === bootstrapKey) return false;

    handyBootstrapInFlightRef.current = bootstrapKey;
    const isCurrentBootstrap = () => handyBootstrapInFlightRef.current === bootstrapKey;
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });

    try {
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return false;
      const timeMs =
        forceHandySyncMsRef.current ??
        Math.max(
          0,
          Math.floor(
            (segment.kind === "main"
              ? Math.max(video.currentTime, resolveMainWindowForDuration(video.duration).startSec)
              : video.currentTime) * 1000
          )
        );
      const effectiveTimeMs = applyHandyOffsetMs(timeMs);
      const playbackRate = video.playbackRate ?? 1;

      if (!hasRequiredHapticsConnection) {
        setHandySyncState("missing-key");
        setSyncStatus({ synced: false, error: t`Missing haptics connection settings.` });
        return false;
      }

      if (handySyncStateRef.current === "error" && hapticsConfig.provider !== "thehandy") {
        const staleSession = handySessionRef.current;
        const staleConfig = handySessionConfigRef.current ?? hapticsConfig;
        handySessionRef.current = null;
        handySessionConfigRef.current = null;
        handyInitPromiseRef.current = null;
        if (staleSession) {
          void disconnectHapticsSession(staleConfig, staleSession).catch(() => undefined);
        }
      }

      const session = await ensureHandySession();
      if (
        !session ||
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        ) ||
        !isCurrentBootstrap()
      )
        return false;

      await preloadHapticsScript(
        hapticsConfig,
        session,
        `${activeVideoUri}:${segment.kind}`,
        actions,
        effectiveTimeMs
      );
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        ) ||
        !isCurrentBootstrap()
      )
        return false;
      const syncResult = await sendHapticsSync(
        hapticsConfig,
        session,
        effectiveTimeMs,
        playbackRate,
        `${activeVideoUri}:${segment.kind}`,
        actions,
        {
          isCurrent: createMotionGuard(handyManuallyStoppedRef, reportSuspendedRef, motionEpochRef),
          forceTimeSync: true,
          timeFilter: null,
          ...getPlayerPlaybackState(hapticsConfig, video, offsetMs),
        }
      );
      // Dropped as stale before dispatch: never publish success for it.
      if (syncResult === "cancelled") return false;
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        ) ||
        !isCurrentBootstrap()
      )
        return false;

      const syncedAt = Date.now();
      handyLastPushAtRef.current = syncedAt;
      handyLastSuccessAtRef.current = syncedAt;
      handyLastPushPosRef.current = getFunscriptPositionAtMs(timeline, effectiveTimeMs);
      forceHandySyncMsRef.current = null;
      handyBootstrapKeyRef.current = bootstrapKey;
      setHandySyncState("synced");
      setHandySyncError(null);
      setSyncStatus({ synced: true, error: null });
      return true;
    } catch (error) {
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return false;
      const message =
        error instanceof Error ? error.message : t`Failed to initialize haptics sync.`;
      setHandySyncState("error");
      setHandySyncError(message);
      setSyncStatus({ synced: false, error: message });
      return false;
    } finally {
      if (handyBootstrapInFlightRef.current === bootstrapKey) {
        handyBootstrapInFlightRef.current = null;
      }
    }
  }, [
    activeRound,
    activeSegmentResource?.funscriptUri,
    activeVideoUri,
    applyHandyOffsetMs,
    ensureHandySession,
    hapticsConfig,
    hasRequiredHapticsConnection,
    isIntermediaryScreenActive,
    resolveMainWindowForDuration,
    offsetMs,
    segment.kind,
    setSyncStatus,
    shouldUseHandySync,
    timeline,
    timelineUri,
  ]);

  useEffect(() => {
    return () => {
      clearCountdownTimer();
      clearLoadingMediaTimers();
      clearUiHideTimer();
      clearManualPauseTimer();
      clearGeneratedSequenceTimer();
      activeGeneratedSequenceRef.current = null;
      clearAntiPerkBeatUi();
    };
  }, [
    clearAntiPerkBeatUi,
    clearCountdownTimer,
    clearGeneratedSequenceTimer,
    clearLoadingMediaTimers,
    clearManualPauseTimer,
    clearUiHideTimer,
  ]);

  useEffect(() => {
    if (!activeRound) {
      clearUiHideTimer();
      queueMicrotask(() => {
        setMoreOpen(false);
        setIsUiVisible(false);
      });
      return;
    }

    queueMicrotask(() => {
      showUiTemporarily(INITIAL_UI_SHOW_MS);
    });
  }, [activeRound, clearUiHideTimer, showUiTemporarily]);

  useEffect(() => {
    onUiVisibilityChangeRef.current?.(isUiVisible);
  }, [isUiVisible]);

  useEffect(() => {
    setShowProgressBarAlways(initialShowProgressBarAlways);
  }, [initialShowProgressBarAlways]);

  useEffect(() => {
    setShowAntiPerkBeatbar(initialShowAntiPerkBeatbar);
  }, [initialShowAntiPerkBeatbar]);

  useEffect(() => {
    setShowDisconnectedHapticsStatus(initialShowDisconnectedHapticsStatus);
  }, [initialShowDisconnectedHapticsStatus]);

  useEffect(() => {
    if (!activeAntiPerkSequence) return;
    if (loadingCountdown === null) return;
    if (generatedSequenceTimerRef.current !== null) return;

    startGeneratedSequenceSync({
      sequenceId: activeAntiPerkSequence.id,
      durationMs: activeAntiPerkSequence.durationMs,
      actions: activeAntiPerkSequence.actions,
      startedAtMs: activeAntiPerkSequence.startedAtMs,
    });
  }, [
    activeAntiPerkSequence,
    appApiKey,
    connectionKey,
    handyConnected,
    loadingCountdown,
    startGeneratedSequenceSync,
  ]);

  useEffect(() => {
    if (!boardSequence) return;
    if (activeRound) return;
    if (activeGeneratedSequenceRef.current === boardSequence) return;
    void playRandomOneShot();

    clearCountdownTimer();
    clearLoadingMediaTimers();
    clearGeneratedSequenceTimer();
    clearAntiPerkBeatUi();
    activeGeneratedSequenceRef.current = boardSequence;
    const sequence = createActiveAntiPerkSequenceUi(boardSequence);
    const durationSec = sequence.definition.durationSec;

    activeAntiPerkSequenceRef.current = sequence;
    setActiveAntiPerkSequence(sequence);
    setLoadingLabel(sequence.definition.label);
    setLoadingCountdown(durationSec);
    setStatus(t`Running anti-perk sequence...`);
    setActiveVideoUri(null);
    setLoadingMediaIndex(0);
    setSegment({ kind: "main" });
    setFunscriptPosition(null);

    const token = loadingFetchTokenRef.current + 1;
    loadingFetchTokenRef.current = token;
    const cachedLoadingMedia = loadingMediaCacheRef.current.get(booruSearchPrompt);
    if (cachedLoadingMedia && cachedLoadingMedia.length > 0) {
      setLoadingMedia(cachedLoadingMedia);
    } else {
      setLoadingMedia(fallbackLoadingMedia);
      void getCachedBooruMediaForDisplay(booruSearchPrompt, 18).then((cachedMedia) => {
        if (loadingFetchTokenRef.current !== token) return;
        if (cachedMedia.length === 0) return;
        loadingMediaCacheRef.current.set(booruSearchPrompt, cachedMedia);
        setLoadingMedia(cachedMedia);
      });
    }

    void refreshBooruMediaCache(booruSearchPrompt, 18).then((media) => {
      if (loadingFetchTokenRef.current !== token) return;
      if ((loadingCountdownRef.current ?? 0) <= 1) return;
      const nextMedia =
        media.length > 0
          ? media
          : cachedLoadingMedia && cachedLoadingMedia.length > 0
            ? cachedLoadingMedia
            : fallbackLoadingMedia;
      loadingMediaCacheRef.current.set(booruSearchPrompt, nextMedia);
      setLoadingMedia(nextMedia);
    });

    startGeneratedSequenceSync({
      sequenceId: boardSequence,
      durationMs: sequence.durationMs,
      actions: sequence.actions,
      startedAtMs: sequence.startedAtMs,
    });

    countdownTimerRef.current = window.setInterval(() => {
      setLoadingCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearCountdownTimer();
          clearLoadingMediaTimers();
          clearGeneratedSequenceTimer();
          activeGeneratedSequenceRef.current = null;
          clearAntiPerkBeatUi();
          setLoadingCountdown(null);
          setLoadingLabel("");
          setLoadingMedia([]);
          setLoadingMediaIndex(0);
          setStatus(t`Board sequence completed.`);
          void pauseHandyIfNeeded();
          onCompleteBoardSequenceRef.current?.(boardSequence);
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    loadingRotateTimerRef.current = window.setInterval(() => {
      setLoadingMediaIndex((prev) => prev + 1);
    }, LOADING_MEDIA_ROTATE_MS);

    return () => {
      clearCountdownTimer();
      clearLoadingMediaTimers();
      clearGeneratedSequenceTimer();
      if (activeGeneratedSequenceRef.current === boardSequence) {
        activeGeneratedSequenceRef.current = null;
      }
      clearAntiPerkBeatUi();
      void pauseHandyIfNeeded();
    };
  }, [
    activeRound,
    boardSequence,
    booruSearchPrompt,
    clearAntiPerkBeatUi,
    clearCountdownTimer,
    clearGeneratedSequenceTimer,
    clearLoadingMediaTimers,
    createActiveAntiPerkSequenceUi,
    fallbackLoadingMedia,
    pauseHandyIfNeeded,
    playRandomOneShot,
    startGeneratedSequenceSync,
  ]);

  useEffect(() => {
    if (!idleBoardSequence) return;
    if (activeRound) return;
    if (boardSequence) return;
    if (activeGeneratedSequenceRef.current === idleBoardSequence) return;

    clearCountdownTimer();
    clearLoadingMediaTimers();
    clearGeneratedSequenceTimer();
    clearAntiPerkBeatUi();
    activeGeneratedSequenceRef.current = idleBoardSequence;
    const sequence = createActiveAntiPerkSequenceUi(idleBoardSequence);

    setActiveVideoUri(null);
    setLoadingCountdown(null);
    setLoadingLabel("");
    setLoadingMedia([]);
    setLoadingMediaIndex(0);
    setSegment({ kind: "main" });
    setFunscriptPosition(null);

    startGeneratedSequenceSync({
      sequenceId: idleBoardSequence,
      durationMs: sequence.durationMs,
      actions: sequence.actions,
      startedAtMs: sequence.startedAtMs,
      loop: true,
    });

    return () => {
      clearCountdownTimer();
      clearLoadingMediaTimers();
      clearGeneratedSequenceTimer();
      if (activeGeneratedSequenceRef.current === idleBoardSequence) {
        activeGeneratedSequenceRef.current = null;
      }
      clearAntiPerkBeatUi();
      void pauseHandyIfNeeded();
    };
  }, [
    activeRound,
    boardSequence,
    clearAntiPerkBeatUi,
    clearCountdownTimer,
    clearGeneratedSequenceTimer,
    clearLoadingMediaTimers,
    createActiveAntiPerkSequenceUi,
    idleBoardSequence,
    pauseHandyIfNeeded,
    startGeneratedSequenceSync,
  ]);

  useEffect(() => {
    if (!activeRound) return;

    const uris = new Set<string>();
    if (resolvedMainResource?.funscriptUri) uris.add(resolvedMainResource.funscriptUri);
    for (const trigger of fullIntermediaryQueue) {
      if (trigger.resource.funscriptUri) uris.add(trigger.resource.funscriptUri);
    }

    let cancelled = false;
    for (const uri of uris) {
      if (!/^https?:\/\//i.test(uri)) continue;
      if (timelineCacheRef.current.has(uri)) continue;
      void loadFunscriptTimeline(uri).then((loaded) => {
        if (cancelled) return;
        timelineCacheRef.current.set(uri, loaded);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [activeRound, fullIntermediaryQueue, resolvedMainResource?.funscriptUri]);

  useEffect(() => {
    if ((!activeRound || !resolvedMainResource) && !boardSequence && !idleBoardSequence) {
      initializedRoundKeyRef.current = null;
      firedTriggersRef.current = new Set<string>();
      finishRequestedRef.current = false;
      needsMainWindowSeekRef.current = false;
      forceHandySyncMsRef.current = null;
      pendingVideoSeekSecRef.current = null;
      mainResumePositionSecRef.current = null;
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      pendingVideoActivationTokenRef.current += 1;
      clearCountdownTimer();
      clearLoadingMediaTimers();
      clearAntiPerkBeatUi();
      setRandomIntermediaryQueue([]);
      setSegment({ kind: "main" });
      setActiveVideoUri(null);
      setStatus(t`No active round.`);
      setLoadingCountdown(null);
      setLoadingLabel("");
      setLoadingMedia([]);
      setLoadingMediaIndex(0);
      activeGeneratedSequenceRef.current = null;
      foregroundMainVideo.markPlaying(false);
      foregroundIntermediaryVideo.markPlaying(false);
      void stopHandyIfNeeded();
      setPendingCumRoundSummary(null);
      return;
    }

    if (!activeRound || !resolvedMainResource) {
      return;
    }

    const roundKey = `${activeRound.roundId}:${activeRound.fieldId}:${activePlaylistRoundId ?? activeRound.roundId}:${resolvedMainResource.videoUri}`;
    if (initializedRoundKeyRef.current === roundKey) return;
    initializedRoundKeyRef.current = roundKey;
    const recovery = recoveryRef.current;
    recoveryRef.current = null;
    recoveringVideoRef.current = Boolean(recovery);
    const restoreTrigger = (saved: { id: string; atProgress: number; roundId: string }) => {
      const resource = intermediaryResourcePool.find((item) => item.roundId === saved.roundId);
      return resource ? [{ id: saved.id, atProgress: saved.atProgress, resource }] : [];
    };
    const interruption = recovery?.interruption;
    const restoredTrigger = interruption && restoreTrigger(interruption)[0];

    sessionStartedAtRef.current = performance.now();
    firedTriggersRef.current = new Set(recovery?.fired);
    finishRequestedRef.current = false;
    needsMainWindowSeekRef.current = true;

    forceHandySyncMsRef.current = null;
    pendingVideoSeekSecRef.current = interruption?.resumeAtSec ?? recovery?.timeSec ?? null;
    interruptionSeekRef.current = restoredTrigger && recovery ? recovery.timeSec : null;
    // A new round (even of the same video) starts with a fresh damage back-off; the known
    // damaged ranges of the file stay.
    damageResumeSyncPendingRef.current = false;
    damageSkipStateRef.current = createDamageSkipState();
    damageRoundGenerationRef.current += 1;
    openDamageRangeRef.current = null;
    mainHadPlayableDataRef.current = false;
    mainErrorWhileHiddenRef.current = false;
    setDamagedVideoUri(null);
    mainResumePositionSecRef.current = null;
    handyBootstrapKeyRef.current = null;
    handyBootstrapInFlightRef.current = null;
    allowPauseRef.current = false;
    antiPerkCountAtRoundStartRef.current = currentPlayer?.antiPerks.length ?? 0;

    setSegment(
      restoredTrigger && interruption
        ? {
            kind: "intermediary",
            trigger: restoredTrigger,
            resumeAtSec: interruption.resumeAtSec,
          }
        : { kind: "main" }
    );
    setStatus(t`Preparing round video...`);
    activateVideoUri(restoredTrigger?.resource.videoUri ?? resolvedMainResource.videoUri);
    setLoadingCountdown(null);
    setLoadingLabel("");
    setLoadingMedia([]);
    setLoadingMediaIndex(0);
    setFunscriptPosition(null);
    setFunscriptCount(0);
    setPlaybackRateLabel("1.00");
    lastPlaybackRateLabelRef.current = "1.00";
    lastFramePositionRef.current = null;
    lastFrameTimeMsRef.current = null;

    if (recovery) {
      setRandomIntermediaryQueue(recovery.queue.flatMap(restoreTrigger));
      return;
    }
    playRoundStartSound();

    if (
      !allowAutomaticIntermediaries ||
      intermediaryResourcePool.length === 0 ||
      intermediaryProbability <= 0 ||
      Math.random() > intermediaryProbability
    ) {
      setRandomIntermediaryQueue([]);
      return;
    }

    const count = chooseIntermediaryCount(intermediarySelection);

    const queue: IntermediaryTrigger[] = [];
    const usedProgress = new Set<number>();

    for (let i = 0; i < count; i++) {
      const resource =
        deterministicTestIntermediary ??
        intermediaryResourcePool[Math.floor(Math.random() * intermediaryResourcePool.length)];

      if (!resource) continue;

      let atProgress: number;
      let attempts = 0;
      do {
        atProgress = 0.2 + Math.random() * 0.6;
        attempts++;
      } while (usedProgress.has(Math.round(atProgress * 100)) && attempts < 10);

      usedProgress.add(Math.round(atProgress * 100));
      queue.push({
        id: `random-${activeRound.fieldId}-${i}`,
        atProgress,
        resource,
      });
    }

    setRandomIntermediaryQueue(queue);
  }, [
    activeRound,
    activePlaylistRoundId,
    allowAutomaticIntermediaries,
    currentPlayer,
    deterministicTestIntermediary,
    intermediaryProbability,
    intermediarySelection,
    intermediaryResourcePool,
    resolvedMainResource,
    boardSequence,
    idleBoardSequence,
    activateVideoUri,
    clearAntiPerkBeatUi,
    clearCountdownTimer,
    clearLoadingMediaTimers,
    foregroundIntermediaryVideo,
    foregroundMainVideo,
    stopHandyIfNeeded,
  ]);

  useEffect(() => {
    if (!activeRound || !currentPlayer || activeRound.phaseKind !== "normal") return;
    if (segment.kind !== "main" || isIntermediaryScreenActive) return;
    if (!resolvedMainResource) return;

    const sequenceType = currentPlayer.antiPerks.includes("milker")
      ? "milker"
      : currentPlayer.antiPerks.includes("jackhammer")
        ? "jackhammer"
        : null;
    if (!sequenceType) return;

    const triggerId = `anti-seq-${sequenceType}-${activeRound.fieldId}`;
    if (firedTriggersRef.current.has(triggerId)) return;
    if (activeGeneratedSequenceRef.current === sequenceType) return;
    firedTriggersRef.current.add(triggerId);
    activeGeneratedSequenceRef.current = sequenceType;
    void playRandomOneShot();
    clearAntiPerkBeatUi();
    const sequence = createActiveAntiPerkSequenceUi(sequenceType);
    const video = mainVideoRef.current;
    const knownDurationSec =
      Number.isFinite(video?.duration) && (video?.duration ?? 0) > 0
        ? (video?.duration ?? 0)
        : (mainResourceDurationSec ?? Number.NaN);
    const mainWindow = resolveMainWindowForDuration(knownDurationSec);
    const resumeAtSec = clampToPlaybackWindow(Math.max(0, video?.currentTime ?? 0), mainWindow);
    mainResumePositionSecRef.current = resumeAtSec;

    if (video && !video.paused) {
      allowPauseRef.current = true;
      video.pause();
    }

    activeAntiPerkSequenceRef.current = sequence;
    setActiveAntiPerkSequence(sequence);
    startGeneratedSequenceSync({
      sequenceId: sequenceType,
      durationMs: sequence.durationMs,
      actions: sequence.actions,
      startedAtMs: sequence.startedAtMs,
    });
    runSegmentTransition({
      label: sequence.definition.label,
      countdownSec: sequence.definition.durationSec,
      statusWhileCountdown: sequence.definition.statusWhileCountdown,
      sound: "intermediary",
      plan: {
        nextSegment: { kind: "main" },
        nextVideoUri: resolvedMainResource.videoUri,
        status: t`Returning to main round video.`,
        pendingSeekSec: resumeAtSec,
      },
      onComplete: () => {
        clearGeneratedSequenceTimer();
        activeGeneratedSequenceRef.current = null;
        clearAntiPerkBeatUi();
        void pauseHandyIfNeeded();
        onCompleteBoardSequenceRef.current?.(sequenceType);
      },
    });
  }, [
    activeRound,
    clearAntiPerkBeatUi,
    clearGeneratedSequenceTimer,
    currentPlayer,
    createActiveAntiPerkSequenceUi,
    isIntermediaryScreenActive,
    mainResourceDurationSec,
    pauseHandyIfNeeded,
    playRandomOneShot,
    resolveMainWindowForDuration,
    resolvedMainResource,
    runSegmentTransition,
    segment.kind,
    startGeneratedSequenceSync,
  ]);

  useEffect(() => {
    if (!activeRound || segment.kind !== "main" || isIntermediaryScreenActive) return;
    if (!needsMainWindowSeekRef.current) return;

    const video = mainVideoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_METADATA) return;

    const mainWindow = resolveMainWindowForDuration(video.duration);
    const pendingSeek = pendingVideoSeekSecRef.current;
    const requestedSec =
      pendingSeek != null ? clampToPlaybackWindow(pendingSeek, mainWindow) : mainWindow.startSec;
    const targetSec = jumpPastKnownDamage(video, requestedSec, mainWindow);
    if (Math.abs(video.currentTime - targetSec) > MAIN_WINDOW_SEEK_EPSILON_SEC) {
      if (targetSec !== requestedSec) {
        showDamageSkipNotice(requestedSec);
        if (damageResumeSyncPendingRef.current) {
          retargetResume(damageSkipStateRef.current, targetSec);
        }
        forceHandySyncMsRef.current = Math.max(0, targetSec * 1000);
        handyForceTimeSyncRef.current = true;
      }
      video.currentTime = targetSec;
    }
    needsMainWindowSeekRef.current = false;
    if (pendingSeek != null) {
      pendingVideoSeekSecRef.current = null;
    }
  }, [
    activeRound,
    isIntermediaryScreenActive,
    jumpPastKnownDamage,
    resolveMainWindowForDuration,
    segment.kind,
    showDamageSkipNotice,
  ]);

  useEffect(() => {
    if (boardSequence && !activeRound) return;
    const funscriptUri = activeSegmentResource?.funscriptUri;
    const intensityCap = currentPlayer?.pendingIntensityCap ?? null;
    const shouldInvert =
      Boolean(activeSegmentResource?.invertFunscript) ||
      Boolean(currentPlayer?.antiPerks.includes("antigravity"));
    if (!funscriptUri) {
      setTimeline(null);
      setTimelineUri(null);
      setFunscriptCount(0);
      setFunscriptPosition(null);
      setStatus((prev) => (loadingCountdown !== null ? prev : t`Playing video (no funscript).`));
      return;
    }

    const cached = timelineCacheRef.current.get(funscriptUri) ?? null;
    if (cached) {
      let resolvedTimeline = applyTimelineIntensityCap(cached, intensityCap);
      resolvedTimeline = invertTimeline(resolvedTimeline, shouldInvert);
      setTimeline(resolvedTimeline);
      setTimelineUri(funscriptUri);
      const count = resolvedTimeline?.actions.length ?? 0;
      setFunscriptCount(count);
      setStatus(count > 0 ? t`Playing video + funscript.` : t`Playing video (empty funscript).`);
      return;
    }

    let cancelled = false;
    setTimeline(null);
    setTimelineUri(funscriptUri);
    setFunscriptPosition(null);

    void loadFunscriptTimeline(funscriptUri).then((loaded) => {
      if (cancelled) return;
      timelineCacheRef.current.set(funscriptUri, loaded);
      let resolvedTimeline = applyTimelineIntensityCap(loaded, intensityCap);
      resolvedTimeline = invertTimeline(resolvedTimeline, shouldInvert);
      setTimeline(resolvedTimeline);
      setTimelineUri(funscriptUri);
      const count = resolvedTimeline?.actions.length ?? 0;
      setFunscriptCount(count);
      setStatus(count > 0 ? t`Playing video + funscript.` : t`Playing video (empty funscript).`);
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeRound,
    activeSegmentResource?.funscriptUri,
    activeSegmentResource?.invertFunscript,
    boardSequence,
    currentPlayer?.pendingIntensityCap,
    currentPlayer?.antiPerks,
  ]);

  useEffect(() => {
    if (
      !roundRecovery ||
      !activeRound ||
      !activePlaylistRoundId ||
      !activeVideoUri ||
      isIntermediaryScreenActive
    )
      return;
    const describe = ({ id, atProgress, resource }: IntermediaryTrigger) => ({
      id,
      atProgress,
      roundId: resource.roundId ?? "",
    });
    const queue = randomIntermediaryQueue.map(describe);
    const interruption =
      segment.kind === "intermediary"
        ? { ...describe(segment.trigger), resumeAtSec: segment.resumeAtSec }
        : null;
    const initialVideo = interruption ? intermediaryVideoRef.current : mainVideoRef.current;
    let timer: number | undefined;
    const sample = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sample, RECOVERY_SAMPLE_INTERVAL_MS);
      const video = interruption ? intermediaryVideoRef.current : mainVideoRef.current;
      if (
        !video ||
        video.readyState < HTMLMediaElement.HAVE_METADATA ||
        video.seeking ||
        video.ended ||
        finishRequestedRef.current ||
        (interruption ? interruptionSeekRef.current != null : needsMainWindowSeekRef.current)
      )
        return;
      initialVideo?.removeEventListener("playing", sample);
      roundRecovery.record({
        clipId: activePlaylistRoundId,
        timeSec: video.currentTime,
        queue,
        fired: [...firedTriggersRef.current],
        interruption,
      });
    };
    // The initial seek may still be pending when the source becomes active.
    initialVideo?.addEventListener("playing", sample, { once: true });
    sample();
    return () => {
      initialVideo?.removeEventListener("playing", sample);
      window.clearTimeout(timer);
    };
  }, [
    roundRecovery,
    activeRound,
    activePlaylistRoundId,
    activeVideoUri,
    isIntermediaryScreenActive,
    segment,
    randomIntermediaryQueue,
  ]);

  useEffect(() => {
    if (!activeRound || !activeVideoUri || isIntermediaryScreenActive) return;

    let cancelled = false;
    let rafId = 0;

    const tick = () => {
      if (cancelled) return;

      const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
      if (!video) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const timeMs = video.currentTime * 1000;
      const effectiveTimeMs = applyHandyOffsetMs(timeMs);
      lastFrameTimeMsRef.current = timeMs;

      const position = getFunscriptPositionAtMs(timeline, effectiveTimeMs);
      if (position !== lastFramePositionRef.current) {
        lastFramePositionRef.current = position;
        setFunscriptPosition(position);
        onFunscriptFrame?.({ timeMs: effectiveTimeMs, position });
      }

      if (timeline && handyPreviewRef.current) {
        const session = handySessionRef.current;
        const synced = session ? syncedHapticsTrajectories.get(session) : undefined;
        const deviceMotion = synced?.source === timeline.actions ? synced : undefined;
        const deviceOffsetMs = deviceMotion?.deviceOffsetMs ?? 0;
        const source = (timelineUri ? timelineCacheRef.current.get(timelineUri) : null) ?? timeline;
        const comparing =
          source !== timeline || offsetMs + deviceOffsetMs !== 0 || deviceMotion?.modified;
        const original = comparing ? getFunscriptPositionAtMs(source, timeMs) : null;
        const adjusted =
          deviceMotion?.modified || deviceOffsetMs !== 0
            ? getFunscriptPositionAtMs(
                deviceMotion?.timeline ?? timeline,
                Math.max(0, effectiveTimeMs + deviceOffsetMs)
              )
            : position;
        const previous = handyPreviewPositionsRef.current;
        if (previous.adjusted !== adjusted || previous.original !== original) {
          updateHandyPreview(adjusted, original);
        }
      }

      if (segment.kind === "main") {
        const knownDurationSec =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : (mainResourceDurationSec ?? 0);
        const { startSec, endSec } = resolveMainWindowForDuration(knownDurationSec);
        if (video.currentTime < startSec - MAIN_WINDOW_SEEK_EPSILON_SEC) {
          video.currentTime = startSec;
        }

        const cutEndSec = skipCutIfNeeded(
          Math.max(video.currentTime, startSec),
          resolvedMainResource?.cutRanges
        );
        // A cut that ends inside known damage lands past it: the frame check below waits
        // while seeking, and the decoder could fail at the cut's end first.
        const skippedToSec =
          cutEndSec === null ? null : jumpPastKnownDamage(video, cutEndSec, { startSec, endSec });
        if (cutEndSec !== null && skippedToSec !== cutEndSec) showDamageSkipNotice(cutEndSec);
        if (skippedToSec !== null) {
          video.currentTime = skippedToSec;
          // A cut is a discontinuous seek in the source timeline. The regular
          // Handy push loop only corrects its clock periodically, so merely
          // updating video.currentTime can leave the device playing the part
          // of the funscript that the video just skipped. Keep the exact seek
          // target until it has been sent and bypass the runtime time filter.
          forceHandySyncMsRef.current = Math.max(0, skippedToSec * 1000);
          handyForceTimeSyncRef.current = true;
        }

        // Jump over parts of the file known to be damaged before the decoder reaches them.
        if (
          !video.seeking &&
          // While a reload is in flight the video reads 0 s; its own seek target applies.
          !damageResumeSyncPendingRef.current &&
          knownDamageRangesRef.current.length > 0 &&
          isPlayingOriginalFile(video)
        ) {
          const damageJumpSec = findKnownRangeJump(video.currentTime, knownDamageRangesRef.current);
          if (damageJumpSec !== null && damageJumpSec > video.currentTime) {
            const targetSec = endSec !== null ? Math.min(damageJumpSec, endSec) : damageJumpSec;
            showDamageSkipNotice(video.currentTime);
            video.currentTime = targetSec;
            forceHandySyncMsRef.current = Math.max(0, targetSec * 1000);
            handyForceTimeSyncRef.current = true;
          }
        }

        const mainCurrentTimeSec = Math.max(video.currentTime, startSec);
        if (endSec !== null && mainCurrentTimeSec >= endSec - MAIN_WINDOW_END_TOLERANCE_SEC) {
          allowPauseRef.current = true;
          video.pause();
          finishWithSummary();
          return;
        }

        const rawBoundedDurationSec =
          endSec !== null
            ? Math.max(0, endSec - startSec)
            : knownDurationSec > startSec
              ? Math.max(0, knownDurationSec - startSec)
              : 0;
        const boundedDurationSec =
          endSec !== null
            ? getEffectiveDurationMs(
                startSec * 1000,
                endSec * 1000,
                resolvedMainResource?.cutRanges
              ) / 1000
            : rawBoundedDurationSec;
        const elapsedInWindowSec =
          getEffectiveElapsedMs(
            mainCurrentTimeSec * 1000,
            startSec * 1000,
            resolvedMainResource?.cutRanges
          ) / 1000;
        playbackTimeLabelStore.set(formatPlaybackTimeLabel(elapsedInWindowSec, boundedDurationSec));
        const nextProgress =
          boundedDurationSec > 0
            ? Math.max(0, Math.min(1, elapsedInWindowSec / boundedDurationSec))
            : 0;
        setPlaybackProgress(nextProgress);

        const rate = computePlaybackRate(sessionModifiers, {
          elapsedSessionSec: (performance.now() - sessionStartedAtRef.current) / 1000,
          currentTimeSec: elapsedInWindowSec,
          durationSec: boundedDurationSec,
        });

        if (Math.abs(video.playbackRate - rate) > 0.01) {
          video.playbackRate = rate;
        }

        const nextLabel = video.playbackRate.toFixed(2);
        if (nextLabel !== lastPlaybackRateLabelRef.current) {
          lastPlaybackRateLabelRef.current = nextLabel;
          setPlaybackRateLabel(nextLabel);
        }

        const nextTrigger = fullIntermediaryQueue.find(
          (trigger) =>
            !firedTriggersRef.current.has(trigger.id) && nextProgress >= trigger.atProgress
        );

        if (nextTrigger) {
          const resumeAtSec = clampToPlaybackWindow(mainCurrentTimeSec, { startSec, endSec });
          allowPauseRef.current = true;
          video.pause();
          startIntermediary(nextTrigger, resumeAtSec, t`Intermediary clip spawned.`);
        }
      } else {
        const knownDurationSec =
          Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        const { startSec, endSec } = resolvePlaybackWindowForDuration(
          activeSegmentResource,
          knownDurationSec
        );
        if (video.currentTime < startSec - INTERMEDIARY_WINDOW_SEEK_EPSILON_SEC) {
          video.currentTime = startSec;
        }

        const intermediaryCurrentTimeSec = Math.max(video.currentTime, startSec);
        if (
          endSec !== null &&
          intermediaryCurrentTimeSec >= endSec - MAIN_WINDOW_END_TOLERANCE_SEC
        ) {
          allowPauseRef.current = true;
          video.pause();
          endIntermediaryAndResume();
          return;
        }

        const boundedDurationSec =
          endSec !== null
            ? Math.max(0, endSec - startSec)
            : knownDurationSec > startSec
              ? Math.max(0, knownDurationSec - startSec)
              : 0;
        const elapsedInWindowSec = Math.max(0, intermediaryCurrentTimeSec - startSec);
        playbackTimeLabelStore.set(formatPlaybackTimeLabel(elapsedInWindowSec, boundedDurationSec));
        const nextProgress =
          boundedDurationSec > 0
            ? Math.max(0, Math.min(1, elapsedInWindowSec / boundedDurationSec))
            : 0;
        setPlaybackProgress(nextProgress);
        if (Math.abs(video.playbackRate - 1) > 0.01) {
          video.playbackRate = 1;
        }
        if (lastPlaybackRateLabelRef.current !== "1.00") {
          lastPlaybackRateLabelRef.current = "1.00";
          setPlaybackRateLabel("1.00");
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [
    activeRound,
    activeVideoUri,
    applyHandyOffsetMs,
    activeSegmentResource,
    endIntermediaryAndResume,
    fullIntermediaryQueue,
    isIntermediaryScreenActive,
    jumpPastKnownDamage,
    offsetMs,
    onFunscriptFrame,
    segment.kind,
    sessionModifiers,
    finishWithSummary,
    resolvedMainResource,
    resolveMainWindowForDuration,
    startIntermediary,
    timeline,
    timelineUri,
    updateHandyPreview,
    formatPlaybackTimeLabel,
    showDamageSkipNotice,
    isPlayingOriginalFile,
    playbackTimeLabelStore,
  ]);

  useEffect(() => {
    playbackTimeLabelStore.set("0:00 / 0:00");
    playbackProgressRef.current = -1;
    setPlaybackProgress(0);
  }, [activeRound?.roundId, activeRound?.phaseKind, segment.kind, playbackTimeLabelStore]);

  useEffect(() => {
    if (handledHandySessionRevisionRef.current === handySessionRevision) return;
    handledHandySessionRevisionRef.current = handySessionRevision;
    handyBootstrapKeyRef.current = null;
    handyBootstrapInFlightRef.current = null;
    handyLastPushAtRef.current = 0;
    handyLastSuccessAtRef.current = 0;
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });
    void disconnectHandySessionIfNeeded();
  }, [disconnectHandySessionIfNeeded, handySessionRevision, setSyncStatus]);

  useEffect(() => {
    if (!handyConnected) {
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      void disconnectHandySessionIfNeeded();
      resetHandySync("disconnected", null);
      return;
    }
    if (!hasRequiredHapticsConnection) {
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      void disconnectHandySessionIfNeeded();
      resetHandySync("missing-key", t`Missing haptics connection settings.`);
      return;
    }
    if (handySessionRef.current && handySessionConfigRef.current) {
      const currentTopology = getHapticsSessionTopologyKey(handySessionConfigRef.current);
      const nextTopology = getHapticsSessionTopologyKey(hapticsConfig);
      if (currentTopology === nextTopology) {
        handySessionConfigRef.current = hapticsConfig;
        return;
      }
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      void disconnectHandySessionIfNeeded();
    }
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });
  }, [
    disconnectHandySessionIfNeeded,
    handyConnected,
    hapticsConfig,
    hasRequiredHapticsConnection,
    resetHandySync,
    setSyncStatus,
  ]);

  useEffect(
    () => () => {
      void disconnectHandySessionRef.current();
    },
    []
  );

  useEffect(() => {
    if (!handyManuallyStopped) return;
    abortHandySyncLocally();
    setStatus(t`TheHandy stopped manually.`);
    void stopHandyIfNeeded();
  }, [abortHandySyncLocally, handyManuallyStopped, stopHandyIfNeeded]);

  useEffect(() => {
    if (!activeRound) return;
    if (!isIntermediaryScreenActive) return;
    if (activeAntiPerkSequence) return;

    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (video && !video.paused) {
      allowPauseRef.current = true;
      video.pause();
    }

    if (!handyConnected) return;
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });
    // Use pause instead of stop to keep the HSP buffer alive so the
    // Handy can resume instantly when returning to the main segment.
    void pauseHandyIfNeeded();
  }, [
    activeAntiPerkSequence,
    activeRound,
    handyConnected,
    isIntermediaryScreenActive,
    pauseHandyIfNeeded,
    segment.kind,
    setSyncStatus,
  ]);

  // Preload the main funscript into TheHandy during the "RETURNING TO MAIN"
  // countdown so the device is immediately ready when playback resumes.
  useEffect(() => {
    if (!isIntermediaryScreenActive) return;
    if (!shouldUseHandySync) return;
    if (!resolvedMainResource?.funscriptUri) return;
    if (loadingLabel !== t`RETURNING TO MAIN`) return;

    // IMPORTANT: Read the MAIN timeline from cache, NOT from `timeline` state.
    // During the intermediary, `timeline` state holds the intermediary's funscript.
    const mainTimeline = timelineCacheRef.current.get(resolvedMainResource.funscriptUri);
    const mainActions = mainTimeline?.actions ?? [];
    if (mainActions.length === 0) return;

    const knownDurationSec =
      Number.isFinite(mainVideoRef.current?.duration) && (mainVideoRef.current?.duration ?? 0) > 0
        ? (mainVideoRef.current?.duration ?? 0)
        : (mainResourceDurationSec ?? Number.NaN);
    const resumeMs =
      segment.kind === "intermediary"
        ? clampToPlaybackWindow(
            mainResumePositionSecRef.current ?? segment.resumeAtSec,
            resolveMainWindowForDuration(knownDurationSec)
          ) * 1000
        : 0;

    let cancelled = false;
    void (async () => {
      try {
        if (!hasRequiredHapticsConnection) return;
        const session = await ensureHandySession();
        if (!session || cancelled) return;

        // The intermediary's sendHapticsSync will have overwritten loadedScriptId
        // with the intermediary's script. Force a fresh upload of the main
        // script by clearing the stale ID before preloading.
        if ("loadedScriptId" in session) session.loadedScriptId = null;

        await preloadHapticsScript(
          hapticsConfig,
          session,
          `${resolvedMainResource.videoUri}:main`,
          mainActions,
          resumeMs
        );
        if (cancelled || deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef)) return;
      } catch {
        // Best-effort preload — errors are not fatal; normal sync will retry.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    ensureHandySession,
    hapticsConfig,
    hasRequiredHapticsConnection,
    isIntermediaryScreenActive,
    loadingLabel,
    mainResourceDurationSec,
    resolvedMainResource,
    resolveMainWindowForDuration,
    segment,
    shouldUseHandySync,
  ]);

  useEffect(() => {
    if (!shouldUseHandySync) return;
    setHandySyncState("connecting");
    setHandySyncError(null);
    setSyncStatus({ synced: false, error: null });
    handyLastPushAtRef.current = 0;
    handyLastPushPosRef.current = null;
    handyLastSuccessAtRef.current = 0;
  }, [activeVideoUri, segment.kind, setSyncStatus, shouldUseHandySync]);

  useEffect(() => {
    const activeBootstrapKey =
      activeRound && activeVideoUri
        ? [
            activeRound.roundId,
            activeRound.fieldId,
            segment.kind,
            activeVideoUri,
            timelineUri ?? activeSegmentResource?.funscriptUri ?? "",
          ].join(":")
        : null;

    if (!activeBootstrapKey) {
      handyBootstrapKeyRef.current = null;
      handyBootstrapInFlightRef.current = null;
      return;
    }

    if (
      handyBootstrapKeyRef.current !== null &&
      handyBootstrapKeyRef.current !== activeBootstrapKey
    ) {
      handyBootstrapKeyRef.current = null;
    }
    if (
      handyBootstrapInFlightRef.current !== null &&
      handyBootstrapInFlightRef.current !== activeBootstrapKey
    ) {
      handyBootstrapInFlightRef.current = null;
    }
  }, [activeRound, activeSegmentResource?.funscriptUri, activeVideoUri, segment.kind, timelineUri]);

  useEffect(() => {
    if (!shouldUseHandySync) return;
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    void bootstrapHandySyncIfReady();
  }, [
    activeRound,
    activeVideoUri,
    bootstrapHandySyncIfReady,
    segment.kind,
    shouldUseHandySync,
    timeline,
    timelineUri,
  ]);

  useEffect(() => {
    if (!shouldUseHandySync) return;
    if (!activeRound || !activeVideoUri) return;
    if (isIntermediaryScreenActive) return;
    if (handyManuallyStopped) return;

    let cancelled = false;
    const pushSync = () => {
      const motionEpochAtStart = motionEpochRef.current;
      if (cancelled) return;
      if (finishRequestedRef.current) return;
      if (manualPauseTimerRef.current !== null) return;
      if (handyPushInFlightRef.current) return;
      if (
        deviceMotionBlocked(
          handyManuallyStoppedRef,
          reportSuspendedRef,
          motionEpochRef,
          motionEpochAtStart
        )
      )
        return;
      if (isReportSuspendedNow()) return;

      const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
      const actions = timeline?.actions ?? [];
      if (!video || actions.length === 0) return;
      // During a reload past damage the video reads 0 until its seek lands; onSeeked resyncs.
      if (segment.kind === "main" && damageResumeSyncPendingRef.current) return;

      const forcedSyncTimeMs = forceHandySyncMsRef.current;
      const timeMs = forcedSyncTimeMs ?? Math.max(0, video.currentTime * 1000);
      const effectiveTimeMs = applyHandyOffsetMs(timeMs);
      const position = getFunscriptPositionAtMs(timeline, effectiveTimeMs);
      if (position === null) return;

      const now = Date.now();
      if (
        !handyForceTimeSyncRef.current &&
        now - handyLastPushAtRef.current < hapticsPushIntervalMs
      )
        return;

      const offsetRevision = handyOffsetRevisionRef.current;
      const shouldForceTimeSync = handyForceTimeSyncRef.current;

      const playbackRate = video.playbackRate ?? 1;
      handyPushInFlightRef.current = true;

      void (async () => {
        try {
          if (
            deviceMotionBlocked(
              handyManuallyStoppedRef,
              reportSuspendedRef,
              motionEpochRef,
              motionEpochAtStart
            )
          )
            return;
          if (!hasRequiredHapticsConnection) return;

          const session = await ensureHandySession();
          if (
            !session ||
            deviceMotionBlocked(
              handyManuallyStoppedRef,
              reportSuspendedRef,
              motionEpochRef,
              motionEpochAtStart
            ) ||
            manualPauseTimerRef.current !== null
          )
            return;

          const syncResult = await sendHapticsSync(
            hapticsConfig,
            session,
            effectiveTimeMs,
            playbackRate,
            `${activeVideoUri}:${segment.kind}`,
            actions,
            {
              isCurrent: createMotionGuard(
                handyManuallyStoppedRef,
                reportSuspendedRef,
                motionEpochRef
              ),
              ...(shouldForceTimeSync ? { forceTimeSync: true, timeFilter: null } : {}),
              ...getPlayerPlaybackState(hapticsConfig, video, offsetMs),
            }
          );
          // Dropped as stale before dispatch: never publish success for it.
          if (syncResult === "cancelled") return;
          if (
            deviceMotionBlocked(
              handyManuallyStoppedRef,
              reportSuspendedRef,
              motionEpochRef,
              motionEpochAtStart
            )
          )
            return;

          const sentAt = Date.now();
          handyLastPushAtRef.current = sentAt;
          handyLastPushPosRef.current = position;
          handyLastSuccessAtRef.current = sentAt;
          if (shouldForceTimeSync) {
            if (handyOffsetRevisionRef.current === offsetRevision) {
              handyForceTimeSyncRef.current = false;
            }
          }
          // Do not erase a seek that arrived while this request was in flight.
          if (forceHandySyncMsRef.current === forcedSyncTimeMs) {
            forceHandySyncMsRef.current = null;
          }
          setHandySyncState("synced");
          setHandySyncError(null);
          setSyncStatus({ synced: true, error: null });
        } catch (error) {
          if (
            deviceMotionBlocked(
              handyManuallyStoppedRef,
              reportSuspendedRef,
              motionEpochRef,
              motionEpochAtStart
            )
          )
            return;
          handyBootstrapKeyRef.current = null;
          // A temporary Handy timeout must not stop and flush a healthy stream.
          // Keep its session so the next tick retries the failed command.
          if (hapticsConfig.provider !== "thehandy") {
            void disconnectHandySessionIfNeeded();
          }
          handyLastPushAtRef.current = Date.now();
          const message =
            error instanceof Error ? error.message : t`Failed to stream sync position to haptics.`;
          setHandySyncState("error");
          setHandySyncError(message);
          setSyncStatus({ synced: false, error: message });
        } finally {
          handyPushInFlightRef.current = false;
          // Apply the newest offset as soon as the previous request completes.
          if (handyOffsetRevisionRef.current !== offsetRevision) {
            pushHandySyncRef.current?.();
          }
        }
      })();
    };
    pushHandySyncRef.current = pushSync;
    const timer = window.setInterval(pushSync, hapticsPushIntervalMs);

    return () => {
      cancelled = true;
      if (pushHandySyncRef.current === pushSync) pushHandySyncRef.current = null;
      window.clearInterval(timer);
    };
  }, [
    isReportSuspendedNow,
    activeRound,
    activeVideoUri,
    applyHandyOffsetMs,
    disconnectHandySessionIfNeeded,
    ensureHandySession,
    handyManuallyStopped,
    hapticsConfig,
    hapticsPushIntervalMs,
    hasRequiredHapticsConnection,
    isIntermediaryScreenActive,
    offsetMs,
    segment.kind,
    setSyncStatus,
    shouldUseHandySync,
    timeline,
  ]);

  useEffect(() => {
    if (handyOffsetMsRef.current === offsetMs) return;
    handyOffsetMsRef.current = offsetMs;
    pushHandySyncRef.current?.();
  }, [offsetMs]);

  useEffect(() => {
    if (!handyConnected) return;
    const timer = window.setInterval(() => {
      if (deviceMotionBlocked(handyManuallyStoppedRef, reportSuspendedRef)) return;
      if (handySyncState !== "synced") return;
      if (Date.now() - handyLastSuccessAtRef.current <= HANDY_SYNC_STALE_MS) return;
      setHandySyncState("connecting");
      setSyncStatus({ synced: false, error: null });
    }, 400);

    return () => {
      window.clearInterval(timer);
    };
  }, [handyConnected, handySyncState, setSyncStatus]);

  useEffect(() => {
    if (!activeRound || !activeVideoUri) return;
    if (isIntermediaryScreenActive) return;

    if (shouldGatePlaybackForHandyStart) {
      let timer: number | null = null;
      if (handySyncState === "error") {
        setStatus(t`The device reported a sync error. Retrying momentarily...`);
        timer = window.setTimeout(() => {
          void bootstrapHandySyncIfReady();
        }, 1500);
      } else {
        setStatus(t`Waiting for TheHandy sync before playback...`);
        void bootstrapHandySyncIfReady();
      }

      const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
      if (video && !video.paused) {
        allowPauseRef.current = true;
        video.pause();
      }
      return () => {
        if (timer !== null) window.clearTimeout(timer);
      };
    }

    tryPlayVideo();
  }, [
    activeRound,
    activeVideoUri,
    bootstrapHandySyncIfReady,
    handySyncState,
    isIntermediaryScreenActive,
    segment.kind,
    shouldGatePlaybackForHandyStart,
    tryPlayVideo,
  ]);

  useEffect(() => {
    if (!activeRound || !activeVideoUri) return;
    if (isIntermediaryScreenActive) return;
    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;

    // Metadata can arrive before asynchronous source activation. Reloading here
    // would undo the initial recovery seek made by onLoadedMetadata.
    if (recoveringVideoRef.current) {
      recoveringVideoRef.current = false;
      if (
        video.readyState >= HTMLMediaElement.HAVE_METADATA &&
        (segment.kind === "main"
          ? !needsMainWindowSeekRef.current
          : interruptionSeekRef.current == null)
      )
        return;
    }
    const pendingSeek = pendingVideoSeekSecRef.current;
    if (pendingSeek != null && segment.kind === "main") {
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        // E.g. back from an interjection: a resume point inside known damage would fail
        // while seeking, before the frame loop could jump it.
        const targetSec = jumpPastKnownDamage(
          video,
          pendingSeek,
          resolveMainWindowForDuration(video.duration)
        );
        if (targetSec !== pendingSeek) {
          showDamageSkipNotice(pendingSeek);
          if (damageResumeSyncPendingRef.current) {
            retargetResume(damageSkipStateRef.current, targetSec);
          }
          forceHandySyncMsRef.current = Math.max(0, targetSec * 1000);
          handyForceTimeSyncRef.current = true;
        }
        video.currentTime = targetSec;
        pendingVideoSeekSecRef.current = null;
        return;
      }
    }

    video.load();
  }, [
    activeRound?.fieldId,
    activeRound?.roundId,
    activeVideoUri,
    isIntermediaryScreenActive,
    jumpPastKnownDamage,
    segment.kind,
    resolvedMainVideoSrc,
    resolvedIntermediaryVideoSrc,
  ]);

  useEffect(() => {
    if (!activeRound || shortcutsSuspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA")
      )
        return;
      if (event.repeat) return;
      // A dialog / overlay on top (e.g. Haptics Controls) suspends playback shortcuts.
      if (anyModalDialogOpen()) return;

      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && key === "s") {
        if (canSaveOffsetToRound) {
          event.preventDefault();
          handleSaveOffsetToRound();
        }
        return;
      }

      if (key === "r") {
        event.preventDefault();
        void resyncHandyTiming();
        return;
      }

      if (allowTestSkip && key === "k") {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        finishWithSummary("test-skip");
        return;
      }
      if (!canUseDebugRoundControls) return;

      if (key === "i") {
        event.preventDefault();
        triggerTestIntermediary();
        return;
      }
      if (key === "j") {
        event.preventDefault();
        endIntermediaryAndResume(t`Development: intermediary ended early.`);
        return;
      }
      if (key === "k") {
        event.preventDefault();
        finishWithSummary();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    activeRound,
    shortcutsSuspended,
    canSaveOffsetToRound,
    endIntermediaryAndResume,
    finishWithSummary,
    handleSaveOffsetToRound,
    canUseDebugRoundControls,
    allowTestSkip,
    resyncHandyTiming,
    triggerTestIntermediary,
  ]);

  const handleOverlayMouseMove = useCallback(() => {
    const now = Date.now();
    if (now - lastMouseMoveAtRef.current < 120) return;
    lastMouseMoveAtRef.current = now;
    showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
  }, [showUiTemporarily]);

  const hasUnlimitedFinalCumPauses = Boolean(
    activeRound?.phaseKind === "cum" && allowPausingDuringFinalCumRound
  );
  const canUsePauseControl = Boolean(
    activeRound &&
    roundControl &&
    (activeRound.phaseKind === "normal" || hasUnlimitedFinalCumPauses)
  );
  const hasAvailablePause = hasUnlimitedFinalCumPauses || (roundControl?.pauseCharges ?? 0) > 0;
  const canUseSkipControl = Boolean(
    activeRound && activeRound.phaseKind === "normal" && roundControl
  );
  const showRemoteLoadingIndicator =
    isActiveResolvedVideoRemote &&
    isRemoteVideoLoading &&
    !isIntermediaryScreenActive &&
    !isWaitingForHandyStart;

  useEffect(() => {
    if (!showRemoteLoadingIndicator || failedVideoUri) return;
    const role = segment.kind === "main" ? "main" : "intermediary";
    const video = role === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;

    const readProgress = () => {
      const { buffered } = video;
      const bufferedEnd = buffered.length > 0 ? buffered.end(buffered.length - 1) : 0;
      return `${video.currentTime.toFixed(2)}:${bufferedEnd.toFixed(2)}`;
    };
    let lastProgress = readProgress();
    let lastProgressAtMs = Date.now();

    const intervalId = window.setInterval(() => {
      const progress = readProgress();
      if (progress !== lastProgress) {
        lastProgress = progress;
        lastProgressAtMs = Date.now();
        return;
      }
      if (Date.now() - lastProgressAtMs < REMOTE_STREAM_STALL_TIMEOUT_MS) return;
      window.clearInterval(intervalId);
      const stalledSrc = video.currentSrc || activeResolvedVideoSrc;
      recordVideoDiagnosticEvent("stall-timeout", { role, src: stalledSrc });
      finishPlaybackTelemetry(role, "abandoned");
      video.pause();
      setIsRemoteVideoLoading(false);
      setFailedVideoUri(stalledSrc || "remote-stream");
    }, REMOTE_STREAM_STALL_POLL_MS);

    return () => window.clearInterval(intervalId);
  }, [
    activeResolvedVideoSrc,
    failedVideoUri,
    finishPlaybackTelemetry,
    recordVideoDiagnosticEvent,
    segment.kind,
    showRemoteLoadingIndicator,
  ]);

  useEffect(() => {
    const nextPreviewState = {
      active: Boolean(activeRound),
      loading: Boolean(
        activeRound &&
        (loadingCountdown !== null || showRemoteLoadingIndicator || isWaitingForHandyStart)
      ),
    };
    const previousPreviewState = lastPreviewStateRef.current;
    if (
      previousPreviewState?.active === nextPreviewState.active &&
      previousPreviewState.loading === nextPreviewState.loading
    ) {
      return;
    }
    lastPreviewStateRef.current = nextPreviewState;
    onPreviewStateChangeRef.current?.(nextPreviewState);
  }, [activeRound, isWaitingForHandyStart, loadingCountdown, showRemoteLoadingIndicator]);

  const handleUsePauseControl = useCallback(() => {
    if (!canUsePauseControl || !roundControl) return;
    // A paid pause is already running: pressing again (button, keyboard or controller Y)
    // must not spend another charge or restart the timer.
    if (manualPauseTimerRef.current !== null) return;
    if (!hasAvailablePause) return;
    if (isIntermediaryScreenActive) return;

    const video = segment.kind === "main" ? mainVideoRef.current : intermediaryVideoRef.current;
    if (!video) return;

    if (!hasUnlimitedFinalCumPauses) {
      roundControl.onUsePause();
    }
    clearManualPauseTimer();
    allowPauseRef.current = true;
    video.pause();
    void pauseHandyIfNeeded();
    const pauseDurationMs = Math.max(
      1000,
      roundControl.pauseDurationMs ?? MANUAL_PAUSE_DURATION_MS
    );
    setStatus(t`Manual pause active (${Math.round(pauseDurationMs / 1000)}s).`);

    setManualPauseActive(true);
    setManualPauseEndsAtMs(Date.now() + pauseDurationMs);
    manualPauseTimerRef.current = window.setTimeout(() => {
      manualPauseTimerRef.current = null;
      setManualPauseActive(false);
      setStatus(t`Manual pause ended.`);
      tryPlayVideo();
    }, pauseDurationMs);
  }, [
    canUsePauseControl,
    clearManualPauseTimer,
    hasAvailablePause,
    hasUnlimitedFinalCumPauses,
    isIntermediaryScreenActive,
    pauseHandyIfNeeded,
    roundControl,
    segment.kind,
    tryPlayVideo,
  ]);

  const handleUseSkipControl = useCallback(() => {
    if (!canUseSkipControl || !roundControl) return;
    if (roundControl.skipCharges <= 0) return;
    roundControl.onUseSkip();
    finishWithSummary();
  }, [canUseSkipControl, finishWithSummary, roundControl]);

  useControllerSurface({
    id: "round-video-overlay",
    scopeRef: pendingCumRoundSummary ? cumOutcomeRef : overlayRef,
    priority: pendingCumRoundSummary ? 120 : 90,
    enabled: Boolean(activeRound),
    initialFocusId: pendingCumRoundSummary
      ? cumOutcomeDismissible
        ? "round-cum-outcome-close"
        : "round-cum-outcome-title"
      : "round-overlay-handy-menu",
    // The press that opened the outcome dialog must not also pick an answer.
    onBeforeDomAction: (action) => {
      if (!pendingCumRoundSummary && (action === "SECONDARY" || action === "BACK")) {
        if (moreOpen) {
          closeMore();
          return true;
        }
        if (beatSyncBack.current) {
          beatSyncBack.current();
          return true;
        }
      }
      return (
        Boolean(pendingCumRoundSummary) &&
        action === "PRIMARY" &&
        performance.now() - cumOutcomeOpenedAtRef.current < CUM_OUTCOME_INPUT_GRACE_MS
      );
    },
    onBack: pendingCumRoundSummary
      ? () => {
          dismissCumOutcomeDialog();
          return true;
        }
      : onClose
        ? () => {
            void stopHandyIfNeeded();
            onClose();
            return true;
          }
        : onOpenOptions
          ? () => {
              onOpenOptions();
              return true;
            }
          : undefined,
    onUnhandledAction: (action) => {
      // Rule: a controller face button that maps to a toolbar action (X report, Y pause,
      // Start options) only wakes the hidden toolbar on that press; the next press acts.
      // Open dialogs handle their own input. Explicit keyboard keys printed on the buttons
      // (C report, R resync) act immediately — they are never pressed just to wake the UI.
      // A modal on top (Haptics Controls, Options, confirmations) owns the controller.
      if (anyModalDialogOpen() && !pendingCumRoundSummary) return true;
      const toolbarWasHidden = !isUiVisible;
      showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
      if (
        toolbarWasHidden &&
        !pendingCumRoundSummary &&
        (action === "ACTION_X" || action === "ACTION_Y" || action === "START")
      ) {
        return true;
      }

      if (pendingCumRoundSummary) {
        const withinGrace =
          performance.now() - cumOutcomeOpenedAtRef.current < CUM_OUTCOME_INPUT_GRACE_MS;
        if ((action === "ACTION_X" || action === "ACTION_Y") && withinGrace) return true;
        if (action === "ACTION_X") {
          resolveCumRoundOutcome("came_as_told");
          return true;
        }
        if (action === "ACTION_Y") {
          resolveCumRoundOutcome("did_not_cum");
          return true;
        }
        if (action === "SECONDARY" || action === "BACK") {
          dismissCumOutcomeDialog();
          return true;
        }
        return false;
      }

      if (!pendingCumRoundSummary) {
        if (action === "ACTION_X" && onRequestCum) {
          handleCumRequest();
          return true;
        }
        if (
          action === "ACTION_Y" &&
          canUsePauseControl &&
          roundControl &&
          hasAvailablePause &&
          !isIntermediaryScreenActive
        ) {
          handleUsePauseControl();
          return true;
        }
        if (action === "START" && onOpenOptions) {
          onOpenOptions();
          return true;
        }
      }

      return false;
    },
  });

  // Keyboard wake-up during playback, wherever focus is (board, body, overlay): any key
  // reveals the hidden toolbar, and the first Tab goes straight to its first control.
  // Open dialogs (outcome dialog here, Options / confirmations above) keep priority.
  useEffect(() => {
    if (!activeRound || shortcutsSuspended || pendingCumRoundSummary) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !shouldWakeToolbarOnKey({
          toolbarVisible: isUiVisibleRef.current,
          toolbarMounted: toolbarRef.current !== null && toolbarRef.current.isConnected,
          modalOpen: anyModalDialogOpen(),
        })
      ) {
        return;
      }
      showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
      if (event.key !== "Tab") return;
      event.preventDefault();
      // Focus once the toolbar is no longer inert (after the reveal renders).
      window.setTimeout(() => {
        const first = toolbarRef.current?.querySelector<HTMLElement>(
          "button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])"
        );
        first?.focus({ preventScroll: true });
      }, 0);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activeRound, pendingCumRoundSummary, shortcutsSuspended, showUiTemporarily]);

  // Stable listener: an inline one re-subscribed to the controller on every render.
  const wakeToolbarOnControllerAction = useCallback(() => {
    // A modal on top owns the controller: do not wake the playback toolbar behind it.
    if (anyModalDialogOpen()) return;
    showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
  }, [showUiTemporarily]);
  useControllerSubscription(wakeToolbarOnControllerAction);

  useEffect(() => {
    const mainVideo = mainVideoRef.current;
    const intermediaryVideo = intermediaryVideoRef.current;
    return () => {
      for (const timer of Object.values(videoDiagnosticTimersRef.current)) {
        if (timer !== null && timer !== undefined) {
          window.clearTimeout(timer);
        }
      }
      videoDiagnosticTimersRef.current = {};
      teardownVideoElement(mainVideo);
      teardownVideoElement(intermediaryVideo);
    };
  }, []);

  useEffect(() => {
    if (activeRound || boardSequence || idleBoardSequence) return;
    teardownVideoElement(mainVideoRef.current);
    teardownVideoElement(intermediaryVideoRef.current);
  }, [activeRound, boardSequence, idleBoardSequence]);

  useEffect(() => {
    for (const video of [mainVideoRef.current, intermediaryVideoRef.current]) {
      if (!video) continue;
      video.muted = awaitingPlaybackUnmute;
      video.defaultMuted = awaitingPlaybackUnmute;
      video.volume = BOARD_VIDEO_VOLUME;
    }
  }, [activeVideoUri, awaitingPlaybackUnmute, segment.kind]);

  useEffect(() => {
    if (!awaitingPlaybackUnmute) return;

    const handleUserInteraction = () => {
      restorePlaybackAudio();
    };

    window.addEventListener("pointerdown", handleUserInteraction, { once: true, capture: true });
    window.addEventListener("keydown", handleUserInteraction, { once: true, capture: true });

    return () => {
      window.removeEventListener("pointerdown", handleUserInteraction, true);
      window.removeEventListener("keydown", handleUserInteraction, true);
    };
  }, [awaitingPlaybackUnmute, restorePlaybackAudio]);

  const missingMediaCloseLabel =
    missingMediaAutoCloseRemainingSec !== null
      ? t`Close (${missingMediaAutoCloseRemainingSec}s)`
      : t`Close`;

  if (!activeRound && !boardSequence) return null;

  if (!activeRound && boardSequence) {
    const isBoardSequenceActive =
      loadingCountdown !== null ||
      activeAntiPerkSequence?.id === boardSequence ||
      activeGeneratedSequenceRef.current === boardSequence;
    if (!isBoardSequenceActive) return null;

    const hasLoadingMedia = loadingMedia.length > 0;
    const activeLoadingMediaIndex = hasLoadingMedia ? loadingMediaIndex % loadingMedia.length : -1;
    const activeLoadingMedia = hasLoadingMedia ? loadingMedia[activeLoadingMediaIndex] : null;
    const standaloneAntiPerkSequence = activeAntiPerkSequence ?? activeAntiPerkSequenceRef.current;
    const shouldShowManualBeatbar =
      showAntiPerkBeatbar &&
      !handyConnected &&
      Boolean(standaloneAntiPerkSequence?.definition.supportsBeatbar) &&
      loadingCountdown !== null;
    const shouldShowHandyPositionBall =
      handyConnected &&
      Boolean(standaloneAntiPerkSequence?.definition.supportsBeatbar) &&
      loadingCountdown !== null;
    const shouldRenderStandaloneBeatbar = shouldShowManualBeatbar || shouldShowHandyPositionBall;
    return (
      <div
        className="fixed inset-0 z-50 pointer-events-none bg-transparent"
        style={{
          ...loadingPaletteStyle,
          backgroundColor: activeLoadingMedia ? "var(--loading-body-38)" : "transparent",
        }}
      >
        <div className="absolute inset-0">
          {activeLoadingMedia &&
            (isVideoMedia(activeLoadingMedia.url) ? (
              <video
                key={activeLoadingMedia.id}
                className="h-full w-full object-cover opacity-80"
                src={activeLoadingMedia.url}
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                onError={() => setLoadingMediaIndex((prev) => prev + 1)}
              />
            ) : (
              <img
                key={activeLoadingMedia.id}
                className="h-full w-full object-cover opacity-80"
                src={activeLoadingMedia.url}
                alt="loading media"
                onError={() => setLoadingMediaIndex((prev) => prev + 1)}
              />
            ))}
        </div>
        {activeLoadingMedia && (
          <div
            className="absolute inset-0 bg-[linear-gradient(180deg,rgba(6,4,16,0.9),rgba(6,4,16,0.98))]"
            style={{
              background: "linear-gradient(180deg, var(--loading-body-38), var(--loading-body-62))",
            }}
          />
        )}
        {shouldRenderStandaloneBeatbar && standaloneAntiPerkSequence && (
          <LiveAntiPerkBeatbar
            actions={standaloneAntiPerkSequence.actions}
            beatbarBeats={standaloneAntiPerkSequence.beatbarBeats}
            startedAtMs={standaloneAntiPerkSequence.startedAtMs}
            durationMs={standaloneAntiPerkSequence.durationMs}
            showBeatbar={shouldShowManualBeatbar}
            showBall={shouldShowHandyPositionBall}
            style={standaloneAntiPerkSequence.definition.beatbarStyle}
          />
        )}
        <div className="absolute bottom-5 left-5 z-10 flex w-[min(20rem,calc(100%-2.5rem))] flex-col items-start gap-4 text-left sm:bottom-6 sm:left-6">
          <div
            className="relative rounded-xl border border-fuchsia-300/30 bg-gradient-to-br from-[#0c0814]/80 via-[#140818]/75 to-[#0a0612]/80 px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.26em] text-fuchsia-100/85 backdrop-blur-md"
            data-testid="anti-perk-sequence-card"
            style={{
              animation: "labelPulse 2.4s ease-in-out infinite",
              background:
                "linear-gradient(135deg, var(--loading-body-82), var(--loading-glow-20), var(--loading-body-90))",
              borderColor: "var(--loading-rail-b-30)",
              color: "var(--loading-marker-90)",
            }}
          >
            <div
              className="absolute inset-0 rounded-xl bg-gradient-to-r from-pink-500/10 via-fuchsia-500/15 to-violet-500/10"
              style={{
                background:
                  "linear-gradient(90deg, var(--loading-gate-18), var(--loading-rail-b-15), var(--loading-glow-20))",
              }}
            />
            <span className="relative">{loadingLabel || t`Anti-perk sequence`}</span>
          </div>
          <div
            className="bg-gradient-to-r from-pink-200 via-fuchsia-200 to-violet-200 bg-clip-text pl-1 text-6xl font-black leading-none text-transparent drop-shadow-[0_0_30px_rgba(236,72,153,0.5)] sm:text-7xl"
            style={{
              animation: "counterGlow 2s ease-in-out infinite",
              backgroundImage:
                "linear-gradient(90deg, var(--loading-rail-a), var(--loading-center), var(--loading-rail-b))",
              filter: "drop-shadow(0 0 30px var(--loading-rail-b-55))",
            }}
          >
            {loadingCountdown ?? 0}
          </div>
          <div
            className="max-w-[18rem] rounded-xl border border-fuchsia-200/15 bg-gradient-to-br from-black/30 via-black/25 to-black/30 px-3.5 py-2.5 text-sm text-zinc-100/80 backdrop-blur-sm"
            style={{
              borderColor: "var(--loading-rail-b-15)",
              color: "var(--loading-marker-90)",
            }}
          >
            {status}
          </div>
        </div>
      </div>
    );
  }

  if (!resolvedMainResource) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]">
        <div className="max-w-lg rounded-xl border border-red-400/50 bg-[rgba(18,9,21,0.88)] p-6 text-white shadow-[0_20px_80px_rgba(0,0,0,0.45)]">
          <p className="text-sm">
            {t`No video resource found for this round. The board is still running underneath.`}
          </p>
          <button
            className="mt-4 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold"
            onClick={() => {
              handleMissingMediaClose({ playSound: true });
            }}
            onMouseEnter={() => playHoverSound()}
            type="button"
          >
            {missingMediaCloseLabel}
          </button>
        </div>
      </div>
    );
  }

  const hapticsProviderLabel =
    hapticsProvider === "intiface"
      ? "Intiface"
      : hapticsProvider === "multifunplayer"
        ? "MultiFunPlayer"
        : hapticsProvider === "tcode"
          ? "TCode"
          : "TheHandy";
  const handyStatusLabel = !handyConnected
    ? t`Disconnected`
    : handyManuallyStopped
      ? t`Stopped`
      : reportSuspended
        ? t`Paused`
        : handySyncState === "missing-key"
          ? t`Missing Settings`
          : handySyncState === "synced"
            ? t`Synced`
            : handySyncState === "error"
              ? t`Sync Error`
              : t`Syncing`;

  const handyStatusTone = !handyConnected
    ? "border-zinc-300/25 bg-zinc-700/30 text-zinc-100"
    : handyManuallyStopped
      ? "border-rose-300/45 bg-rose-500/20 text-rose-100"
      : reportSuspended
        ? "border-zinc-300/35 bg-zinc-600/30 text-zinc-100"
        : handySyncState === "synced"
          ? "border-emerald-300/45 bg-emerald-500/20 text-emerald-100"
          : handySyncState === "error" || handySyncState === "missing-key"
            ? "border-amber-300/45 bg-amber-500/20 text-amber-100"
            : "border-cyan-300/45 bg-cyan-500/20 text-cyan-100";

  const canResyncHandy = shouldUseHandySync && !isIntermediaryScreenActive;
  const hasLoadingMedia = loadingMedia.length > 0;
  const activeLoadingMediaIndex = hasLoadingMedia ? loadingMediaIndex % loadingMedia.length : -1;
  const activeLoadingMedia = hasLoadingMedia ? loadingMedia[activeLoadingMediaIndex] : null;
  const renderAntiPerkSequence = activeAntiPerkSequence ?? activeAntiPerkSequenceRef.current;
  const unsafeMediaUnlocked = !sfwMode || allowUnsafeMediaOnce;
  const shouldShowManualBeatbar =
    showAntiPerkBeatbar &&
    !handyConnected &&
    Boolean(renderAntiPerkSequence?.definition.supportsBeatbar) &&
    loadingCountdown !== null;
  const shouldShowHandyPositionBall =
    handyConnected &&
    Boolean(renderAntiPerkSequence?.definition.supportsBeatbar) &&
    loadingCountdown !== null;
  const shouldRenderAntiPerkBeatbar = shouldShowManualBeatbar || shouldShowHandyPositionBall;
  const shouldShowPlaybackTimer = isUiVisible && loadingCountdown === null;
  const roundControllerHintsBottomClassName = handySyncError ? "bottom-24" : "bottom-14";
  const showHandySyncCard = handyConnected;
  const handleLoadingMediaError = () => {
    if (!activeLoadingMedia || activeLoadingMediaIndex < 0) return;
    const previewUrl = activeLoadingMedia.previewUrl ?? null;
    if (previewUrl && previewUrl !== activeLoadingMedia.url) {
      setLoadingMedia((prev) =>
        prev.map((item, index) =>
          index === activeLoadingMediaIndex ? { ...item, url: previewUrl } : item
        )
      );
      return;
    }
    setLoadingMediaIndex((prev) => prev + 1);
  };

  return (
    <div
      ref={overlayRef}
      data-board-cover={isOnlyNoRest ? undefined : "opaque"}
      className={`fixed inset-0 z-50 ${isOnlyNoRest ? "bg-black/0 pointer-events-none" : "bg-black"} ${isUiVisible ? "" : "cursor-none"}`}
      onMouseMove={handleOverlayMouseMove}
      // While the toolbar is faded out, the first click / tap / activation on it only brings
      // it back — it never triggers the control that used to be under the pointer.
      onClickCapture={(event) => {
        if (isUiVisible) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest("[data-fades-with-ui]")) return;
        event.preventDefault();
        event.stopPropagation();
        showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
      }}
      onPointerDownCapture={() => {
        if (!isUiVisible) showUiTemporarily(UI_SHOW_AFTER_MOUSEMOVE_MS);
      }}
    >
      <style>
        {`
          @keyframes loadingMediaFadeIn {
            0% { opacity: 0; transform: scale(1.035); filter: saturate(1.05); }
            100% { opacity: 1; transform: scale(1.0); filter: saturate(1.18) brightness(1.04); }
          }
          @keyframes handySyncRing {
            0% { transform: scale(0.94); opacity: 0.32; }
            55% { transform: scale(1.05); opacity: 0.88; }
            100% { transform: scale(1.16); opacity: 0.08; }
          }
          @keyframes handySyncSweep {
            0% { transform: translateX(-55%) rotate(0deg); opacity: 0; }
            12% { opacity: 0.5; }
            50% { opacity: 0.92; }
            88% { opacity: 0.5; }
            100% { transform: translateX(55%) rotate(0deg); opacity: 0; }
          }
          @keyframes handySyncGlow {
            0% { filter: saturate(1) brightness(0.94); }
            50% { filter: saturate(1.25) brightness(1.12); }
            100% { filter: saturate(1) brightness(0.94); }
          }
          @keyframes handyPreviewRail {
            0%, 100% { box-shadow: inset 0 0 28px rgba(56,189,248,0.16), 0 0 20px rgba(14,165,233,0.14); }
            50% { box-shadow: inset 0 0 42px rgba(99,102,241,0.2), 0 0 28px rgba(34,211,238,0.18); }
          }
          @keyframes handyPreviewOrb {
            0%, 100% { transform: translate(-50%, -50%) scale(1); }
            50% { transform: translate(-50%, -50%) scale(1.08); }
          }
          @keyframes handyPreviewGhost {
            0%, 100% { opacity: 0.32; }
            50% { opacity: 0.62; }
          }
          @keyframes intermediaryMeshPulse {
            0% { background: radial-gradient(ellipse at 30% 40%, rgba(168,85,247,0.12), transparent 60%); }
            33% { background: radial-gradient(ellipse at 70% 30%, rgba(236,72,153,0.14), transparent 60%); }
            66% { background: radial-gradient(ellipse at 45% 70%, rgba(56,189,248,0.12), transparent 60%); }
            100% { background: radial-gradient(ellipse at 30% 40%, rgba(168,85,247,0.12), transparent 60%); }
          }
          @keyframes intermediaryOrb1 {
            0%, 100% { transform: translate(0, 0) scale(1); }
            33% { transform: translate(15%, 10%) scale(1.15); }
            66% { transform: translate(-8%, -5%) scale(0.9); }
          }
          @keyframes intermediaryOrb2 {
            0%, 100% { transform: translate(0, 0) scale(1); }
            40% { transform: translate(-12%, -8%) scale(1.1); }
            75% { transform: translate(8%, 12%) scale(0.95); }
          }
          @keyframes intermediaryOrb3 {
            0%, 100% { transform: translate(0, 0) scale(1); }
            50% { transform: translate(10%, -15%) scale(1.2); }
          }
          @keyframes counterGlow {
            0%, 100% {
              text-shadow: 0 0 20px rgba(236,72,153,0.6), 0 0 40px rgba(168,85,247,0.4), 0 0 60px rgba(56,189,248,0.2);
              filter: brightness(1);
            }
            50% {
              text-shadow: 0 0 30px rgba(236,72,153,0.85), 0 0 60px rgba(168,85,247,0.6), 0 0 90px rgba(56,189,248,0.35);
              filter: brightness(1.1);
            }
          }
          @keyframes labelPulse {
            0%, 100% { box-shadow: 0 0 12px rgba(236,72,153,0.25), inset 0 0 20px rgba(168,85,247,0.08); }
            50% { box-shadow: 0 0 22px rgba(236,72,153,0.45), inset 0 0 30px rgba(168,85,247,0.12); }
          }
          @keyframes promptSlide {
            0% { opacity: 0; transform: translateY(4px); }
            100% { opacity: 1; transform: translateY(0); }
          }
        `}
      </style>
      <div
        className={`relative h-full w-full overflow-hidden ${isOnlyNoRest ? "bg-transparent" : "bg-black"}`}
      >
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-24 bg-gradient-to-b from-black/70 via-black/25 to-transparent transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
          data-testid="round-overlay-top-shade"
        />
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 h-36 bg-gradient-to-t from-black/75 via-black/30 to-transparent transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
          data-testid="round-overlay-bottom-shade"
        />

        {allowTestSkip && activeRound && !pendingCumRoundSummary && (
          <button
            type="button"
            data-controller-focus-id="round-overlay-skip"
            className="pointer-events-auto absolute bottom-6 left-1/2 z-[70] -translate-x-1/2 cursor-pointer rounded-md border border-cyan-300/50 bg-black/80 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-950"
            onClick={() => finishWithSummary("test-skip")}
          >
            <Trans>Skip round</Trans> · K
          </button>
        )}

        <div
          ref={toolbarRef}
          data-fades-with-ui="true"
          // Hidden toolbar: no pointer input, out of the tab order and hidden from AT.
          inert={!isUiVisible}
          aria-hidden={!isUiVisible || undefined}
          className={`absolute inset-x-0 top-0 z-30 px-4 py-3 text-xs tracking-wide text-fuchsia-100 transition-opacity duration-250 ${isUiVisible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <span
                className="line-clamp-2 min-w-0 text-base font-bold text-white [overflow-wrap:anywhere] [text-shadow:0_1px_4px_#000]"
                title={resolvedRound?.name ?? activeRound?.roundName}
              >
                {resolvedRound?.name ?? activeRound?.roundName ?? t`Round`}
              </span>
              {onPlaybackTelemetry && displayedRoundId && (
                <RoundLossCount
                  key={JSON.stringify([activeRound?.fieldId, displayedRoundId])}
                  roundId={displayedRoundId}
                />
              )}
              <span className="truncate text-white/75" title={status}>
                {status}
              </span>
            </div>
            <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
              {canUsePauseControl && (
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    hasAvailablePause && !manualPauseActive
                      ? "border-violet-300/60 bg-violet-500/20 text-violet-100 hover:bg-violet-500/35"
                      : "cursor-default border-zinc-500/40 bg-zinc-700/20 text-zinc-300"
                  }`}
                  disabled={!hasAvailablePause || isIntermediaryScreenActive || manualPauseActive}
                  onClick={() => {
                    playSelectSound();
                    handleUsePauseControl();
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-pause"
                >
                  {manualPauseActive ? (
                    <ManualPauseCountdownLabel endsAtMs={manualPauseEndsAtMs} />
                  ) : hasUnlimitedFinalCumPauses ? (
                    t`Pause ∞`
                  ) : roundControl?.limits ? (
                    t`Pause ${roundControl.pauseCharges}/${roundControl.limits.pauses}`
                  ) : (
                    t`Pause ${roundControl?.pauseCharges ?? 0}`
                  )}
                </button>
              )}
              {!allowTestSkip && canUseSkipControl && (
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    (roundControl?.skipCharges ?? 0) > 0
                      ? "border-amber-300/60 bg-amber-500/20 text-amber-100 hover:bg-amber-500/35"
                      : "border-zinc-500/40 bg-zinc-700/20 text-zinc-300"
                  }`}
                  disabled={(roundControl?.skipCharges ?? 0) <= 0}
                  onClick={() => {
                    playSelectSound();
                    handleUseSkipControl();
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-skip"
                >
                  {roundControl?.limits
                    ? t`Skip ${roundControl.skipCharges}/${roundControl.limits.skips}`
                    : t`Skip ${roundControl?.skipCharges ?? 0}`}
                </button>
              )}
              {onRequestCum && (
                <button
                  className="pointer-events-auto rounded-md border border-rose-300/70 bg-rose-500/25 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-rose-50 transition-colors hover:bg-rose-500/40"
                  onClick={() => {
                    playSelectSound();
                    handleCumRequest();
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-cum"
                >
                  {sfwMode ? t`Report finish (C)` : t`Cum (C)`}
                </button>
              )}
              <button
                className="pointer-events-auto rounded-md border border-cyan-300/45 bg-cyan-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-cyan-100 transition-colors hover:bg-cyan-500/30"
                onClick={() => {
                  playSelectSound();
                  openGlobalHandyOverlay();
                }}
                onMouseEnter={() => playHoverSound()}
                type="button"
                data-controller-focus-id="round-overlay-handy-menu"
              >
                {t`Haptics Menu`}
              </button>
              {showCloseButton && onClose && (
                <button
                  className="pointer-events-auto rounded-md border border-rose-300/70 bg-rose-500/25 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-rose-50 transition-colors hover:bg-rose-500/40"
                  onClick={() => {
                    playSelectSound();
                    void stopHandyIfNeeded();
                    onClose();
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-close"
                  data-controller-back="true"
                >
                  {t`Close`}
                </button>
              )}
              {handyConnected && (
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    handyConnected
                      ? "border-rose-300/60 bg-rose-500/20 text-rose-100 hover:bg-rose-500/35"
                      : "border-zinc-500/40 bg-zinc-700/20 text-zinc-300"
                  }`}
                  disabled={!handyConnected}
                  onClick={() => {
                    playSelectSound();
                    if (!handyManuallyStopped) {
                      abortHandySyncLocally();
                    }
                    void toggleManualStop().then((result) => {
                      if (result === "resumed") {
                        setStatus(t`Haptics resumed.`);
                        return;
                      }
                      if (result === "stopped") {
                        setStatus(t`Haptics stopped manually.`);
                        return;
                      }
                      setStatus(t`No connected haptics device to toggle.`);
                    });
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-handy-toggle"
                >
                  {handyManuallyStopped ? t`Resume Haptics` : t`Force Stop`}
                </button>
              )}
              <button
                type="button"
                ref={moreButtonRef}
                aria-expanded={moreOpen}
                aria-controls={moreId}
                data-controller-focus-id="round-overlay-more"
                className="inline-flex items-center gap-1.5 rounded-md border border-white/30 bg-black/40 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white transition-colors hover:bg-white/20 aria-expanded:border-fuchsia-300/60 aria-expanded:bg-fuchsia-500/25"
                onMouseEnter={() => playHoverSound()}
                onClick={() => {
                  playSelectSound();
                  beatSyncBack.current?.();
                  setMoreOpen((open) => !open);
                }}
              >
                {t`More`}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`size-3 transition-transform duration-200 motion-reduce:transition-none ${moreOpen ? "rotate-180" : ""}`}
                >
                  <path d="m3 6 5 5 5-5" />
                </svg>
              </button>
            </div>
          </div>
          <div
            id={moreId}
            inert={!moreOpen}
            aria-hidden={!moreOpen}
            data-controller-skip={moreOpen ? undefined : "true"}
            className={`grid transition-[grid-template-rows,opacity,translate,visibility] duration-200 ease-out motion-reduce:transition-none ${moreOpen ? "visible grid-rows-[1fr] translate-y-0 opacity-100" : "invisible grid-rows-[0fr] -translate-y-2 opacity-0"}`}
          >
            <div className="min-h-0 overflow-clip has-[details[open]]:overflow-visible">
              <div className="ml-auto mt-2 flex w-fit max-w-full flex-wrap items-center justify-end gap-2 rounded-xl border border-white/15 bg-zinc-950/90 p-2 shadow-lg backdrop-blur-md">
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    canResyncHandy && !manualPauseActive
                      ? "border-cyan-300/60 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/35"
                      : "border-zinc-500/40 bg-zinc-700/20 text-zinc-300"
                  }`}
                  disabled={!canResyncHandy || manualPauseActive}
                  title={
                    manualPauseActive ? t`Resync is available when the pause ends.` : undefined
                  }
                  onClick={() => {
                    playSelectSound();
                    void resyncHandyTiming();
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-resync"
                >
                  {t`Resync (R)`}
                </button>
                <span className="contents" ref={setBeatSyncSlot} />
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    showDisconnectedHapticsStatus
                      ? "border-cyan-300/45 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/30"
                      : "border-zinc-500/40 bg-zinc-700/20 text-zinc-300 hover:bg-zinc-700/35"
                  }`}
                  onClick={() => {
                    playSelectSound();
                    setShowDisconnectedHapticsStatus((current) => {
                      const next = !current;
                      void trpc.store.set
                        .mutate({ key: HAPTICS_DISCONNECTED_STATUS_VISIBLE_KEY, value: next })
                        .catch((error) => {
                          console.warn("Failed to save haptics status visibility", error);
                        });
                      return next;
                    });
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-haptics-status"
                >
                  {showDisconnectedHapticsStatus ? t`Haptics Status On` : t`Haptics Status Off`}
                </button>
                {onOpenOptions && (
                  <button
                    className="pointer-events-auto rounded-md border border-indigo-300/60 bg-indigo-500/25 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-indigo-100 transition-colors hover:bg-indigo-500/40"
                    onClick={() => {
                      playSelectSound();
                      onOpenOptions();
                    }}
                    onMouseEnter={() => playHoverSound()}
                    type="button"
                    data-controller-focus-id="round-overlay-options"
                  >
                    {t`Options`}
                  </button>
                )}
                <button
                  className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                    showProgressBarAlways
                      ? "border-emerald-300/60 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/35"
                      : "border-zinc-500/40 bg-zinc-700/20 text-zinc-300 hover:bg-zinc-700/35"
                  }`}
                  onClick={() => {
                    playSelectSound();
                    setShowProgressBarAlways((current) => !current);
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-progress-bar"
                >
                  {t`Bar ${showProgressBarAlways ? "Pinned" : "Auto"}`}
                </button>
                {canUseDebugRoundControls && (
                  <>
                    <button
                      className="pointer-events-auto rounded-md border border-sky-300/60 bg-sky-500/20 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-sky-100 transition-colors hover:bg-sky-500/35"
                      onClick={() => {
                        playSelectSound();
                        triggerTestIntermediary();
                      }}
                      onMouseEnter={() => playHoverSound()}
                      type="button"
                    >
                      {t`Test Intermediary (I)`}
                    </button>
                    <button
                      className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                        segment.kind === "intermediary"
                          ? "border-emerald-300/60 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/35"
                          : "border-zinc-500/50 bg-zinc-700/20 text-zinc-300"
                      }`}
                      disabled={segment.kind !== "intermediary"}
                      onClick={() => {
                        playSelectSound();
                        endIntermediaryAndResume(t`Development: intermediary ended early.`);
                      }}
                      onMouseEnter={() => playHoverSound()}
                      type="button"
                    >
                      {t`End Intermediary (J)`}
                    </button>
                    {playlistRoundIds.length > 1 && (
                      <button
                        className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                          hasNextPlaylistVideo && segment.kind === "main"
                            ? "border-cyan-300/60 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/35"
                            : "border-zinc-500/50 bg-zinc-700/20 text-zinc-300"
                        }`}
                        disabled={!hasNextPlaylistVideo || segment.kind !== "main"}
                        onClick={() => {
                          playSelectSound();
                          skipToNextPlaylistVideo();
                        }}
                        onMouseEnter={() => playHoverSound()}
                        type="button"
                      >
                        {t`Next Video`}
                      </button>
                    )}
                    <button
                      className="pointer-events-auto rounded-md border border-amber-300/60 bg-amber-500/20 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-100 transition-colors hover:bg-amber-500/35"
                      onClick={() => {
                        playSelectSound();
                        finishWithSummary();
                      }}
                      onMouseEnter={() => playHoverSound()}
                      type="button"
                    >
                      {t`Dev Skip (K)`}
                    </button>
                  </>
                )}
                {activeSegmentResource?.funscriptUri && (
                  <ScriptEnhancementControl
                    key={activeSegmentResource.funscriptUri}
                    scriptUri={activeSegmentResource.funscriptUri}
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        <div
          className={`relative h-full w-full ${isOnlyNoRest ? "bg-transparent" : "bg-[#060410]"}`}
        >
          {resolvedMainResource && unsafeMediaUnlocked && (
            <video
              ref={mainVideoRef}
              className={`absolute inset-0 h-full w-full object-contain ${segment.kind === "main" && !isIntermediaryScreenActive ? "opacity-100" : "pointer-events-none"}`}
              style={{
                visibility:
                  segment.kind === "main" && !isIntermediaryScreenActive ? "visible" : "hidden",
              }}
              controls={false}
              disablePictureInPicture
              playsInline
              preload="auto"
              tabIndex={-1}
              crossOrigin={isResolvedMainVideoRemote ? "anonymous" : undefined}
              src={
                resolvedMainVideoSrc && /^https?:\/\//i.test(resolvedMainVideoSrc)
                  ? "app://external/web-url?target=" + encodeURIComponent(resolvedMainVideoSrc)
                  : withRoundReadAhead(resolvedMainVideoSrc, resolvedMainResource?.durationMs)
              }
              onContextMenu={(event) => event.preventDefault()}
              onError={() => {
                recordVideoDiagnosticEvent("error", {
                  role: "main",
                  src: mainVideoRef.current?.currentSrc ?? resolvedMainVideoSrc,
                });
                if (!isMainVideoShown) {
                  mainErrorWhileHiddenRef.current = true;
                  return;
                }
                handleMainVideoError();
              }}
              onEmptied={() => {
                recordVideoDiagnosticEvent("emptied", {
                  role: "main",
                  src: mainVideoRef.current?.currentSrc ?? resolvedMainVideoSrc,
                });
                foregroundMainVideo.handlePause();
              }}
              onLoadStart={() => {
                recordVideoDiagnosticEvent("loadstart", {
                  role: "main",
                  src: resolvedMainVideoSrc,
                });
                if (segment.kind !== "main") return;
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onWaiting={() => {
                recordDelayedVideoDiagnosticEvent("waiting", {
                  role: "main",
                  src: mainVideoRef.current?.currentSrc ?? resolvedMainVideoSrc,
                });
                if (segment.kind !== "main") return;
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onStalled={() => {
                recordDelayedVideoDiagnosticEvent("stalled", {
                  role: "main",
                  src: mainVideoRef.current?.currentSrc ?? resolvedMainVideoSrc,
                });
                if (segment.kind !== "main") return;
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onCanPlay={() => {
                if (segment.kind !== "main") return;
                clearDelayedVideoDiagnosticEvent("main");
                recordVideoDiagnosticEvent("canplay", { role: "main", src: resolvedMainVideoSrc });
                setFailedVideoUri(null);
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(false);
                const video = mainVideoRef.current;
                if (video) {
                  const mainWindow = resolveMainWindowForDuration(video.duration);
                  const pendingSeek = pendingVideoSeekSecRef.current;
                  // A start or resume point inside known damage would fail at once, so the
                  // first seek already lands past it.
                  const requestedSec =
                    pendingSeek != null
                      ? clampToPlaybackWindow(pendingSeek, mainWindow)
                      : mainWindow.startSec;
                  const targetSec = jumpPastKnownDamage(video, requestedSec, mainWindow);
                  if (
                    needsMainWindowSeekRef.current ||
                    pendingSeek != null ||
                    video.currentTime < mainWindow.startSec - MAIN_WINDOW_SEEK_EPSILON_SEC
                  ) {
                    if (Math.abs(video.currentTime - targetSec) > MAIN_WINDOW_SEEK_EPSILON_SEC) {
                      if (targetSec !== requestedSec) {
                        showDamageSkipNotice(requestedSec);
                        if (damageResumeSyncPendingRef.current) {
                          retargetResume(damageSkipStateRef.current, targetSec);
                        }
                      }
                      video.currentTime = targetSec;
                    }
                    needsMainWindowSeekRef.current = false;
                    pendingVideoSeekSecRef.current = null;
                  }
                }
                void bootstrapHandySyncIfReady();
                tryPlayVideo();
              }}
              onLoadedMetadata={(event) => {
                if (segment.kind !== "main") return;
                void ensurePlayableVideo(resolvedMainResource.videoUri, event.currentTarget);
                const video = mainVideoRef.current;
                if (video) {
                  const mainWindow = resolveMainWindowForDuration(video.duration);
                  const pendingSeek = pendingVideoSeekSecRef.current;
                  // A start or resume point inside known damage would fail at once, so the
                  // first seek already lands past it.
                  const requestedSec =
                    pendingSeek != null
                      ? clampToPlaybackWindow(pendingSeek, mainWindow)
                      : mainWindow.startSec;
                  const targetSec = jumpPastKnownDamage(video, requestedSec, mainWindow);
                  if (
                    needsMainWindowSeekRef.current ||
                    pendingSeek != null ||
                    video.currentTime < mainWindow.startSec - MAIN_WINDOW_SEEK_EPSILON_SEC
                  ) {
                    if (Math.abs(video.currentTime - targetSec) > MAIN_WINDOW_SEEK_EPSILON_SEC) {
                      if (targetSec !== requestedSec) {
                        showDamageSkipNotice(requestedSec);
                        if (damageResumeSyncPendingRef.current) {
                          retargetResume(damageSkipStateRef.current, targetSec);
                        }
                      }
                      video.currentTime = targetSec;
                    }
                    needsMainWindowSeekRef.current = false;
                    pendingVideoSeekSecRef.current = null;
                  }
                }
                void bootstrapHandySyncIfReady();
                tryPlayVideo();
              }}
              onSeeked={() => {
                if (segment.kind !== "main") return;
                if (damageResumeSyncPendingRef.current && mainVideoRef.current) {
                  damageResumeSyncPendingRef.current = false;
                  // Reloads that failed before landing skipped on past the recorded damage;
                  // the stretch up to here was skipped too.
                  const openRange = openDamageRangeRef.current;
                  openDamageRangeRef.current = null;
                  const landedSec = mainVideoRef.current.currentTime;
                  if (
                    openRange &&
                    landedSec > openRange.endSec + 0.5 &&
                    isPlayingOriginalFile(mainVideoRef.current)
                  ) {
                    rememberMainDamage(resolvedMainResource.videoUri, {
                      startSec: openRange.endSec,
                      endSec: landedSec,
                    });
                  }
                  forceHandySyncMsRef.current = Math.max(
                    0,
                    mainVideoRef.current.currentTime * 1000
                  );
                  handyForceTimeSyncRef.current = true;
                }
                const telemetry = playbackTelemetryRef.current.main;
                if (telemetry) telemetry.lastTimeSec = mainVideoRef.current?.currentTime ?? null;
                tryPlayVideo();
              }}
              onPlaying={() => {
                if (segment.kind !== "main") return;
                const video = mainVideoRef.current;
                if (video) ensurePlaybackTelemetry("main", video);
                clearDelayedVideoDiagnosticEvent("main");
                foregroundMainVideo.handlePlay();
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(false);
              }}
              onLoadedData={() => {
                if (segment.kind !== "main") return;
                mainHadPlayableDataRef.current = true;
                clearDelayedVideoDiagnosticEvent("main");
                recordVideoDiagnosticEvent("loadeddata", {
                  role: "main",
                  src: resolvedMainVideoSrc,
                });
                setFailedVideoUri(null);
                if (isResolvedMainVideoRemote) setIsRemoteVideoLoading(false);
              }}
              onPause={() => {
                if (segment.kind !== "main") return;
                const video = mainVideoRef.current;
                if (video) trackPlaybackTime("main", video);
                foregroundMainVideo.handlePause();
                if (allowPauseRef.current) {
                  allowPauseRef.current = false;
                  return;
                }
                if (isIntermediaryScreenActive) {
                  setStatus(t`Playback paused for transition...`);
                  return;
                }
                tryPlayVideo();
              }}
              onEnded={() => {
                if (segment.kind !== "main") return;
                const video = mainVideoRef.current;
                if (video) trackPlaybackTime("main", video);
                finishPlaybackTelemetry("main", "completed");
                advancePlaylistOrFinish();
              }}
              onTimeUpdate={(event) => trackPlaybackTime("main", event.currentTarget)}
            >
              <track kind="captions" label={t`Gameplay captions`} />
            </video>
          )}

          {segment.kind === "intermediary" && unsafeMediaUnlocked && (
            <video
              ref={intermediaryVideoRef}
              className={`absolute inset-0 h-full w-full object-contain ${!isIntermediaryScreenActive ? "opacity-100" : "opacity-0 pointer-events-none"}`}
              controls={false}
              disablePictureInPicture
              playsInline
              preload="auto"
              tabIndex={-1}
              src={withRoundReadAhead(
                resolvedIntermediaryVideoSrc,
                segment.trigger.resource.durationMs
              )}
              onContextMenu={(event) => event.preventDefault()}
              onError={() => {
                finishPlaybackTelemetry("intermediary", "abandoned");
                setDamagedVideoUri(null);
                recordVideoDiagnosticEvent("error", {
                  role: "intermediary",
                  src: intermediaryVideoRef.current?.currentSrc ?? resolvedIntermediaryVideoSrc,
                });
                void handlePlayableVideoError(
                  segment.trigger.resource.videoUri,
                  intermediaryVideoRef.current?.currentSrc
                );
              }}
              onEmptied={() => {
                recordVideoDiagnosticEvent("emptied", {
                  role: "intermediary",
                  src: intermediaryVideoRef.current?.currentSrc ?? resolvedIntermediaryVideoSrc,
                });
                foregroundIntermediaryVideo.handlePause();
              }}
              onLoadStart={() => {
                recordVideoDiagnosticEvent("loadstart", {
                  role: "intermediary",
                  src: resolvedIntermediaryVideoSrc,
                });
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onWaiting={() => {
                recordDelayedVideoDiagnosticEvent("waiting", {
                  role: "intermediary",
                  src: intermediaryVideoRef.current?.currentSrc ?? resolvedIntermediaryVideoSrc,
                });
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onStalled={() => {
                recordDelayedVideoDiagnosticEvent("stalled", {
                  role: "intermediary",
                  src: intermediaryVideoRef.current?.currentSrc ?? resolvedIntermediaryVideoSrc,
                });
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(true);
              }}
              onCanPlay={() => {
                clearDelayedVideoDiagnosticEvent("intermediary");
                recordVideoDiagnosticEvent("canplay", {
                  role: "intermediary",
                  src: resolvedIntermediaryVideoSrc,
                });
                setFailedVideoUri(null);
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(false);
                const video = intermediaryVideoRef.current;
                if (video) {
                  const windowBounds = resolvePlaybackWindowForDuration(
                    segment.trigger.resource,
                    video.duration
                  );
                  if (
                    video.currentTime <
                    windowBounds.startSec - INTERMEDIARY_WINDOW_SEEK_EPSILON_SEC
                  ) {
                    video.currentTime = windowBounds.startSec;
                  }
                }
                void bootstrapHandySyncIfReady();
                tryPlayVideo();
              }}
              onLoadedMetadata={(event) => {
                void ensurePlayableVideo(segment.trigger.resource.videoUri, event.currentTarget);
                const video = intermediaryVideoRef.current;
                if (video) {
                  const windowBounds = resolvePlaybackWindowForDuration(
                    segment.trigger.resource,
                    video.duration
                  );
                  if (interruptionSeekRef.current != null) {
                    video.currentTime = clampToPlaybackWindow(
                      interruptionSeekRef.current,
                      windowBounds
                    );
                    interruptionSeekRef.current = null;
                  } else if (
                    video.currentTime <
                    windowBounds.startSec - INTERMEDIARY_WINDOW_SEEK_EPSILON_SEC
                  ) {
                    video.currentTime = windowBounds.startSec;
                  }
                }
                void bootstrapHandySyncIfReady();
                tryPlayVideo();
              }}
              onSeeked={() => {
                const telemetry = playbackTelemetryRef.current.intermediary;
                if (telemetry)
                  telemetry.lastTimeSec = intermediaryVideoRef.current?.currentTime ?? null;
                tryPlayVideo();
              }}
              onPlaying={() => {
                const video = intermediaryVideoRef.current;
                if (video) ensurePlaybackTelemetry("intermediary", video);
                clearDelayedVideoDiagnosticEvent("intermediary");
                foregroundIntermediaryVideo.handlePlay();
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(false);
              }}
              onLoadedData={() => {
                clearDelayedVideoDiagnosticEvent("intermediary");
                recordVideoDiagnosticEvent("loadeddata", {
                  role: "intermediary",
                  src: resolvedIntermediaryVideoSrc,
                });
                setFailedVideoUri(null);
                if (isResolvedIntermediaryVideoRemote) setIsRemoteVideoLoading(false);
              }}
              onPause={() => {
                const video = intermediaryVideoRef.current;
                if (video) trackPlaybackTime("intermediary", video);
                foregroundIntermediaryVideo.handlePause();
                if (allowPauseRef.current) {
                  allowPauseRef.current = false;
                  return;
                }
                if (isIntermediaryScreenActive) {
                  setStatus(t`Playback paused for transition...`);
                  return;
                }
                tryPlayVideo();
              }}
              onEnded={() => {
                const video = intermediaryVideoRef.current;
                if (video) trackPlaybackTime("intermediary", video);
                finishPlaybackTelemetry("intermediary", "completed");
                foregroundIntermediaryVideo.handleEnded();
                endIntermediaryAndResume();
              }}
              onTimeUpdate={(event) => trackPlaybackTime("intermediary", event.currentTarget)}
            >
              <track kind="captions" label={t`Gameplay captions`} />
            </video>
          )}

          {!unsafeMediaUnlocked && (resolvedMainResource || segment.kind === "intermediary") && (
            <SfwOneTimeOverridePrompt
              confirmLabel={t`Show Video Once`}
              mediaLabel={t`video`}
              onConfirm={() => setAllowUnsafeMediaOnce(true)}
            />
          )}

          {showRemoteLoadingIndicator && (
            <div className="pointer-events-none absolute inset-0 z-[45] flex items-center justify-center">
              <div className="rounded-full border border-white/25 bg-black/55 p-3 backdrop-blur-sm">
                <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-cyan-200" />
              </div>
            </div>
          )}

          {failedVideoUri && (
            <div className="pointer-events-none absolute inset-0 z-[45] flex items-center justify-center">
              <div className="pointer-events-auto rounded-xl border border-red-400/50 bg-black/70 px-6 py-4 text-center backdrop-blur-sm">
                <p className="text-center text-sm text-red-200">
                  {isWebsiteVideoProxySrc(failedVideoUri)
                    ? t`Website stream playback failed`
                    : isStreamVideoSrc(failedVideoUri)
                      ? t`Stream playback failed`
                      : isMainVideoKnownDamaged
                        ? t`This video file is damaged and can’t be played`
                        : isLocalFileVideoUri(failedVideoUri) && failedVideoUri !== missingLocalUri
                          ? t`Local video playback failed`
                          : isLocalVideoUriForFallback(failedVideoUri)
                            ? t`Local media file not found`
                            : t`Remote media file not found`}
                </p>
                {isMainVideoKnownDamaged && (
                  <p className="mt-1 max-w-xs text-center text-xs text-red-100/70">
                    <Trans>
                      Open Installed Rounds and run “Check file” on this round to see what is wrong.
                    </Trans>
                  </p>
                )}
                <button
                  className="mt-4 rounded-md border border-red-300/60 bg-red-700/80 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-600"
                  onClick={() => {
                    handleMissingMediaClose({ playSound: true });
                  }}
                  onMouseEnter={() => playHoverSound()}
                  type="button"
                  data-controller-focus-id="round-overlay-missing-media-close"
                >
                  {missingMediaCloseLabel}
                </button>
              </div>
            </div>
          )}

          <div
            className={`absolute inset-x-0 bottom-0 z-[35] h-1 bg-white/8 transition-opacity duration-250 ${
              allowTimelineSeeking ? "pointer-events-auto" : "pointer-events-none"
            } ${showProgressBarAlways || isUiVisible ? "opacity-100" : "opacity-0"}`}
          >
            <div className="h-full overflow-hidden">
              <div
                className="h-full bg-violet-400/90 shadow-[0_0_8px_rgba(167,139,250,0.75),0_0_16px_rgba(139,92,246,0.4)] transition-[width] duration-150 ease-out"
                ref={playbackProgressElementRef}
                style={{ transform: "scaleX(0)", transformOrigin: "left center" }}
              />
            </div>
            {allowTimelineSeeking && (
              <input
                ref={playbackSeekElementRef}
                type="range"
                min="0"
                max="1"
                step="0.001"
                defaultValue="0"
                aria-label={t`Seek video`}
                className="absolute -top-3 left-0 h-7 w-full cursor-pointer opacity-0"
                onInput={(event) => handleTimelineSeek(event.currentTarget.valueAsNumber)}
              />
            )}
          </div>

          {isWaitingForHandyStart && (
            <div className="pointer-events-none absolute inset-0 z-50 overflow-hidden">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(56,189,248,0.2),transparent_56%),linear-gradient(120deg,rgba(4,10,26,0.86),rgba(24,8,46,0.88))]" />
              <div
                className="absolute inset-0 bg-[linear-gradient(90deg,transparent_0%,rgba(125,211,252,0.18)_50%,transparent_100%)]"
                style={{ animation: "handySyncSweep 1.9s linear infinite" }}
              />
              <div className="absolute left-1/2 top-[44%] h-44 w-44 -translate-x-1/2 -translate-y-1/2">
                <div
                  className="absolute inset-0 rounded-full border border-cyan-300/80"
                  style={{ animation: "handySyncRing 1.75s ease-out infinite" }}
                />
                <div
                  className="absolute inset-2 rounded-full border border-sky-300/60"
                  style={{ animation: "handySyncRing 1.75s ease-out 0.34s infinite" }}
                />
                <div
                  className="absolute inset-5 rounded-full border border-indigo-300/50"
                  style={{ animation: "handySyncRing 1.75s ease-out 0.68s infinite" }}
                />
                <div
                  className="absolute inset-[30%] rounded-full bg-cyan-300/70 shadow-[0_0_36px_rgba(56,189,248,0.85)]"
                  style={{ animation: "handySyncRing 1.2s ease-in-out infinite" }}
                />
              </div>
              <div className="absolute inset-x-0 top-[55%] mx-auto max-w-xl px-6 text-center">
                <p
                  className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.32em] text-cyan-200/95"
                  style={{ animation: "handySyncGlow 1.6s ease-in-out infinite" }}
                >
                  {t`Haptics Linkup`}
                </p>
                <h3 className="mt-2 text-3xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-cyan-100 via-sky-100 to-indigo-100 sm:text-4xl">
                  {t`Waiting For Device Sync`}
                </h3>
                <p className="mx-auto mt-2 max-w-lg text-sm text-cyan-100/90">{handyWaitHint}</p>
              </div>
            </div>
          )}

          {loadingCountdown !== null && (
            <div
              className={`pointer-events-none absolute inset-0 z-[60] overflow-hidden ${boardSequence ? "" : "bg-[#07040f]"}`}
              style={{
                ...loadingPaletteStyle,
                backgroundColor: boardSequence ? undefined : "var(--loading-body-98)",
              }}
            >
              {!boardSequence && (
                <div
                  className="absolute inset-0 bg-[linear-gradient(180deg,rgba(6,4,16,0.9),rgba(6,4,16,0.98))]"
                  style={{
                    background:
                      "linear-gradient(180deg, var(--loading-body-90), var(--loading-body-98))",
                  }}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute inset-0"
                  style={{ animation: "intermediaryMeshPulse 6s ease-in-out infinite" }}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute -left-[30%] -top-[20%] h-[70%] w-[70%] rounded-full opacity-30 blur-[120px]"
                  style={{
                    background: "radial-gradient(circle, var(--loading-gate-55), transparent 70%)",
                    animation: "intermediaryOrb1 8s ease-in-out infinite",
                  }}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute -bottom-[15%] -right-[25%] h-[60%] w-[60%] rounded-full opacity-25 blur-[100px]"
                  style={{
                    background:
                      "radial-gradient(circle, var(--loading-rail-a-50), transparent 70%)",
                    animation: "intermediaryOrb2 10s ease-in-out infinite",
                  }}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute left-[40%] top-[60%] h-[40%] w-[40%] rounded-full opacity-20 blur-[90px]"
                  style={{
                    background: "radial-gradient(circle, var(--loading-glow-50), transparent 70%)",
                    animation: "intermediaryOrb3 7s ease-in-out infinite",
                  }}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute inset-0 bg-[radial-gradient(circle_at_22%_18%,rgba(236,72,153,0.18),transparent_48%),radial-gradient(circle_at_80%_24%,rgba(56,189,248,0.16),transparent_44%),linear-gradient(120deg,rgba(8,4,20,0.82),rgba(20,8,34,0.9))]"
                  style={{
                    background:
                      "radial-gradient(circle at 22% 18%, var(--loading-gate-18), transparent 48%), radial-gradient(circle at 80% 24%, var(--loading-rail-a-16), transparent 44%), linear-gradient(120deg, var(--loading-body-82), var(--loading-body-90))",
                  }}
                />
              )}
              {activeLoadingMedia && (
                <>
                  {isVideoMedia(activeLoadingMedia.url) ? (
                    <video
                      autoPlay
                      className="absolute inset-0 h-full w-full object-contain"
                      loop
                      muted
                      onError={handleLoadingMediaError}
                      poster={activeLoadingMedia.previewUrl ?? undefined}
                      playsInline
                      src={activeLoadingMedia.url}
                      style={{
                        animation: `loadingMediaFadeIn ${LOADING_MEDIA_FADE_MS}ms ease forwards`,
                      }}
                    >
                      <track kind="captions" label={t`Loading captions`} />
                    </video>
                  ) : (
                    <img
                      alt="loading media"
                      className="absolute inset-0 h-full w-full object-contain"
                      onError={handleLoadingMediaError}
                      src={activeLoadingMedia.url}
                      style={{
                        animation: `loadingMediaFadeIn ${LOADING_MEDIA_FADE_MS}ms ease forwards`,
                      }}
                    />
                  )}
                </>
              )}
              {activeLoadingMedia && !unsafeMediaUnlocked && (
                <SfwOneTimeOverridePrompt
                  confirmLabel={t`Show Video Once`}
                  mediaLabel={t`video`}
                  onConfirm={() => setAllowUnsafeMediaOnce(true)}
                />
              )}
              {!boardSequence && (
                <div
                  className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(190,24,93,0.12),rgba(8,5,18,0.82))]"
                  style={{
                    background:
                      "radial-gradient(circle at center, var(--loading-rail-b-15), var(--loading-body-82))",
                  }}
                />
              )}
              {shouldRenderAntiPerkBeatbar && renderAntiPerkSequence && (
                <LiveAntiPerkBeatbar
                  actions={renderAntiPerkSequence.actions}
                  beatbarBeats={renderAntiPerkSequence.beatbarBeats}
                  startedAtMs={renderAntiPerkSequence.startedAtMs}
                  durationMs={renderAntiPerkSequence.durationMs}
                  showBeatbar={shouldShowManualBeatbar}
                  showBall={shouldShowHandyPositionBall}
                  style={renderAntiPerkSequence.definition.beatbarStyle}
                />
              )}
              <div className="absolute bottom-5 left-5 z-10 flex w-[min(22rem,calc(100%-2.5rem))] flex-col items-start gap-4 text-left sm:bottom-6 sm:left-6">
                <div
                  className="relative rounded-xl border border-fuchsia-300/30 bg-gradient-to-br from-[#0c0814]/80 via-[#140818]/75 to-[#0a0612]/80 px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.26em] text-fuchsia-100/85 backdrop-blur-md"
                  data-testid="anti-perk-sequence-card"
                  style={{
                    animation: "labelPulse 2.4s ease-in-out infinite",
                    background:
                      "linear-gradient(135deg, var(--loading-body-82), var(--loading-glow-20), var(--loading-body-90))",
                    borderColor: "var(--loading-rail-b-30)",
                    color: "var(--loading-marker-90)",
                  }}
                >
                  <div
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-pink-500/10 via-fuchsia-500/15 to-violet-500/10"
                    style={{
                      background:
                        "linear-gradient(90deg, var(--loading-gate-18), var(--loading-rail-b-15), var(--loading-glow-20))",
                    }}
                  />
                  <span className="relative">{loadingLabel}</span>
                </div>
                <div
                  className="bg-gradient-to-r from-pink-200 via-fuchsia-200 to-violet-200 bg-clip-text pl-1 text-6xl font-black leading-none text-transparent drop-shadow-[0_0_30px_rgba(236,72,153,0.5)] sm:text-7xl"
                  style={{
                    animation: "counterGlow 2s ease-in-out infinite",
                    backgroundImage:
                      "linear-gradient(90deg, var(--loading-rail-a), var(--loading-center), var(--loading-rail-b))",
                    filter: "drop-shadow(0 0 30px var(--loading-rail-b-55))",
                  }}
                >
                  {loadingCountdown}
                </div>
                <div
                  className="max-w-[20rem] rounded-xl border border-fuchsia-200/15 bg-gradient-to-br from-black/30 via-black/25 to-black/30 px-3.5 py-2.5 text-xs tracking-wide text-zinc-100/80 backdrop-blur-sm"
                  style={{
                    animation: "promptSlide 0.4s ease-out forwards",
                    borderColor: "var(--loading-rail-b-15)",
                    color: "var(--loading-marker-90)",
                  }}
                >
                  <span className="text-fuchsia-200/60" style={{ color: "var(--loading-center)" }}>
                    {t`Prompt:`}
                  </span>{" "}
                  <span className="text-zinc-100/90">{booruSearchPrompt}</span>
                </div>
                {activeLoadingMedia && unsafeMediaUnlocked && (
                  <div className="flex items-center gap-2 pl-1">
                    <div
                      className="h-1.5 w-1.5 rounded-full bg-fuchsia-400/60 shadow-[0_0_8px_rgba(217,70,239,0.5)]"
                      style={{
                        backgroundColor: "var(--loading-rail-b)",
                        boxShadow: "0 0 8px var(--loading-rail-b-55)",
                      }}
                    />
                    <span
                      className="text-[10px] font-medium uppercase tracking-[0.22em] text-fuchsia-200/55"
                      style={{ color: "var(--loading-center-60)" }}
                    >
                      {activeLoadingMedia.source}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {pendingCumRoundSummary && (
            <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/80 px-4">
              <div
                ref={cumOutcomeRef}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="round-cum-outcome-title"
                className="w-full max-w-xl rounded-2xl border border-cyan-300/45 bg-[linear-gradient(145deg,rgba(6,15,38,0.96),rgba(17,8,36,0.96))] p-6 text-zinc-100 shadow-[0_0_55px_rgba(56,189,248,0.25)] backdrop-blur-xl"
              >
                <p className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.28em] text-cyan-200/85">
                  {sfwMode ? t`Finale check` : t`Cum Round Check`}
                </p>
                <h3
                  id="round-cum-outcome-title"
                  tabIndex={-1}
                  data-controller-focus-id="round-cum-outcome-title"
                  className="mt-2 text-2xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-cyan-100 via-sky-100 to-fuchsia-100 outline-none"
                >
                  {sfwMode ? t`Did you finish as instructed?` : t`Did you cum as instructed?`}
                </h3>
                <p className="mt-2 text-sm text-zinc-200/90">
                  {abbreviateNsfwText(t`Confirm what happened in this cum round.`, sfwMode)}
                </p>
                <div className="mt-5 grid gap-2">
                  <button
                    type="button"
                    className="rounded-lg border border-emerald-300/60 bg-emerald-500/20 px-4 py-3 text-left text-sm font-semibold text-emerald-100 hover:bg-emerald-500/35"
                    onClick={() => resolveCumRoundOutcome("came_as_told")}
                    data-controller-focus-id="round-cum-outcome-came"
                  >
                    {abbreviateNsfwText(t`Came as told`, sfwMode)}
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-cyan-300/60 bg-cyan-500/20 px-4 py-3 text-left text-sm font-semibold text-cyan-100 hover:bg-cyan-500/35"
                    onClick={() => resolveCumRoundOutcome("did_not_cum")}
                    data-controller-focus-id="round-cum-outcome-no-cum"
                  >
                    {abbreviateNsfwText(t`Did not cum`, sfwMode)}
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-rose-300/65 bg-rose-500/20 px-4 py-3 text-left text-sm font-semibold text-rose-100 hover:bg-rose-500/35"
                    onClick={() => resolveCumRoundOutcome("failed_instruction")}
                    data-controller-focus-id="round-cum-outcome-failed"
                  >
                    {t`Failed instruction`}
                  </button>
                </div>
                {cumOutcomeRequiredHint && (
                  <p className="mt-3 text-xs text-amber-200" role="status">
                    {t`The round has ended — pick what happened to continue.`}
                  </p>
                )}
                {(cumOutcomeDismissible || onClose) && (
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      className="rounded-lg border border-zinc-300/35 bg-zinc-500/10 px-4 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-500/20"
                      onClick={dismissCumOutcomeDialog}
                      data-controller-focus-id="round-cum-outcome-close"
                      data-controller-back="true"
                    >
                      {cumOutcomeDismissible ? t`Cancel` : t`Close`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {isMainVideoShown &&
            unsafeMediaUnlocked &&
            !pendingCumRoundSummary &&
            hasUsableActiveTimeline &&
            timeline &&
            resolvedMainResource?.videoUri && (
              <LiveBeatSync
                key={liveSyncKey}
                toolbarSlot={beatSyncSlot}
                moreButton={moreButtonRef}
                registerBack={registerBeatSyncBack}
                onOpen={() => setMoreOpen(false)}
                roundOffsetMs={resolvedMainResource.funscriptOffsetMs ?? 0}
                video={mainVideoRef}
                videoUri={resolvedMainResource.videoUri}
                actions={timeline.actions}
                visible={isUiVisible}
                onCorrection={applyLiveCorrection}
              />
            )}

          {showHandySyncCard ? (
            <>
              {canSaveOffsetToRound && (
                <button
                  type="button"
                  inert={!isUiVisible}
                  aria-hidden={!isUiVisible || undefined}
                  className={`absolute bottom-10 right-10 z-40 rounded-md border border-cyan-300/35 bg-cyan-500/15 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-100 backdrop-blur transition hover:border-cyan-200/70 hover:bg-cyan-500/25 ${isUiVisible ? "opacity-100" : "pointer-events-none opacity-0"}`}
                  onClick={handleSaveOffsetToRound}
                >
                  {liveCorrectionMs
                    ? t`Save base offset (${baseOffsetMs} ms)`
                    : t`Save Offset to Round`}
                </button>
              )}
              <div
                className={`pointer-events-none absolute bottom-3 right-4 z-40 flex flex-col items-end gap-2 transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
                data-testid="thehandy-sync-card"
              >
                {timeline !== null && (
                  <div
                    ref={handyPreviewRef}
                    className="relative h-24 w-0.5 rounded-full bg-cyan-200/20"
                    style={{ visibility: "hidden" }}
                  >
                    <div
                      ref={handyPreviewComparisonRef}
                      className="invisible absolute inset-0"
                      data-testid="thehandy-preview-comparison"
                    >
                      <div
                        className="absolute left-1/2 w-0.5 -translate-x-1/2 rounded-full shadow-[0_0_8px_rgba(196,181,253,0.65)]"
                        style={{
                          top: "var(--gap-top)",
                          height: "var(--gap-height)",
                          background: "linear-gradient(var(--gap-direction), #67e8f9, #c4b5fd)",
                        }}
                      />
                      <div
                        className="absolute left-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-violet-300 bg-violet-300/25 shadow-[0_0_10px_rgba(196,181,253,0.7)]"
                        style={{ top: "var(--original-top)" }}
                      />
                      <div className="absolute -right-1 bottom-full mb-2 flex items-center gap-2 whitespace-nowrap rounded bg-black/55 px-1.5 py-1 text-[9px] text-zinc-200">
                        <span className="flex items-center gap-1">
                          <span
                            className="h-2 w-2 rounded-full border border-violet-300"
                            aria-hidden="true"
                          />
                          <Trans>Original</Trans>
                        </span>
                        <span className="flex items-center gap-1">
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-cyan-300"
                            aria-hidden="true"
                          />
                          <Trans>Adjusted</Trans>
                        </span>
                      </div>
                    </div>
                    <div
                      ref={handyPreviewOrbRef}
                      className="absolute left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300/90 shadow-[0_0_10px_rgba(34,211,238,0.5)]"
                      data-testid="thehandy-preview-orb"
                      style={{ top: "50%" }}
                    />
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <div
                    className={`h-1.5 w-1.5 rounded-full ${
                      handyManuallyStopped
                        ? "bg-rose-400"
                        : reportSuspended
                          ? "bg-zinc-400"
                          : handySyncState === "error" || handySyncState === "missing-key"
                            ? "bg-amber-400"
                            : "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.4)]"
                    }`}
                  />
                  {reportSuspended && !handyManuallyStopped && (
                    <span
                      className="text-[10px] font-semibold uppercase tracking-wider text-zinc-300"
                      title={t`Paused for report`}
                      aria-label={t`Paused for report`}
                    >
                      {t`Paused`}
                    </span>
                  )}
                  <span className="font-[family-name:var(--font-jetbrains-mono)] text-[10px] tabular-nums tracking-wider text-white/55">
                    {formatHandyOffsetLabel(offsetMs)}
                  </span>
                </div>
              </div>
              {handySyncError && (
                <div
                  className={`pointer-events-none absolute bottom-16 right-3 z-40 max-w-xs rounded-lg border border-amber-300/40 bg-black/65 px-3 py-2 text-[11px] text-amber-100 backdrop-blur transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
                >
                  {handySyncError}
                </div>
              )}
            </>
          ) : !showDisconnectedHapticsStatus && !handySyncError ? null : (
            <>
              {showDisconnectedHapticsStatus && (
                <div
                  className={`pointer-events-none absolute bottom-3 right-3 z-40 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] backdrop-blur transition-opacity duration-250 ${handyStatusTone} ${isUiVisible ? "opacity-100" : "opacity-0"}`}
                >
                  {hapticsProviderLabel} {handyStatusLabel}
                </div>
              )}
              {handySyncError && (
                <div
                  className={`pointer-events-none absolute bottom-12 right-3 z-40 max-w-xs rounded-lg border border-amber-300/40 bg-black/65 px-3 py-2 text-[11px] text-amber-100 backdrop-blur transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
                >
                  {handySyncError}
                </div>
              )}
            </>
          )}

          <div
            className={`pointer-events-none absolute bottom-3 left-3 z-30 rounded-full border border-fuchsia-200/25 bg-black/45 px-3 py-1.5 text-xs font-semibold text-fuchsia-100 backdrop-blur transition-opacity duration-250 ${shouldShowPlaybackTimer ? "opacity-100" : "opacity-0"}`}
            data-testid="round-playback-timer"
          >
            <LiveText store={playbackTimeLabelStore} />
          </div>

          {canUseDebugRoundControls && (
            <div
              className={`pointer-events-none absolute bottom-14 left-3 z-30 rounded-md border border-fuchsia-200/25 bg-black/45 px-3 py-2 text-xs text-fuchsia-100 backdrop-blur transition-opacity duration-250 ${isUiVisible ? "opacity-100" : "opacity-0"}`}
            >
              <div>
                {t`Segment`}: {segment.kind === "main" ? t`Main` : t`Intermediary`}
              </div>
              <div>
                {t`Duration`}: <LiveText store={playbackTimeLabelStore} />
              </div>
              <div>
                {t`Playback`}: {playbackRateLabel}x
              </div>
              <div>
                {t`Funscript actions`}: {funscriptCount}
              </div>
              <div>
                {t`Current script position`}: <span ref={funscriptDebugValueRef}>-</span>
              </div>
              {playlistRoundIds.length > 1 && (
                <div>
                  {t`Video queue`}: {playlistIndex + 1}/{playlistRoundIds.length}
                </div>
              )}
              {isDevelopmentMode && (
                <div>
                  {t`Intermediary queue`}: {fullIntermediaryQueue.length}
                </div>
              )}
            </div>
          )}

          {isUiVisible && !isIntermediaryScreenActive && !pendingCumRoundSummary && (
            <ControllerHints
              contextId="round-active"
              bottomClassName={roundControllerHintsBottomClassName}
              hints={[
                ...(roundControl && roundControl.pauseCharges > 0
                  ? [{ label: t`Pause Round`, action: "ACTION_Y" as const }]
                  : []),
                { label: t`Options`, action: "START" as const },
              ]}
            />
          )}

          {isUiVisible && pendingCumRoundSummary && (
            <ControllerHints
              contextId="cum-outcome"
              hints={[
                {
                  label: abbreviateNsfwText(t`Came as Told`, sfwMode),
                  action: "ACTION_X" as const,
                },
                { label: abbreviateNsfwText(t`Did Not Cum`, sfwMode), action: "ACTION_Y" as const },
              ]}
            />
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={showHardModeConversionPrompt}
        title={t`Convert Legacy Script to Hard Mode?`}
        message={t`Convert the attached legacy script and replace the affected round attachments with the generated hard-mode script?`}
        confirmLabel={t`Convert and Attach`}
        variant="warning"
        isPending={isConvertingHardMode}
        onConfirm={() => {
          setShowHardModeConversionPrompt(false);
          void convertActiveRoundToHardMode(recalculateHardModeDifficulty);
        }}
        onCancel={() => setShowHardModeConversionPrompt(false)}
      >
        <label className="mt-4 flex items-start gap-3 rounded-xl border border-amber-300/20 bg-amber-500/10 p-3 text-sm text-zinc-200">
          <input
            type="checkbox"
            checked={recalculateHardModeDifficulty}
            onChange={(event) => setRecalculateHardModeDifficulty(event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-amber-300/40 bg-black/45 text-amber-400 focus:ring-amber-400/60"
          />
          <span>
            {t`Recalculate the difficulty of affected rounds from the converted hard-mode script`}
          </span>
        </label>
      </ConfirmDialog>
    </div>
  );
}

const MemoizedRoundVideoOverlayBody = memo(RoundVideoOverlayBody);
