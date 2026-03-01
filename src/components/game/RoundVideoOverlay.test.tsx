import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type {
  ActiveRound,
  CompletedRoundSummary,
  PlayerState,
  RoadPalette,
} from "../../game/types";
import type { InstalledRound } from "../../services/db";
import { extractBeatbarMotionEvents, getAntiPerkSequenceDefinition } from "./antiPerkSequences";
import { AntiPerkBeatbar } from "./AntiPerkBeatbar";
import * as handyRuntime from "../../services/haptics/runtime";
import * as booru from "../../services/booru";
import { ControllerProvider } from "../../controller";

const mocks = vi.hoisted(() => {
  // The real useHandy() reads a React context, so a change re-renders the (memoised)
  // overlay body. Emulate that: assigning a field notifies the mocked hook.
  const handyListeners = new Set<() => void>();
  let handyVersion = 0;
  const observeHandy = <T extends object>(target: T): T =>
    new Proxy(target, {
      set(object, key, value) {
        Reflect.set(object, key, value);
        handyVersion += 1;
        void Promise.resolve().then(() => {
          for (const listener of handyListeners) listener();
        });
        return true;
      },
    });
  return {
    scanBeatWindow: vi.fn(),
    handyStore: {
      subscribe: (listener: () => void) => {
        handyListeners.add(listener);
        return () => {
          handyListeners.delete(listener);
        };
      },
      getVersion: () => handyVersion,
    },
    openGlobalHandyOverlay: vi.fn(),
    playableVideo: {
      getVideoSrc: vi.fn((uri: string) => uri),
      ensurePlayableVideo: vi.fn(async (uri: string) => uri),
      handleVideoError: vi.fn<(uri: string) => Promise<string | null>>(async () => null),
      isLocalVideoUriForFallback: vi.fn<(uri: string) => boolean>(() => true),
    },
    handy: observeHandy({
      provider: "thehandy" as "thehandy" | "multifunplayer",
      connectionKey: "",
      appApiKey: "",
      offsetMs: 0,
      connected: false,
      manuallyStopped: false,
      sessionRevision: 0,
      setSyncStatus: vi.fn(),
      toggleManualStop: vi.fn<() => Promise<"unavailable" | "stopped">>(async () => "unavailable"),
      reconnect: vi.fn(async () => true),
      disconnect: vi.fn(async () => undefined),
      setResourceOffsetOverride: vi.fn(),
      adjustOffset: vi.fn(async (deltaMs: number) => deltaMs),
      resetOffset: vi.fn(async () => undefined),
    }),
    playback: {
      getFunscriptPositionAtMs: vi.fn<
        (
          timeline: { actions: Array<{ at: number; pos: number }> } | null,
          timeMs: number
        ) => number | null
      >(() => null),
      loadFunscriptTimeline: vi.fn<
        (funscriptUri: string) => Promise<{ actions: Array<{ at: number; pos: number }> } | null>
      >(async () => null),
    },
    isGameDevelopmentMode: vi.fn(() => false),
    playAntiPerkBeatSound: vi.fn(),
    sfwMode: false,
    db: {
      getRoundLossCount: vi.fn<(roundId: string) => Promise<number>>(async () => 0),
      updateDifficulty: vi.fn(async ({ id, difficulty }: { id: string; difficulty: number }) => ({
        id,
        difficulty,
      })),
      updateResourceFunscriptOffset: vi.fn(async () => ({
        resourceId: "resource-1",
        funscriptOffsetMs: 0,
      })),
      convertFunscriptToHardMode: vi.fn(async () => ({
        scope: "round" as const,
        heroId: null,
        roundId: "round-1",
        funscriptUri: "app://media/generated-hard-mode.funscript",
        updatedResources: 1,
        skippedRounds: 0,
        sourceActions: 2,
        outputActions: 3,
      })),
      revertHardModeFunscript: vi.fn(async () => ({
        scope: "round" as const,
        heroId: null,
        roundId: "round-1",
        funscriptUri: "file:///tmp/original.funscript",
        updatedResources: 1,
        skippedRounds: 0,
      })),
      getHardModeFunscriptStatus: vi.fn(async () => ({ converted: false })),
      invertFunscript: vi.fn(async () => ({
        roundId: "round-1",
        heroId: null,
        scope: "round" as const,
        invertFunscript: true,
        updatedResources: 1,
      })),
    },
    showToast: vi.fn(),
    recordVideoEvent: vi.fn(async () => undefined),
  };
});

vi.mock("../../services/booru", () => ({
  getCachedBooruMedia: vi.fn(async () => []),
  getCachedBooruMediaForDisplay: vi.fn(async () => []),
  refreshBooruMediaCache: vi.fn(async () => []),
  isVideoMedia: vi.fn(() => false),
}));

// Match the stable hook results used as effect dependencies in the player.
vi.mock("../../hooks/useForegroundVideoRegistration", () => {
  const registration = {
    markPlaying: vi.fn(),
    handlePlay: vi.fn(),
    handlePause: vi.fn(),
    handleEnded: vi.fn(),
  };
  return { useForegroundVideoRegistration: () => registration };
});

vi.mock("../../hooks/usePlayableVideoFallback", () => ({
  isLocalVideoUriForFallback: (uri: string) => mocks.playableVideo.isLocalVideoUriForFallback(uri),
  usePlayableVideoFallback: () => mocks.playableVideo,
}));

vi.mock("../../contexts/HandyContext", async () => {
  const { useSyncExternalStore } = await vi.importActual<typeof import("react")>("react");
  const useMockHandy = () => {
    useSyncExternalStore(mocks.handyStore.subscribe, mocks.handyStore.getVersion);
    return mocks.handy;
  };
  return { useHandy: useMockHandy, useHaptics: useMockHandy };
});

vi.mock("../../services/db", () => ({
  db: {
    gameplayStats: { getRoundLossCount: mocks.db.getRoundLossCount },
    round: {
      updateDifficulty: mocks.db.updateDifficulty,
      updateResourceFunscriptOffset: mocks.db.updateResourceFunscriptOffset,
      convertFunscriptToHardMode: mocks.db.convertFunscriptToHardMode,
      revertHardModeFunscript: mocks.db.revertHardModeFunscript,
      getHardModeFunscriptStatus: mocks.db.getHardModeFunscriptStatus,
      invertFunscript: mocks.db.invertFunscript,
    },
  },
}));

vi.mock("../../services/trpc", () => ({
  trpc: {
    db: {
      scanBeatWindow: { query: mocks.scanBeatWindow },
      cancelBeatScan: { mutate: vi.fn(async () => {}) },
    },
    store: {
      get: {
        query: vi.fn(async () => undefined),
      },
      set: {
        mutate: vi.fn(async () => undefined),
      },
    },
  },
}));

const mediaHealthMocks = vi.hoisted(() => ({
  getSkipRanges: vi.fn<
    (videoUri: string) => Promise<{
      ranges: Array<{ startSec: number; endSec: number }>;
      fileKey: string | null;
    }>
  >(async () => ({ ranges: [], fileKey: "100:1" })),
  reportPlaybackDamage: vi.fn<
    (
      videoUri: string,
      range: { startSec: number; endSec: number },
      fileKey?: string
    ) => Promise<{ recorded: boolean }>
  >(async () => ({ recorded: true })),
}));

vi.mock("../../services/mediaHealth", () => ({
  mediaHealth: {
    getSkipRanges: (videoUri: string) => mediaHealthMocks.getSkipRanges(videoUri),
    reportPlaybackDamage: (
      videoUri: string,
      range: { startSec: number; endSec: number },
      fileKey?: string
    ) => mediaHealthMocks.reportPlaybackDamage(videoUri, range, fileKey),
  },
}));

vi.mock("../ui/ToastHost", () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock("../globalHandyOverlayControls", () => ({
  openGlobalHandyOverlay: mocks.openGlobalHandyOverlay,
  registerSaveOffsetToRound: vi.fn(() => undefined),
}));

vi.mock("../../services/haptics/runtime", () => ({
  HAPTICS_SESSION_RENEW_MARGIN_MS: 30_000,
  createHapticsSession: vi.fn(),
  disconnectHapticsSession: vi.fn(async () => undefined),
  pauseHapticsPlayback: vi.fn(),
  preloadHapticsScript: vi.fn(),
  resumeHapticsPlayback: vi.fn(),
  sendHapticsSync: vi.fn(),
  stopHapticsPlayback: vi.fn(),
}));

vi.mock("../../game/media/playback", () => ({
  buildIntermediaryQueue: vi.fn(() => []),
  computePlaybackRate: vi.fn(() => 1),
  getActivePlaybackModifiers: vi.fn(() => []),
  getFunscriptPositionAtMs: mocks.playback.getFunscriptPositionAtMs,
  loadFunscriptTimeline: mocks.playback.loadFunscriptTimeline,
}));

vi.mock("../../utils/audio", async () => {
  const actual = await vi.importActual<typeof import("../../utils/audio")>("../../utils/audio");
  return {
    ...actual,
    playAntiPerkBeatSound: mocks.playAntiPerkBeatSound,
    playDiceResultSound: vi.fn(),
    playHoverSound: vi.fn(),
    playPerkActionSound: vi.fn(),
    playRoundStartSound: vi.fn(),
    playSelectSound: vi.fn(),
  };
});

vi.mock("../../utils/devFeatures", () => ({
  isGameDevelopmentMode: mocks.isGameDevelopmentMode,
}));

vi.mock("../../hooks/useSfwMode", () => ({
  useSfwMode: () => mocks.sfwMode,
}));

vi.mock("../../hooks/useGameplayMoaning", () => {
  const playback = {
    enabled: true,
    queue: [{ id: "m1", filePath: "/moan.mp3", name: "moan.mp3" }],
    volume: 0.3,
    isAvailableForGameplay: true,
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
  };
  return { useGameplayMoaning: () => playback };
});

import {
  RoundVideoOverlay,
  type RoundOverlayDifficultyControl,
  type RoundOverlayOptionsAction,
  type RoundVideoOverlayProps,
} from "./RoundVideoOverlay";

function createInstalledRound(
  roundId = "round-1",
  funscriptUri: string | null = null,
  overrides?: Partial<InstalledRound> & {
    videoUri?: string;
    durationMs?: number;
    funscriptOffsetMs?: number | null;
    invertFunscript?: boolean;
  }
): InstalledRound {
  const defaultResource = {
    id: overrides?.resources?.[0]?.id ?? "resource-1",
    videoUri: overrides?.videoUri ?? "/video.mp4",
    funscriptUri,
    funscriptOffsetMs: overrides?.funscriptOffsetMs ?? null,
    durationMs: overrides?.durationMs,
    invertFunscript: overrides?.invertFunscript ?? false,
  };
  return {
    id: roundId,
    name: overrides?.name ?? "Round 1",
    type: overrides?.type ?? "Main",
    difficulty: overrides?.difficulty ?? null,
    startTime: overrides?.startTime ?? 0,
    endTime: overrides?.endTime ?? 30_000,
    previewImage: null,
    resources: overrides?.resources ?? [defaultResource],
  } as unknown as InstalledRound;
}

function createIntermediaryRound(
  roundId = "intermediary-1",
  funscriptUri: string | null = null,
  overrides?: Partial<InstalledRound> & {
    videoUri?: string;
    durationMs?: number;
  }
): InstalledRound {
  return createInstalledRound(roundId, funscriptUri, {
    type: "Interjection",
    videoUri: "/intermediary.mp4",
    startTime: 7_000,
    endTime: 12_000,
    ...overrides,
  });
}

function createActiveRound(
  roundId = "round-1",
  phaseKind: ActiveRound["phaseKind"] = "normal"
): ActiveRound {
  return {
    fieldId: "field-1",
    nodeId: "node-1",
    roundId,
    roundName: "Round 1",
    selectionKind: "fixed",
    poolId: null,
    phaseKind,
    campaignIndex: 0,
  };
}

function createAnyHapticsSession(): handyRuntime.AnyHapticsSession {
  return {
    provider: "thehandy",
    mode: "appId",
    clientToken: null,
    expiresAtMs: Date.now() + 60_000,
    serverTimeOffsetMs: 0,
    serverTimeOffsetMeasuredAtMs: 0,
    loadedScriptId: null,
    activeScriptId: null,
    lastSyncAtMs: 0,
    lastPlaybackRate: 1,
    maxBufferPoints: 4000,
    streamedPoints: null,
    nextStreamPointIndex: 0,
    tailPointStreamIndex: 0,
    uploadedUntilMs: 0,
    lastHspAddAtMs: 0,
    hspAddBackoffUntilMs: 0,
    hspModeActive: false,
  };
}

function primeVideoElement(
  video: HTMLVideoElement,
  options?: {
    duration?: number;
    currentTime?: number;
    currentTimeRef?: { value: number };
    onSetCurrentTime?: (value: number) => void;
  }
) {
  const currentTimeRef = options?.currentTimeRef ?? { value: options?.currentTime ?? 0 };
  Object.defineProperty(video, "readyState", {
    configurable: true,
    get: () => HTMLMediaElement.HAVE_METADATA,
  });
  Object.defineProperty(video, "duration", {
    configurable: true,
    get: () => options?.duration ?? 30,
  });
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get: () => currentTimeRef.value,
    set: (value: number) => {
      currentTimeRef.value = value;
      options?.onSetCurrentTime?.(value);
    },
  });
  return currentTimeRef;
}

function disableAnimationFrameLoop() {
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 0)
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
}

function renderOverlay({
  roundRecovery,
  activeRound = createActiveRound(),
  installedRounds = [createInstalledRound(activeRound?.roundId ?? "round-1")],
  currentPlayer,
  boardSequence = null,
  idleBoardSequence = null,
  allowDebugRoundControls = false,
  allowTestSkip = false,
  allowTimelineSeeking = false,
  initialShowAntiPerkBeatbar = true,
  onCompleteBoardSequence,
  intermediaryLoadingDurationSec = 10,
  intermediaryReturnPauseSec = 4,
  onFinishRound = vi.fn(),
  roadPalette,
  roundControl,
  allowPausingDuringFinalCumRound = false,
  onRequestCum,
  onOpenOptions,
  onOptionsActionsChange,
  onDifficultyControlChange,
  onPlaybackTelemetry,
}: {
  roundRecovery?: RoundVideoOverlayProps["roundRecovery"];
  activeRound?: ActiveRound | null;
  installedRounds?: InstalledRound[];
  currentPlayer?: PlayerState | undefined;
  boardSequence?: "milker" | "jackhammer" | null;
  idleBoardSequence?: "no-rest" | null;
  allowDebugRoundControls?: boolean;
  allowTestSkip?: boolean;
  allowTimelineSeeking?: boolean;
  initialShowAntiPerkBeatbar?: boolean;
  onCompleteBoardSequence?: ((perkId: "milker" | "jackhammer") => void) | undefined;
  intermediaryLoadingDurationSec?: number;
  intermediaryReturnPauseSec?: number;
  onFinishRound?: (summary?: CompletedRoundSummary) => void;
  roadPalette?: RoadPalette;
  roundControl?: RoundVideoOverlayProps["roundControl"];
  allowPausingDuringFinalCumRound?: boolean;
  onRequestCum?: RoundVideoOverlayProps["onRequestCum"];
  onOpenOptions?: RoundVideoOverlayProps["onOpenOptions"];
  onOptionsActionsChange?: RoundVideoOverlayProps["onOptionsActionsChange"];
  onDifficultyControlChange?: RoundVideoOverlayProps["onDifficultyControlChange"];
  onPlaybackTelemetry?: RoundVideoOverlayProps["onPlaybackTelemetry"];
} = {}) {
  return render(
    <RoundVideoOverlay
      roundRecovery={roundRecovery}
      activeRound={activeRound}
      installedRounds={installedRounds}
      currentPlayer={currentPlayer}
      intermediaryProbability={0}
      booruSearchPrompt="animated gif webm"
      intermediaryLoadingDurationSec={intermediaryLoadingDurationSec}
      intermediaryReturnPauseSec={intermediaryReturnPauseSec}
      onFinishRound={onFinishRound}
      boardSequence={boardSequence}
      idleBoardSequence={idleBoardSequence}
      onCompleteBoardSequence={onCompleteBoardSequence}
      allowDebugRoundControls={allowDebugRoundControls}
      allowTestSkip={allowTestSkip}
      allowTimelineSeeking={allowTimelineSeeking}
      initialShowAntiPerkBeatbar={initialShowAntiPerkBeatbar}
      roadPalette={roadPalette}
      roundControl={roundControl}
      allowPausingDuringFinalCumRound={allowPausingDuringFinalCumRound}
      onRequestCum={onRequestCum}
      onOpenOptions={onOpenOptions}
      onOptionsActionsChange={onOptionsActionsChange}
      onDifficultyControlChange={onDifficultyControlChange}
      onPlaybackTelemetry={onPlaybackTelemetry}
    />
  );
}

describe("RoundVideoOverlay", () => {
  beforeEach(() => {
    mocks.db.getRoundLossCount.mockReset().mockResolvedValue(0);
    mocks.isGameDevelopmentMode.mockReturnValue(false);
    mocks.openGlobalHandyOverlay.mockClear();
    mocks.playAntiPerkBeatSound.mockClear();
    mocks.playableVideo.getVideoSrc.mockReset();
    mocks.playableVideo.getVideoSrc.mockImplementation((uri: string) => uri);
    mocks.playableVideo.ensurePlayableVideo.mockReset();
    mocks.playableVideo.ensurePlayableVideo.mockImplementation(async (uri: string) => uri);
    mocks.playableVideo.handleVideoError.mockReset();
    mocks.playableVideo.handleVideoError.mockResolvedValue(null);
    mocks.playableVideo.isLocalVideoUriForFallback.mockReset();
    mocks.playableVideo.isLocalVideoUriForFallback.mockReturnValue(true);
    mocks.handy.connectionKey = "";
    mocks.handy.appApiKey = "";
    mocks.handy.provider = "thehandy";
    mocks.handy.offsetMs = 0;
    mocks.handy.connected = false;
    mocks.handy.manuallyStopped = false;
    mocks.handy.sessionRevision = 0;
    mocks.handy.setSyncStatus.mockClear();
    mocks.handy.toggleManualStop.mockReset();
    mocks.handy.toggleManualStop.mockResolvedValue("unavailable");
    mocks.handy.reconnect.mockReset();
    mocks.handy.reconnect.mockResolvedValue(true);
    mocks.handy.disconnect.mockReset();
    mocks.handy.disconnect.mockResolvedValue(undefined);
    mocks.handy.setResourceOffsetOverride.mockReset();
    mocks.handy.adjustOffset.mockReset();
    mocks.handy.adjustOffset.mockImplementation(async (deltaMs: number) => deltaMs);
    mocks.handy.resetOffset.mockReset();
    mocks.handy.resetOffset.mockImplementation(async () => undefined);
    mocks.db.updateResourceFunscriptOffset.mockReset();
    mocks.db.updateResourceFunscriptOffset.mockResolvedValue({
      resourceId: "resource-1",
      funscriptOffsetMs: 0,
    });
    mocks.db.updateDifficulty.mockReset();
    mocks.db.updateDifficulty.mockImplementation(async ({ id, difficulty }) => ({
      id,
      difficulty,
    }));
    mocks.showToast.mockReset();
    mocks.recordVideoEvent.mockReset();
    mocks.playback.getFunscriptPositionAtMs.mockReset();
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(null);
    mocks.playback.loadFunscriptTimeline.mockReset();
    mocks.playback.loadFunscriptTimeline.mockResolvedValue(null);
    mocks.db.convertFunscriptToHardMode.mockClear();
    mocks.db.revertHardModeFunscript.mockClear();
    mocks.db.getHardModeFunscriptStatus.mockReset();
    mocks.db.getHardModeFunscriptStatus.mockResolvedValue({ converted: false });
    mocks.db.invertFunscript.mockReset();
    mocks.db.invertFunscript.mockResolvedValue({
      roundId: "round-1",
      heroId: null,
      scope: "round" as const,
      invertFunscript: true,
      updatedResources: 1,
    });
    mocks.sfwMode = false;
    vi.mocked(booru.getCachedBooruMedia).mockClear();
    vi.mocked(booru.getCachedBooruMediaForDisplay).mockClear();
    vi.mocked(booru.refreshBooruMediaCache).mockClear();
    vi.mocked(handyRuntime.createHapticsSession).mockClear();
    vi.mocked(handyRuntime.disconnectHapticsSession).mockClear();
    vi.mocked(handyRuntime.pauseHapticsPlayback).mockClear();
    vi.mocked(handyRuntime.preloadHapticsScript).mockClear();
    vi.mocked(handyRuntime.resumeHapticsPlayback).mockClear();
    vi.mocked(handyRuntime.sendHapticsSync).mockClear();
    vi.mocked(handyRuntime.stopHapticsPlayback).mockClear();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  });

  afterEach(() => {
    cleanup();
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("exposes and persists the displayed round difficulty for the options menu", async () => {
    let difficultyControl: RoundOverlayDifficultyControl | null = null;
    const onDifficultyControlChange = vi.fn((control: RoundOverlayDifficultyControl | null) => {
      if (control) difficultyControl = control;
    });

    renderOverlay({
      activeRound: createActiveRound(),
      installedRounds: [createInstalledRound("round-1", null, { difficulty: 2 })],
      onDifficultyControlChange,
    });

    await waitFor(() => expect(difficultyControl?.difficulty).toBe(2));
    act(() => difficultyControl?.onChange(4));

    await waitFor(() => {
      expect(mocks.db.updateDifficulty).toHaveBeenCalledWith({ id: "round-1", difficulty: 4 });
      expect(difficultyControl?.difficulty).toBe(4);
    });
  });

  it("shows a compact lower-left playback timer during normal playback", async () => {
    renderOverlay();

    expect((await screen.findByTestId("round-playback-timer")).textContent).toContain(
      "0:00 / 0:00"
    );
    expect(screen.queryByText("Segment: Main")).toBeNull();
    expect(mocks.db.getRoundLossCount).not.toHaveBeenCalled();
  });

  it("emits cumulative gameplay playback telemetry", async () => {
    const onPlaybackTelemetry = vi.fn();
    const view = renderOverlay({ onPlaybackTelemetry });
    const video = view.container.querySelector("video");
    expect(video).toBeTruthy();
    const time = primeVideoElement(video!, { duration: 30 });

    fireEvent.playing(video!);
    time.value = 0.5;
    fireEvent.timeUpdate(video!);
    fireEvent.ended(video!);

    await waitFor(() => {
      expect(onPlaybackTelemetry).toHaveBeenCalledWith(
        expect.objectContaining({
          roundId: "round-1",
          status: "completed",
          scheduledDurationMs: 30000,
          watchedDurationMs: 500,
        })
      );
    });
  });

  it("does not warn when play is aborted during a source transition", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValueOnce(
      new DOMException("The play() request was interrupted by a new load request.", "AbortError")
    );

    renderOverlay();

    await waitFor(() => {
      expect(warnSpy).not.toHaveBeenCalledWith("Video autoplay failed", expect.anything());
    });
  });

  it("retries muted when autoplay with sound is blocked and restores audio on interaction", async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValueOnce(new DOMException("Playback blocked", "NotAllowedError"))
      .mockResolvedValue(undefined);

    const { container } = renderOverlay();
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(2);
    });
    expect(video?.muted).toBe(true);

    fireEvent.pointerDown(window);

    await waitFor(() => {
      expect(video?.muted).toBe(false);
      expect(playSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    });
  });

  it("prefers persisted booru cache for display reads", async () => {
    vi.mocked(booru.getCachedBooruMediaForDisplay).mockResolvedValueOnce([
      {
        id: "cached-1",
        source: "rule34",
        url: "https://cdn.example.com/cached-1.gif",
        previewUrl: "https://cdn.example.com/cached-1.jpg",
      },
    ]);

    renderOverlay({ activeRound: null, boardSequence: "milker" });

    await waitFor(() => {
      expect(vi.mocked(booru.getCachedBooruMediaForDisplay)).toHaveBeenCalledWith(
        "animated gif webm",
        18
      );
    });
    await waitFor(() => {
      expect(vi.mocked(booru.refreshBooruMediaCache)).toHaveBeenCalledWith("animated gif webm", 18);
    });
  });

  it("does not re-read persisted booru cache on rerender with the same prompt", async () => {
    vi.mocked(booru.getCachedBooruMediaForDisplay).mockResolvedValue([
      {
        id: "cached-1",
        source: "rule34",
        url: "https://cdn.example.com/cached-1.gif",
        previewUrl: "https://cdn.example.com/cached-1.jpg",
      },
    ]);

    const installedRounds = [createInstalledRound()];
    const view = renderOverlay({ activeRound: null, boardSequence: "milker", installedRounds });
    await waitFor(() => {
      expect(vi.mocked(booru.getCachedBooruMediaForDisplay)).toHaveBeenCalledTimes(1);
    });

    view.rerender(
      <RoundVideoOverlay
        activeRound={null}
        installedRounds={installedRounds}
        currentPlayer={undefined}
        intermediaryProbability={0}
        boardSequence="milker"
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    expect(vi.mocked(booru.getCachedBooruMediaForDisplay)).toHaveBeenCalledTimes(1);
  });

  it("can transition from no active round to an active round without changing hook order", async () => {
    const view = renderOverlay({ activeRound: null });

    expect(screen.queryByTestId("round-playback-timer")).toBeNull();

    view.rerender(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    expect((await screen.findByTestId("round-playback-timer")).textContent).toContain(
      "0:00 / 0:00"
    );
  });

  it("reveals blocked round video only after confirmation and resets for the next round", async () => {
    mocks.sfwMode = true;

    const view = renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [createInstalledRound("round-1")],
    });

    expect(screen.getByText("Safe Mode Enabled")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Show Video Once" })).not.toBeNull();
    expect(view.container.querySelector('video[src="/video.mp4"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show Video Once" }));
    expect(screen.getByRole("dialog")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));

    await waitFor(() => {
      expect(view.container.querySelector('video[src="/video.mp4"]')).not.toBeNull();
    });

    view.rerender(
      <RoundVideoOverlay
        activeRound={createActiveRound("round-2")}
        installedRounds={[createInstalledRound("round-2")]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    expect(screen.getByText("Safe Mode Enabled")).not.toBeNull();
    expect(view.container.querySelector('video[src="/video.mp4"]')).toBeNull();
  });

  it("shows proceed and close actions in the cum round dialog", async () => {
    const onFinishRound = vi.fn();
    const onClose = vi.fn();
    const view = render(
      <RoundVideoOverlay
        activeRound={{ ...createActiveRound(), phaseKind: "cum" }}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={onFinishRound}
        onClose={onClose}
        cumRequestSignal={0}
        showCumRoundOutcomeMenuOnCumRequest
      />
    );

    view.rerender(
      <RoundVideoOverlay
        activeRound={{ ...createActiveRound(), phaseKind: "cum" }}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={onFinishRound}
        onClose={onClose}
        cumRequestSignal={1}
        showCumRoundOutcomeMenuOnCumRequest
      />
    );

    const proceedButton = await screen.findByRole("button", { name: "Proceed round" });
    const closeButton = screen.getByRole("button", { name: "Close" });

    expect(proceedButton).not.toBeNull();
    expect(closeButton).not.toBeNull();

    proceedButton.click();

    await waitFor(() => {
      expect(onFinishRound).toHaveBeenCalledWith({
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
      });
    });

    cleanup();

    const secondView = render(
      <RoundVideoOverlay
        activeRound={{ ...createActiveRound(), phaseKind: "cum" }}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        onClose={onClose}
        cumRequestSignal={0}
        showCumRoundOutcomeMenuOnCumRequest
      />
    );

    secondView.rerender(
      <RoundVideoOverlay
        activeRound={{ ...createActiveRound(), phaseKind: "cum" }}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        onClose={onClose}
        cumRequestSignal={1}
        showCumRoundOutcomeMenuOnCumRequest
      />
    );

    (await screen.findByRole("button", { name: "Close" })).click();

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("dismisses a report-opened Cum Point outcome dialog on Cancel without recording an outcome", async () => {
    const onFinishRound = vi.fn();
    const props = cumPointProps("round-1", onFinishRound);
    const view = render(<RoundVideoOverlay {...props} cumRequestSignal={0} />);
    view.rerender(<RoundVideoOverlay {...props} cumRequestSignal={1} />);

    const cancel = await screen.findByRole("button", { name: "Cancel" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    // Named, modal, and focus starts on Cancel (no answer pre-selected).
    expect(screen.getByRole("alertdialog", { name: /as instructed/ })).toBeTruthy();
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });
    expect(onFinishRound).not.toHaveBeenCalled();
  });

  function cumPointProps(
    roundId: string,
    onFinishRound = vi.fn(),
    funscriptUri: string | null = null
  ) {
    return {
      activeRound: {
        ...createActiveRound(roundId),
        fieldId: `field-${roundId}`,
        phaseKind: "cumPoint" as const,
      },
      installedRounds: [createInstalledRound(roundId, funscriptUri)],
      currentPlayer: undefined,
      intermediaryProbability: 0,
      booruSearchPrompt: "animated gif webm",
      intermediaryLoadingDurationSec: 10,
      intermediaryReturnPauseSec: 4,
      onFinishRound,
      showCumRoundOutcomeMenuOnCumRequest: true,
    };
  }

  // Connected device: the round is synced, then a report suspends sync.
  async function renderSyncedCumPoint(roundId = "round-1") {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 0, pos: 10 }] });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const props = cumPointProps(roundId, vi.fn(), "/script.funscript");
    const view = render(<RoundVideoOverlay {...props} cumRequestSignal={0} />);
    const video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(handyRuntime.sendHapticsSync).toHaveBeenCalled());
    let signal = 0;
    const report = async () => {
      signal += 1;
      view.rerender(<RoundVideoOverlay {...props} cumRequestSignal={signal} />);
      return screen.findByRole("button", { name: "Cancel" });
    };
    return { view, video, report };
  }

  it("suspends a connected device on report and resumes sync on Cancel without freezing", async () => {
    const { report } = await renderSyncedCumPoint();

    fireEvent.click(await report());
    expect(handyRuntime.stopHapticsPlayback).toHaveBeenCalled();
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;

    // Cancel lifted the suspension: the normal sync path pushes again (no deadlock behind
    // "Waiting for TheHandy sync").
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBeGreaterThan(syncCount);
    });
    expect(screen.queryByText("TheHandy stopped manually.")).toBeNull();
  });

  it("resumes sync after report → cancel → report → cancel", async () => {
    const { report } = await renderSyncedCumPoint();

    fireEvent.click(await report());
    fireEvent.click(await report());
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBeGreaterThan(syncCount);
    });
  });

  it("keeps a manually stopped device stopped when a report is cancelled", async () => {
    const { report } = await renderSyncedCumPoint();
    // The player force-stops TheHandy, then reports and cancels.
    mocks.handy.manuallyStopped = true;
    const view2 = await report();
    fireEvent.click(view2);
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBe(syncCount);
  });

  it("shows a neutral Paused device status while a report is pending", async () => {
    const { report } = await renderSyncedCumPoint();
    await report();
    expect(screen.getAllByText("Paused").length).toBeGreaterThan(0);
    expect(screen.queryByText("Syncing")).toBeNull();
  });

  it("does not carry a resolved report into the next round", async () => {
    const { view, report } = await renderSyncedCumPoint("round-1");
    await report();
    fireEvent.click(await screen.findByRole("button", { name: /Came as told/i }));

    // Next round in the same overlay instance: sync runs normally, no lingering suspension.
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    const next = cumPointProps("round-2", vi.fn(), "/script.funscript");
    view.rerender(<RoundVideoOverlay {...next} cumRequestSignal={1} />);
    const video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBeGreaterThan(syncCount);
    });
  });

  // Normal round with a connected device and a 1s paid pause; the board confirmation path
  // (report → onRequestCum, cancel → resumeAfterReportSignal).
  async function renderSyncedNormalRoundWithPause() {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 0, pos: 10 }] });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const onFinishRound = vi.fn();
    const base = {
      activeRound: createActiveRound("round-1"),
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
      currentPlayer: undefined,
      intermediaryProbability: 0,
      booruSearchPrompt: "animated gif webm",
      intermediaryLoadingDurationSec: 10,
      intermediaryReturnPauseSec: 4,
      onFinishRound,
      onRequestCum: vi.fn(),
      deferManualLossAnnotation: true,
      roundControl: {
        pauseCharges: 1,
        skipCharges: 0,
        pauseDurationMs: 1000,
        onUsePause: vi.fn(),
        onUseSkip: vi.fn(),
      },
    };
    let signals = { cumRequestSignal: 0, resumeAfterReportSignal: 0 };
    const view = render(<RoundVideoOverlay {...base} {...signals} />);
    const video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 2 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(handyRuntime.sendHapticsSync).toHaveBeenCalled());
    const rerender = () => view.rerender(<RoundVideoOverlay {...base} {...signals} />);
    return {
      onFinishRound,
      pause: () => fireEvent.click(screen.getByRole("button", { name: "Pause 1" })),
      report: () => {
        signals = { ...signals, cumRequestSignal: signals.cumRequestSignal + 1 };
        rerender();
      },
      cancel: () => {
        signals = { ...signals, resumeAfterReportSignal: signals.resumeAfterReportSignal + 1 };
        rerender();
      },
    };
  }

  it("does not cut a paid pause short when a report is cancelled before it expires", async () => {
    const dock = await renderSyncedNormalRoundWithPause();
    dock.pause();
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    playSpy.mockClear();

    dock.report();
    dock.cancel();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    // Still inside the 1s pause: the video must not have been restarted.
    expect(playSpy).not.toHaveBeenCalled();

    // The pause timer expires and playback continues with the current state.
    await waitFor(() => expect(playSpy).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("keeps the pause until expiry while a report stays open, without recording an outcome", async () => {
    const dock = await renderSyncedNormalRoundWithPause();
    dock.pause();
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    playSpy.mockClear();
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;

    dock.report();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(playSpy).not.toHaveBeenCalled();

    await waitFor(() => expect(playSpy).toHaveBeenCalled(), { timeout: 2000 });
    // The report is still pending: the device stays suspended and nothing is recorded.
    expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBe(syncCount);
    expect(dock.onFinishRound).not.toHaveBeenCalled();
  });

  it("discards a device sync that was in flight when the report was made", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 0, pos: 10 }] });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    let resolveSession: (session: handyRuntime.AnyHapticsSession) => void = () => undefined;
    vi.mocked(handyRuntime.createHapticsSession).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        })
    );
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const props = cumPointProps("round-1", vi.fn(), "/script.funscript");
    const view = render(<RoundVideoOverlay {...props} cumRequestSignal={0} />);
    const video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(handyRuntime.createHapticsSession).toHaveBeenCalled());

    // Report while the session/sync is still pending, then let it complete.
    view.rerender(<RoundVideoOverlay {...props} cumRequestSignal={1} />);
    await screen.findByRole("button", { name: "Cancel" });
    await act(async () => {
      resolveSession(createAnyHapticsSession());
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(handyRuntime.sendHapticsSync).not.toHaveBeenCalled();
    expect(mocks.handy.setSyncStatus).not.toHaveBeenCalledWith({ synced: true, error: null });
  });

  it("keeps the device suspended when the next round starts under an open report", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 0, pos: 10 }] });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const base = (roundId: string) => ({
      activeRound: { ...createActiveRound(roundId), fieldId: `field-${roundId}` },
      installedRounds: [createInstalledRound(roundId, "/script.funscript")],
      currentPlayer: undefined,
      intermediaryProbability: 0,
      booruSearchPrompt: "animated gif webm",
      intermediaryLoadingDurationSec: 10,
      intermediaryReturnPauseSec: 4,
      onFinishRound: vi.fn(),
      onRequestCum: vi.fn(),
      deferManualLossAnnotation: true,
    });
    const view = render(
      <RoundVideoOverlay {...base("round-1")} cumRequestSignal={0} resumeAfterReportSignal={0} />
    );
    let video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(handyRuntime.sendHapticsSync).toHaveBeenCalled());

    // Report (board confirmation stays open), then the round ends and the next one starts.
    view.rerender(
      <RoundVideoOverlay {...base("round-1")} cumRequestSignal={1} resumeAfterReportSignal={0} />
    );
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    view.rerender(
      <RoundVideoOverlay {...base("round-2")} cumRequestSignal={1} resumeAfterReportSignal={0} />
    );
    video = view.container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBe(syncCount);

    // Only Cancel lifts the suspension.
    view.rerender(
      <RoundVideoOverlay {...base("round-2")} cumRequestSignal={1} resumeAfterReportSignal={1} />
    );
    await waitFor(() =>
      expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBeGreaterThan(syncCount)
    );
  });

  function openMore() {
    const more = screen.getByRole("button", { name: "More" });
    if (more.getAttribute("aria-expanded") !== "true") fireEvent.click(more);
    return more;
  }

  it("keeps primary controls visible and collapses More with Escape or a click outside", () => {
    const { container } = renderOverlay({
      onOpenOptions: vi.fn(),
      onRequestCum: vi.fn(),
      roundControl: { pauseCharges: 2, skipCharges: 1, onUsePause: vi.fn(), onUseSkip: vi.fn() },
    });
    for (const name of ["Pause 2", "Skip 1", "Cum (C)", "Haptics Menu", "More"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: "Options" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resync (R)" })).toBeNull();
    const more = openMore();
    const panel = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(panel.hasAttribute("inert")).toBe(false);
    screen.getByRole("button", { name: "Options" }).focus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.activeElement).toBe(more);
    expect(panel.hasAttribute("inert")).toBe(true);
    openMore();
    fireEvent.pointerDown(container.querySelector("video")!);
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not let Resync bypass a paid pause", async () => {
    const dock = await renderSyncedNormalRoundWithPause();
    dock.pause();
    openMore();
    const resync = screen.getByRole("button", { name: "Resync (R)" }) as HTMLButtonElement;
    expect(resync.disabled).toBe(true);

    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    fireEvent.keyDown(window, { key: "r" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBe(syncCount);
    expect(screen.getAllByText("Resync is available when the pause ends.").length).toBeGreaterThan(
      0
    );
  });

  it("shows overflow caps alongside remaining charges", () => {
    renderOverlay({
      roundControl: {
        pauseCharges: 3,
        skipCharges: 0,
        limits: { pauses: 4, skips: 1 },
        onUsePause: vi.fn(),
        onUseSkip: vi.fn(),
      },
    });
    expect(screen.getByRole("button", { name: "Pause 3/4" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip 0/1" })).toBeTruthy();
  });

  it("only reveals the faded toolbar on the first click instead of spending a skip", async () => {
    vi.useFakeTimers();
    const onUseSkip = vi.fn();
    renderOverlay({
      roundControl: { pauseCharges: 0, skipCharges: 2, onUsePause: vi.fn(), onUseSkip },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    const skip = screen.getByRole("button", { name: "Skip 2", hidden: true });
    expect(skip.closest("[inert]")).not.toBeNull();

    // Click where the Skip button used to be: the toolbar comes back, nothing is spent.
    fireEvent.click(skip);
    expect(onUseSkip).not.toHaveBeenCalled();
    expect(skip.closest("[inert]")).toBeNull();

    // A deliberate click on the now-visible toolbar works as usual.
    fireEvent.click(screen.getByRole("button", { name: "Skip 2" }));
    expect(onUseSkip).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("ignores a second Pause press during a running paid pause", async () => {
    const onUsePause = vi.fn();
    renderOverlay({
      roundControl: {
        pauseCharges: 2,
        skipCharges: 0,
        pauseDurationMs: 2000,
        onUsePause,
        onUseSkip: vi.fn(),
      },
    });
    const pause = await screen.findByRole("button", { name: "Pause 2" });
    fireEvent.click(pause);
    expect(onUsePause).toHaveBeenCalledTimes(1);

    // Disabled, showing the remaining time; pressing again spends nothing.
    const running = await screen.findByRole("button", { name: /Paused · [12]s/ });
    expect((running as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(running);
    expect(onUsePause).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/Manual pause active \(2s\)/).length).toBeGreaterThan(0);
  });

  function renderPausableRound(onUsePause = vi.fn()) {
    return render(
      <ControllerProvider>
        <RoundVideoOverlay
          activeRound={createActiveRound()}
          installedRounds={[createInstalledRound()]}
          currentPlayer={undefined}
          intermediaryProbability={0}
          booruSearchPrompt="animated gif webm"
          intermediaryLoadingDurationSec={10}
          intermediaryReturnPauseSec={4}
          onFinishRound={vi.fn()}
          roundControl={{
            pauseCharges: 2,
            skipCharges: 0,
            pauseDurationMs: 30_000,
            onUsePause,
            onUseSkip: vi.fn(),
          }}
        />
      </ControllerProvider>
    );
  }

  it("handles controller Back inside More and returns focus to the main row", () => {
    renderPausableRound();
    const more = openMore();
    screen.getByRole("button", { name: "Bar Auto" }).focus();
    // Backspace maps to the controller's secondary action.
    fireEvent.keyDown(window, { key: "Backspace" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more);
  });

  it("wakes the hidden toolbar on controller Y without spending a pause", async () => {
    vi.useFakeTimers();
    const onUsePause = vi.fn();
    renderPausableRound(onUsePause);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    const pause = screen.getByRole("button", { name: "Pause 2", hidden: true });
    expect(pause.closest("[inert]")).not.toBeNull();

    // Keyboard C maps to the controller's Y here (no board): first press only wakes.
    fireEvent.keyDown(window, { key: "c" });
    expect(onUsePause).not.toHaveBeenCalled();
    expect(pause.closest("[inert]")).toBeNull();

    fireEvent.keyDown(window, { key: "c" });
    expect(onUsePause).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("wakes the toolbar with Tab from outside the overlay and focuses its first control", async () => {
    vi.useFakeTimers();
    renderPausableRound();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    const pause = screen.getByRole("button", { name: "Pause 2", hidden: true });
    const toolbar = pause.closest("[data-fades-with-ui]") as HTMLElement;
    expect(toolbar.hasAttribute("inert")).toBe(true);

    document.body.focus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(toolbar.hasAttribute("inert")).toBe(false);
    expect(toolbar.contains(document.activeElement)).toBe(true);

    // Keyboard focus inside the toolbar keeps it visible.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(toolbar.hasAttribute("inert")).toBe(false);
    vi.useRealTimers();
  });

  it("keeps the toolbar (and its pause countdown) visible during a paid pause", async () => {
    vi.useFakeTimers();
    renderPausableRound();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.click(screen.getByRole("button", { name: "Pause 2" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const running = screen.getByRole("button", { name: /Paused · \d+s/ });
    expect(running.closest("[inert]")).toBeNull();
    vi.useRealTimers();
  });

  it("does not route Tab to the toolbar behind an open Haptics Controls dialog", async () => {
    vi.useFakeTimers();
    renderPausableRound();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    const toolbar = screen
      .getByRole("button", { name: "Pause 2", hidden: true })
      .closest("[data-fades-with-ui]") as HTMLElement;
    const hapticsDialog = document.createElement("section");
    hapticsDialog.setAttribute("aria-modal", "true");
    document.body.appendChild(hapticsDialog);
    document.body.dataset.hapticsControlsOpen = "true";
    try {
      const event = new KeyboardEvent("keydown", { key: "Tab", cancelable: true, bubbles: true });
      document.body.dispatchEvent(event);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(toolbar.hasAttribute("inert")).toBe(true);
      expect(toolbar.contains(document.activeElement)).toBe(false);
    } finally {
      hapticsDialog.remove();
      delete document.body.dataset.hapticsControlsOpen;
      vi.useRealTimers();
    }
  });

  it("does not pin the toolbar when a button merely holds mouse focus", async () => {
    vi.useFakeTimers();
    renderPausableRound();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const toolbar = screen
      .getByRole("button", { name: "Pause 2" })
      .closest("[data-fades-with-ui]") as HTMLElement;
    const button = toolbar.querySelector("button:not([disabled])") as HTMLButtonElement;
    // Mouse click: pointer modality, focus stays on the button.
    fireEvent.pointerDown(button);
    fireEvent.mouseDown(button);
    button.focus();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(toolbar.hasAttribute("inert")).toBe(true);
    vi.useRealTimers();
  });

  it("allows gameplay video audio to play through the round player", async () => {
    const { container } = renderOverlay();

    const mainVideo = container.querySelector("video");
    expect(mainVideo).not.toBeNull();
    expect(mainVideo?.muted).toBe(false);
    expect(mainVideo?.defaultMuted).toBe(false);
    expect(mainVideo?.volume).toBe(1);
  });

  it("hides gameplay-only controls during preview playback with Close beside Haptics Menu", () => {
    const onClose = vi.fn();
    render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        showCloseButton
        onClose={onClose}
      />
    );

    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getByRole("button", { name: "Haptics Menu" }).nextElementSibling).toBe(close);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);

    openMore();
    expect(screen.getByRole("button", { name: "Close" })).toBe(close);
    expect(screen.queryByRole("button", { name: /Pause/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Skip/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Options" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cum/i })).toBeNull();
  });

  it("does not keep the remote loading spinner when the resolved main src is local", async () => {
    mocks.playableVideo.getVideoSrc.mockReturnValue("file:///tmp/cached-website.mp4");

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[
          createInstalledRound("round-1", null, {
            videoUri: "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch%3Fv%3D1",
          }),
        ]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        showCloseButton
        onClose={vi.fn()}
      />
    );

    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.loadStart(video as HTMLVideoElement);

    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("plays a cached round while Chromium is still selecting its source", async () => {
    const uri = "app://media/%2Fvideos%2Fclip.mp4";
    const networkState = vi
      .spyOn(HTMLMediaElement.prototype, "networkState", "get")
      .mockReturnValue(HTMLMediaElement.NETWORK_NO_SOURCE);
    onTestFinished(() => networkState.mockRestore());
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", null, { videoUri: uri, durationMs: 90000 })],
    });
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(video.currentSrc).toBe("");
    expect(video.src).toBe(uri + "?readAhead=1&durationMs=90000");
    await waitFor(() => expect(video.play).toHaveBeenCalled());
    expect(mocks.playableVideo.handleVideoError).not.toHaveBeenCalled();

    fireEvent.error(video);
    await waitFor(() => expect(mocks.playableVideo.handleVideoError).toHaveBeenCalledWith(uri));
  });

  it("shows a close button when local main media fails to load", async () => {
    const { container } = renderOverlay();
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);

    expect(await screen.findByText("Local media file not found")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Close/ })).not.toBeNull();
  });

  it.each([
    ["100:1", "Local video playback failed"],
    [null, "Local media file not found"],
  ])(
    "distinguishes an existing file from a missing one after fallback fails (%s)",
    async (fileKey, message) => {
      const uri = "app://media/%2Fvideos%2Fclip.mp4";
      const { container } = renderOverlay({
        installedRounds: [createInstalledRound("round-1", null, { videoUri: uri })],
      });
      const video = container.querySelector("video") as HTMLVideoElement;
      await waitFor(() => expect(mediaHealthMocks.getSkipRanges).toHaveBeenCalledWith(uri));
      mediaHealthMocks.getSkipRanges.mockResolvedValueOnce({ ranges: [], fileKey });
      Object.defineProperty(video, "currentSrc", {
        configurable: true,
        value: uri + "?transcode=1",
      });
      fireEvent.error(video);
      expect(await screen.findByText(message)).not.toBeNull();
    }
  );

  it("does not show missing local media when the main video fallback resolves", async () => {
    mocks.playableVideo.handleVideoError.mockResolvedValue("file:///tmp/fallback-main.mp4");

    const { container } = renderOverlay();
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);

    await waitFor(() => {
      expect(mocks.playableVideo.handleVideoError).toHaveBeenCalledWith("/video.mp4");
    });
    expect(screen.queryByText("Local media file not found")).toBeNull();
  });

  // An installed round may also keep a plain file:// path.
  it.each(["app://media/%2Fvideos%2Fdamaged.mp4", "file:///videos/damaged.mp4"])(
    "skips past a damaged spot in a local file instead of ending the round (%s)",
    async (LOCAL_URI) => {
      mediaHealthMocks.reportPlaybackDamage.mockClear();

      const { container } = render(
        <RoundVideoOverlay
          activeRound={createActiveRound()}
          installedRounds={[
            createInstalledRound("round-1", null, { videoUri: LOCAL_URI, endTime: 120_000 }),
          ]}
          currentPlayer={undefined}
          intermediaryProbability={0}
          booruSearchPrompt="animated gif webm"
          intermediaryLoadingDurationSec={10}
          intermediaryReturnPauseSec={4}
          onFinishRound={vi.fn()}
        />
      );
      const video = container.querySelector("video") as HTMLVideoElement;
      const load = vi.fn();
      video.load = load;
      Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
      Object.defineProperty(video, "duration", { configurable: true, value: 120 });

      // The saved damage (none here) and its file key arrive before playback gets this far.
      await waitFor(() => expect(mediaHealthMocks.getSkipRanges).toHaveBeenCalledWith(LOCAL_URI));
      await act(async () => {});
      fireEvent.loadedData(video);
      load.mockClear();
      Object.defineProperty(video, "currentTime", {
        configurable: true,
        writable: true,
        value: 34.9,
      });
      Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });
      fireEvent.error(video);

      expect(load).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(mocks.showToast).toHaveBeenCalledWith(
          "Skipped damaged parts of the video file at 0:34",
          "error"
        );
      });
      expect(screen.queryByText("Local media file not found")).toBeNull();
      expect(screen.queryByText("This video file is damaged and can\u2019t be played")).toBeNull();
      expect(mocks.playableVideo.handleVideoError).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledWith(
          LOCAL_URI,
          { startSec: 34.9, endSec: 35.9 },
          "100:1"
        );
      });

      // The reload fails again before it even loaded: retried further on, but nothing it never
      // reached is remembered as damage.
      fireEvent.error(video);
      expect(load).toHaveBeenCalledTimes(2);
      await act(async () => {});
      expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledTimes(1);

      // Nor when it has its metadata but has not started seeking to its target yet.
      Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
      video.currentTime = 0;
      fireEvent.error(video);
      expect(load).toHaveBeenCalledTimes(3);
      await act(async () => {});
      expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledTimes(1);

      // The next reload lands further on: everything skipped up to there is remembered.
      video.currentTime = 41.9;
      fireEvent.seeked(video);
      await waitFor(() => {
        expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenLastCalledWith(
          LOCAL_URI,
          { startSec: 35.9, endSec: 41.9 },
          "100:1"
        );
      });
    }
  );

  it.each(["app://media/%2Fvideos%2Fdamaged.mp4", "file:///videos/damaged.mp4"])(
    "remembers what failed reloads skipped when the next one fails at its target (%s)",
    async (LOCAL_URI) => {
      mediaHealthMocks.reportPlaybackDamage.mockClear();

      const { container } = render(
        <RoundVideoOverlay
          activeRound={createActiveRound()}
          installedRounds={[
            createInstalledRound("round-1", null, { videoUri: LOCAL_URI, endTime: 120_000 }),
          ]}
          currentPlayer={undefined}
          intermediaryProbability={0}
          booruSearchPrompt="animated gif webm"
          intermediaryLoadingDurationSec={10}
          intermediaryReturnPauseSec={4}
          onFinishRound={vi.fn()}
        />
      );
      const video = container.querySelector("video") as HTMLVideoElement;
      const load = vi.fn();
      video.load = load;
      Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
      Object.defineProperty(video, "duration", { configurable: true, value: 120 });

      // The saved damage (none here) and its file key arrive before playback gets this far.
      await waitFor(() => expect(mediaHealthMocks.getSkipRanges).toHaveBeenCalledWith(LOCAL_URI));
      await act(async () => {});
      fireEvent.loadedData(video);
      load.mockClear();
      Object.defineProperty(video, "currentTime", {
        configurable: true,
        writable: true,
        value: 34.9,
      });
      Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });
      fireEvent.error(video);

      expect(load).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(mocks.showToast).toHaveBeenCalledWith(
          "Skipped damaged parts of the video file at 0:34",
          "error"
        );
      });
      expect(screen.queryByText("Local media file not found")).toBeNull();
      expect(screen.queryByText("This video file is damaged and can\u2019t be played")).toBeNull();
      expect(mocks.playableVideo.handleVideoError).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledWith(
          LOCAL_URI,
          { startSec: 34.9, endSec: 35.9 },
          "100:1"
        );
      });

      // The reload fails again before it even loaded: retried further on, but nothing it never
      // reached is remembered as damage.
      fireEvent.error(video);
      expect(load).toHaveBeenCalledTimes(2);
      await act(async () => {});
      expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledTimes(1);

      // Nor when it has its metadata but has not started seeking to its target yet.
      Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
      video.currentTime = 0;
      fireEvent.error(video);
      expect(load).toHaveBeenCalledTimes(3);
      await act(async () => {});
      expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledTimes(1);

      // The next reload gets to its target and fails right there, before it finished
      // seeking: the stretch the failed reloads skipped is remembered all the same.
      video.currentTime = 41.9;
      fireEvent.error(video);
      expect(load).toHaveBeenCalledTimes(4);
      await waitFor(() => {
        expect(mediaHealthMocks.reportPlaybackDamage).toHaveBeenCalledWith(
          LOCAL_URI,
          { startSec: 35.9, endSec: 41.9 },
          "100:1"
        );
      });
    }
  );

  it("jumps past a damaged opening once the known damage arrives", async () => {
    const LOCAL_URI = "app://media/%2Fvideos%2Fbroken-start.mp4";
    let resolveRanges: (value: {
      ranges: Array<{ startSec: number; endSec: number }>;
      fileKey: string | null;
    }) => void = () => {};
    const pendingRanges = new Promise<{
      ranges: Array<{ startSec: number; endSec: number }>;
      fileKey: string | null;
    }>((resolve) => (resolveRanges = resolve));
    mediaHealthMocks.getSkipRanges.mockImplementation(() => pendingRanges);
    onTestFinished(() => {
      mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
        ranges: [],
        fileKey: "100:1",
      }));
    });

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[
          createInstalledRound("round-1", null, { videoUri: LOCAL_URI, endTime: 120_000 }),
        ]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );
    const video = container.querySelector("video") as HTMLVideoElement;
    const load = vi.fn();
    video.load = load;
    Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });

    // Fails before a single frame, while the saved damage is still loading.
    load.mockClear();
    fireEvent.error(video);
    expect(load).not.toHaveBeenCalled();
    resolveRanges({ ranges: [{ startSec: 0, endSec: 4 }], fileKey: "100:1" });

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith(
        "Skipped damaged parts of the video file at 0:00",
        "error"
      );
    });
    expect(load).toHaveBeenCalled();
    expect(mocks.playableVideo.handleVideoError).not.toHaveBeenCalled();
    expect(screen.queryByText("This video file is damaged and can\u2019t be played")).toBeNull();
  });

  it("leaves a source that recovered alone when late damage info arrives", async () => {
    const LOCAL_URI = "app://media/%2Fvideos%2Fbroken-start-recovered.mp4";
    let resolveRanges: (value: {
      ranges: Array<{ startSec: number; endSec: number }>;
      fileKey: string | null;
    }) => void = () => {};
    const pendingRanges = new Promise<{
      ranges: Array<{ startSec: number; endSec: number }>;
      fileKey: string | null;
    }>((resolve) => (resolveRanges = resolve));
    mediaHealthMocks.getSkipRanges.mockImplementation(() => pendingRanges);
    onTestFinished(() => {
      mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
        ranges: [],
        fileKey: "100:1",
      }));
    });

    mediaHealthMocks.reportPlaybackDamage.mockClear();
    mocks.showToast.mockClear();

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[
          createInstalledRound("round-1", null, { videoUri: LOCAL_URI, endTime: 120_000 }),
        ]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });

    fireEvent.error(video);
    // Meanwhile the player moved on, e.g. to a working conversion of the file.
    Object.defineProperty(video, "error", { configurable: true, value: null });
    resolveRanges({ ranges: [{ startSec: 0, endSec: 4 }], fileKey: "100:1" });
    await act(async () => {
      await pendingRanges;
      await Promise.resolve();
    });

    expect(mediaHealthMocks.reportPlaybackDamage).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalledWith(
      "Skipped damaged parts of the video file at 0:00",
      "error"
    );
  });

  it("says a local file is damaged, not missing, when it cannot be decoded at all", async () => {
    const LOCAL_URI = "app://media/%2Fvideos%2Fbroken.mp4";
    mocks.playableVideo.handleVideoError.mockResolvedValue(null);

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound("round-1", null, { videoUri: LOCAL_URI })]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });

    // No frame ever played, so this is not a skippable spot: the transcode fallback runs.
    fireEvent.error(video);

    await waitFor(() => {
      expect(mocks.playableVideo.handleVideoError).toHaveBeenCalledWith(LOCAL_URI);
    });
    expect(
      await screen.findByText("This video file is damaged and can\u2019t be played")
    ).not.toBeNull();
  });

  it("shows the failure panel when a stream errors and the fallback is the same source", async () => {
    const STASH_URI = "https://stash.example.test/scene/42/stream";
    mocks.playableVideo.handleVideoError.mockResolvedValue(STASH_URI);

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound("round-1", null, { videoUri: STASH_URI })]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);

    expect(await screen.findByText("Stream playback failed")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Close/ })).not.toBeNull();
  });

  it("ends a remote stream that keeps buffering without progress", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const STASH_URI = "https://stash.example.test/scene/42/stream";

    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound("round-1", null, { videoUri: STASH_URI })]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.waiting(video as HTMLVideoElement);
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(screen.queryByText("Stream playback failed")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByText("Stream playback failed")).not.toBeNull();
  });

  it("fades menu shade overlays when the HUD hides", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();

    renderOverlay();

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("round-overlay-top-shade").className).toContain("opacity-100");

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByTestId("round-overlay-top-shade").className).toContain("opacity-0");
    expect(screen.getByTestId("round-overlay-bottom-shade").className).toContain("opacity-0");
  });

  it("keeps an opaque dark video fallback behind gameplay video", async () => {
    const { container } = renderOverlay();

    await screen.findByTestId("round-playback-timer");
    const videoStage = container.querySelector("video")?.parentElement;
    expect(videoStage?.className).toContain("bg-[#060410]");
  });

  it("records stalled video diagnostics only after the stall persists", async () => {
    vi.useFakeTimers();
    Object.defineProperty(window, "electronAPI", {
      configurable: true,
      value: { debug: { recordVideoEvent: mocks.recordVideoEvent } },
    });
    const { container } = renderOverlay();
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.stalled(video as HTMLVideoElement);
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(mocks.recordVideoEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "stalled" })
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(mocks.recordVideoEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "stalled", role: "main" })
    );
  });

  it("auto-finishes gameplay when main media is missing for 10 seconds", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const onFinishRound = vi.fn();
    const { container } = renderOverlay({ onFinishRound });
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);
    expect(screen.getByRole("button", { name: /Close/ })).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(9_999);
    });
    expect(onFinishRound).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    await Promise.resolve();

    expect(onFinishRound).toHaveBeenCalledTimes(1);
  });

  it("manual close cancels main media auto-finish", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const onFinishRound = vi.fn();
    const { container } = renderOverlay({ onFinishRound });
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);
    fireEvent.click(screen.getByRole("button", { name: /Close/ }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onFinishRound).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(onFinishRound).toHaveBeenCalledTimes(1);
  });

  it("auto-closes preview missing media through onClose", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const onClose = vi.fn();
    const onFinishRound = vi.fn();
    const { container } = render(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={onFinishRound}
        showCloseButton
        onClose={onClose}
      />
    );
    const video = container.querySelector("video");
    expect(video).not.toBeNull();

    fireEvent.error(video as HTMLVideoElement);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onFinishRound).not.toHaveBeenCalled();
  });

  it("manual close on missing interjection returns to the main video once", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const onFinishRound = vi.fn();
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound(), createIntermediaryRound()],
      allowDebugRoundControls: true,
      intermediaryLoadingDurationSec: 0,
      intermediaryReturnPauseSec: 0,
      onFinishRound,
    });
    const mainVideo = container.querySelector('video[src="/video.mp4"]');
    expect(mainVideo).not.toBeNull();
    primeVideoElement(mainVideo as HTMLVideoElement, { duration: 30, currentTime: 5 });

    openMore();
    fireEvent.click(screen.getByRole("button", { name: "Test Intermediary (I)" }));

    await act(async () => {
      await Promise.resolve();
    });
    const intermediaryVideo = container.querySelector('video[src="/intermediary.mp4"]');
    expect(intermediaryVideo).not.toBeNull();

    await act(async () => {
      fireEvent.error(intermediaryVideo as HTMLVideoElement);
    });
    fireEvent.click(screen.getByRole("button", { name: /Close/ }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('video[src="/intermediary.mp4"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(10_500);
    });
    expect(container.querySelector('video[src="/video.mp4"]')).not.toBeNull();
    expect(onFinishRound).not.toHaveBeenCalled();
  });

  it("does not end an interjection when its video fallback resolves", async () => {
    mocks.playableVideo.handleVideoError.mockResolvedValue("file:///tmp/fallback-intermediary.mp4");
    const onFinishRound = vi.fn();
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound(), createIntermediaryRound()],
      allowDebugRoundControls: true,
      intermediaryLoadingDurationSec: 0,
      intermediaryReturnPauseSec: 0,
      onFinishRound,
    });
    const mainVideo = container.querySelector('video[src="/video.mp4"]');
    expect(mainVideo).not.toBeNull();
    primeVideoElement(mainVideo as HTMLVideoElement, { duration: 30, currentTime: 5 });

    openMore();
    fireEvent.click(screen.getByRole("button", { name: "Test Intermediary (I)" }));

    await act(async () => {
      await Promise.resolve();
    });
    const intermediaryVideo = container.querySelector('video[src="/intermediary.mp4"]');
    expect(intermediaryVideo).not.toBeNull();

    fireEvent.error(intermediaryVideo as HTMLVideoElement);

    await waitFor(() => {
      expect(mocks.playableVideo.handleVideoError).toHaveBeenCalledWith("/intermediary.mp4");
    });
    expect(screen.queryByText("Local media file not found")).toBeNull();
    expect(container.querySelector('video[src="/intermediary.mp4"]')).not.toBeNull();
    expect(onFinishRound).not.toHaveBeenCalled();
  });

  it("opens the global TheHandy menu from the round overlay controls", async () => {
    mocks.handy.connected = true;

    renderOverlay();

    fireEvent.click(await screen.findByRole("button", { name: "Haptics Menu" }));

    expect(mocks.openGlobalHandyOverlay).toHaveBeenCalledTimes(1);
  });

  it("converts the active attachment to hard mode from the player controls", async () => {
    let optionsActions: RoundOverlayOptionsAction[] = [];
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 0 },
        { at: 100, pos: 100 },
      ],
    });
    renderOverlay({
      installedRounds: [createInstalledRound("round-1", "file:///tmp/legacy.funscript")],
      onOptionsActionsChange: (actions) => {
        optionsActions = actions;
      },
    });

    await waitFor(() => expect(optionsActions[0]?.label).toBe("Convert to Hard Mode"));
    act(() => optionsActions[0]?.onClick());
    fireEvent.click(await screen.findByRole("button", { name: "Convert and Attach" }));

    await waitFor(() =>
      expect(mocks.db.convertFunscriptToHardMode).toHaveBeenCalledWith("round-1", true)
    );
    await waitFor(() =>
      expect(mocks.playback.loadFunscriptTimeline).toHaveBeenCalledWith(
        "app://media/generated-hard-mode.funscript"
      )
    );
    expect(mocks.handy.disconnect).not.toHaveBeenCalled();
    expect(mocks.handy.reconnect).not.toHaveBeenCalled();
  });

  it("disconnects and reconnects an attached Handy after hard-mode conversion", async () => {
    let optionsActions: RoundOverlayOptionsAction[] = [];
    mocks.handy.connected = true;
    mocks.handy.connectionKey = "connection-key";
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 0 },
        { at: 100, pos: 100 },
      ],
    });
    renderOverlay({
      installedRounds: [createInstalledRound("round-1", "file:///tmp/legacy.funscript")],
      onOptionsActionsChange: (actions) => {
        optionsActions = actions;
      },
    });

    await waitFor(() => expect(optionsActions[0]?.label).toBe("Convert to Hard Mode"));
    act(() => optionsActions[0]?.onClick());
    fireEvent.click(await screen.findByRole("button", { name: "Convert and Attach" }));

    await waitFor(() => expect(mocks.handy.reconnect).toHaveBeenCalledTimes(1));
    expect(mocks.handy.disconnect).toHaveBeenCalledTimes(1);
    expect(mocks.handy.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.handy.reconnect.mock.invocationCallOrder[0]
    );
  });

  it("restores the active round's previous script from the player controls", async () => {
    let optionsActions: RoundOverlayOptionsAction[] = [];
    mocks.db.getHardModeFunscriptStatus.mockResolvedValue({ converted: true });
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 0 },
        { at: 100, pos: 100 },
      ],
    });
    renderOverlay({
      installedRounds: [
        createInstalledRound("round-1", "app://media/generated-hard-mode.funscript"),
      ],
      onOptionsActionsChange: (actions) => {
        optionsActions = actions;
      },
    });

    await waitFor(() => expect(optionsActions[0]?.label).toBe("Restore Script"));
    act(() => optionsActions[0]?.onClick());

    await waitFor(() => expect(mocks.db.revertHardModeFunscript).toHaveBeenCalledWith("round-1"));
    await waitFor(() =>
      expect(mocks.playback.loadFunscriptTimeline).toHaveBeenCalledWith(
        "file:///tmp/original.funscript"
      )
    );
  });

  it("inverts the active funscript from the player controls options menu", async () => {
    let optionsActions: RoundOverlayOptionsAction[] = [];
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 0 },
        { at: 100, pos: 100 },
      ],
    });
    renderOverlay({
      installedRounds: [createInstalledRound("round-1", "file:///tmp/normal.funscript")],
      onOptionsActionsChange: (actions) => {
        optionsActions = actions;
      },
    });

    await waitFor(() =>
      expect(optionsActions.find((a) => a.id === "invert-funscript")?.label).toBe(
        "Invert Funscript"
      )
    );
    const invertAction = optionsActions.find((a) => a.id === "invert-funscript");
    act(() => invertAction?.onClick());

    await waitFor(() => expect(mocks.db.invertFunscript).toHaveBeenCalledWith("round-1"));
    await waitFor(() =>
      expect(optionsActions.find((a) => a.id === "invert-funscript")?.label).toBe(
        "Uninvert Funscript"
      )
    );
  });

  it("restores normal motion when un-inverting an inverted funscript", async () => {
    let optionsActions: RoundOverlayOptionsAction[] = [];
    mocks.db.invertFunscript.mockResolvedValueOnce({
      roundId: "round-1",
      heroId: null,
      scope: "round" as const,
      invertFunscript: false,
      updatedResources: 1,
    });
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 0 },
        { at: 100, pos: 100 },
      ],
    });
    renderOverlay({
      installedRounds: [
        createInstalledRound("round-1", "file:///tmp/inverted.funscript", {
          durationMs: 30_000,
          invertFunscript: true,
        }),
      ],
      onOptionsActionsChange: (actions) => {
        optionsActions = actions;
      },
    });

    await waitFor(() =>
      expect(optionsActions.find((a) => a.id === "invert-funscript")?.label).toBe(
        "Uninvert Funscript"
      )
    );
    const invertAction = optionsActions.find((a) => a.id === "invert-funscript");
    act(() => invertAction?.onClick());

    await waitFor(() => expect(mocks.db.invertFunscript).toHaveBeenCalledWith("round-1"));
    await waitFor(() =>
      expect(optionsActions.find((a) => a.id === "invert-funscript")?.label).toBe(
        "Invert Funscript"
      )
    );
  });

  it("bootstraps TheHandy sync immediately once video metadata and timeline are ready", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play");
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "/video.mp4:main",
        [{ at: 0, pos: 10 }],
        0
      );
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalled();
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
      expect(playSpy).toHaveBeenCalled();
    });
  });

  it.each([
    {
      phaseKind: "normal" as const,
      allowFinalPause: false,
      showsPause: true,
      showsSkip: true,
    },
    {
      phaseKind: "cum" as const,
      allowFinalPause: true,
      showsPause: true,
      showsSkip: false,
    },
    {
      phaseKind: "cum" as const,
      allowFinalPause: false,
      showsPause: false,
      showsSkip: false,
    },
    {
      phaseKind: "cumPoint" as const,
      allowFinalPause: true,
      showsPause: false,
      showsSkip: false,
    },
  ])(
    "shows pause=$showsPause and skip=$showsSkip controls for $phaseKind when final pause is $allowFinalPause",
    ({ phaseKind, allowFinalPause, showsPause, showsSkip }) => {
      renderOverlay({
        activeRound: createActiveRound("round-1", phaseKind),
        allowPausingDuringFinalCumRound: allowFinalPause,
        roundControl: {
          pauseCharges: 1,
          skipCharges: 1,
          onUsePause: vi.fn(),
          onUseSkip: vi.fn(),
        },
      });

      expect(Boolean(screen.queryByRole("button", { name: /^Pause/ }))).toBe(showsPause);
      expect(Boolean(screen.queryByRole("button", { name: "Skip 1" }))).toBe(showsSkip);
    }
  );

  it("pauses during an enabled final cum round without consuming a charge or exposing skip", async () => {
    const onUsePause = vi.fn();
    const { container } = renderOverlay({
      activeRound: createActiveRound("round-1", "cum"),
      allowPausingDuringFinalCumRound: true,
      roundControl: {
        pauseCharges: 1,
        skipCharges: 1,
        onUsePause,
        onUseSkip: vi.fn(),
      },
    });

    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Pause ∞" }));

    expect(onUsePause).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Skip 1" })).toBeNull();
  });

  it("keeps unlimited final cum-round pausing enabled with zero stored charges", () => {
    renderOverlay({
      activeRound: createActiveRound("round-1", "cum"),
      allowPausingDuringFinalCumRound: true,
      roundControl: {
        pauseCharges: 0,
        skipCharges: 1,
        onUsePause: vi.fn(),
        onUseSkip: vi.fn(),
      },
    });

    expect((screen.getByRole("button", { name: "Pause ∞" }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect(screen.queryByRole("button", { name: "Skip 1" })).toBeNull();
  });

  it("pauses haptics when the pause perk pauses the video", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 5_000, pos: 90 },
      ],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(50);
    const session = createAnyHapticsSession();
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(session);
    const onUsePause = vi.fn();

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
      roundControl: {
        pauseCharges: 1,
        skipCharges: 0,
        onUsePause,
        onUseSkip: vi.fn(),
      },
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 2.5 });
    video.playbackRate = 1.25;
    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
    });

    vi.mocked(handyRuntime.pauseHapticsPlayback).mockClear();
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause");

    fireEvent.click(screen.getByRole("button", { name: "Pause 1" }));

    expect(onUsePause).toHaveBeenCalledTimes(1);
    expect(pauseSpy).toHaveBeenCalled();
    expect(vi.mocked(handyRuntime.pauseHapticsPlayback)).toHaveBeenCalledWith(
      expect.anything(),
      session
    );

    const syncCallCountWhilePausing = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    });
    expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledTimes(
      syncCallCountWhilePausing
    );
  });

  it.each(["button", "keyboard"])(
    "forces clock synchronization on resync via %s",
    async (trigger) => {
      mocks.handy.connectionKey = "conn-key";
      mocks.handy.appApiKey = "app-key";
      mocks.handy.connected = true;
      mocks.handy.offsetMs = 125;
      const actions = [{ at: 0, pos: 10 }];
      mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions });
      mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
      const session = createAnyHapticsSession();
      vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(session);

      const { container } = render(
        <I18nProvider i18n={setupI18n({ locale: "en", messages: { en: {} } })}>
          <RoundVideoOverlay
            activeRound={createActiveRound("round-1")}
            installedRounds={[createInstalledRound("round-1", "/script.funscript")]}
            currentPlayer={undefined}
            intermediaryProbability={0}
            booruSearchPrompt="animated gif webm"
            intermediaryLoadingDurationSec={10}
            intermediaryReturnPauseSec={4}
            onFinishRound={vi.fn()}
          />
        </I18nProvider>
      );
      const video = await waitFor(() => {
        const candidate = container.querySelector("video");
        expect(candidate).not.toBeNull();
        return candidate as HTMLVideoElement;
      });
      primeVideoElement(video, { duration: 30, currentTime: 0.5 });
      fireEvent.loadedMetadata(video);
      await waitFor(() => {
        expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
      });
      video.currentTime = 5;
      video.playbackRate = 1.25;
      vi.mocked(handyRuntime.sendHapticsSync).mockClear();

      if (trigger === "button") {
        openMore();
        fireEvent.click(screen.getByRole("button", { name: "Resync (R)" }));
      }
      if (trigger === "keyboard") fireEvent.keyDown(window, { key: "r" });

      await waitFor(() => {
        expect(handyRuntime.sendHapticsSync).toHaveBeenCalledWith(
          expect.anything(),
          session,
          5125,
          1.25,
          "/video.mp4:main",
          actions,
          { forceClockSync: true, forceTimeSync: true, timeFilter: null, isCurrent: expect.any(Function) }
        );
      });
    }
  );

  it.each([
    [false, "thehandy"],
    [true, "thehandy"],
    [false, "multifunplayer"],
    [true, "multifunplayer"],
  ] as const)(
    "applies live offset changes without waiting for a timer (request pending: %s, provider: %s)",
    async (pending, provider) => {
      mocks.handy.provider = provider;
      mocks.handy.connectionKey = "conn-key";
      mocks.handy.appApiKey = "app-key";
      mocks.handy.connected = true;
      const actions = [{ at: 0, pos: 10 }];
      mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions });
      mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
      const session = createAnyHapticsSession();
      vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(session);
      const activeRound = createActiveRound("round-1");
      const installedRounds = [createInstalledRound("round-1", "/script.funscript")];
      const i18n = setupI18n({ locale: "en", messages: { en: {} } });
      const overlay = () => (
        <I18nProvider i18n={i18n}>
          <RoundVideoOverlay
            activeRound={activeRound}
            installedRounds={installedRounds}
            currentPlayer={undefined}
            intermediaryProbability={0}
            booruSearchPrompt="animated gif webm"
            intermediaryLoadingDurationSec={10}
            intermediaryReturnPauseSec={4}
            onFinishRound={vi.fn()}
          />
        </I18nProvider>
      );
      const { container, rerender } = render(overlay());
      const video = await waitFor(() => {
        const candidate = container.querySelector("video");
        expect(candidate).not.toBeNull();
        return candidate as HTMLVideoElement;
      });
      primeVideoElement(video, { duration: 30, currentTime: 0 });
      fireEvent.loadedMetadata(video);
      await waitFor(() => {
        expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
      });
      await act(async () => {});
      Object.defineProperty(video, "readyState", { configurable: true, value: 4 });
      Object.defineProperty(video, "paused", { configurable: true, value: false });
      video.currentTime = 5;
      vi.useFakeTimers();
      vi.mocked(handyRuntime.sendHapticsSync).mockClear();
      let finishRequest: (() => void) | undefined;
      if (pending) {
        vi.mocked(handyRuntime.sendHapticsSync).mockImplementationOnce(
          () =>
            new Promise<handyRuntime.HapticsSyncResult>((resolve) => {
              finishRequest = () => resolve("sent");
            })
        );
      }
      try {
        mocks.handy.offsetMs = 100;
        await act(async () => {
          rerender(overlay());
        });
        expect(handyRuntime.sendHapticsSync).toHaveBeenLastCalledWith(
          expect.anything(),
          session,
          5100,
          1,
          "/video.mp4:main",
          actions,
          {
            forceTimeSync: true,
            timeFilter: null,
            ...(provider === "multifunplayer"
              ? { playing: true, mediaTimeMs: 5000, scriptOffsetMs: 100 }
              : {}),
          }
        );
        mocks.handy.offsetMs = 200;
        await act(async () => {
          rerender(overlay());
        });
        mocks.handy.offsetMs = -100;
        await act(async () => {
          rerender(overlay());
        });
        if (pending) {
          expect(handyRuntime.sendHapticsSync).toHaveBeenCalledTimes(1);
          await act(async () => {
            finishRequest?.();
          });
          expect(handyRuntime.sendHapticsSync).toHaveBeenCalledTimes(2);
        }
        expect(handyRuntime.sendHapticsSync).toHaveBeenLastCalledWith(
          expect.anything(),
          session,
          4900,
          1,
          "/video.mp4:main",
          actions,
          {
            forceTimeSync: true,
            timeFilter: null,
            ...(provider === "multifunplayer"
              ? { playing: true, mediaTimeMs: 5000, scriptOffsetMs: -100 }
              : {}),
          }
        );
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it("applies the persisted TheHandy offset during bootstrap sync", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.handy.offsetMs = 125;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0.5 });

    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "/video.mp4:main",
        [{ at: 0, pos: 10 }],
        125
      );
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        125,
        expect.any(Number),
        "/video.mp4:main",
        [{ at: 0, pos: 10 }],
        { forceTimeSync: true, timeFilter: null }
      );
    });
  });

  it("runs the initial TheHandy bootstrap only once per active segment", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);
    fireEvent.canPlay(video);
    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledTimes(1);
    });
  });

  it("rebuilds the active playback session when reconnect is requested", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    const firstSession = createAnyHapticsSession();
    const replacementSession = createAnyHapticsSession();
    vi.mocked(handyRuntime.createHapticsSession)
      .mockResolvedValueOnce(firstSession)
      .mockResolvedValueOnce(replacementSession);
    const activeRound = createActiveRound("round-1");
    const installedRounds = [createInstalledRound("round-1", "/script.funscript")];
    const view = renderOverlay({ activeRound, installedRounds });

    const video = await waitFor(() => {
      const candidate = view.container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.createHapticsSession)).toHaveBeenCalledTimes(1);
    });

    mocks.handy.sessionRevision += 1;
    view.rerender(
      <RoundVideoOverlay
        activeRound={activeRound}
        installedRounds={installedRounds}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.disconnectHapticsSession)).toHaveBeenCalledWith(
        expect.anything(),
        firstSession
      );
      expect(vi.mocked(handyRuntime.createHapticsSession)).toHaveBeenCalledTimes(2);
    });
  });

  it("does not reload the video element just because the active round object identity changed", async () => {
    const loadSpy = vi
      .spyOn(HTMLMediaElement.prototype, "load")
      .mockImplementation(() => undefined);

    const initialRound = createActiveRound("round-1");
    const view = renderOverlay({
      activeRound: initialRound,
      installedRounds: [createInstalledRound("round-1")],
    });

    await waitFor(() => {
      const candidate = view.container.querySelector("video");
      expect(candidate).not.toBeNull();
    });

    expect(loadSpy).toHaveBeenCalledTimes(1);

    view.rerender(
      <RoundVideoOverlay
        activeRound={{ ...initialRound }}
        installedRounds={[createInstalledRound("round-1")]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it("resets the initial TheHandy bootstrap for a new preview round", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const view = renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [createInstalledRound("round-1", "/script-1.funscript")],
    });

    const firstVideo = await waitFor(() => {
      const candidate = view.container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(firstVideo, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(firstVideo);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledTimes(1);
    });

    view.rerender(
      <RoundVideoOverlay
        activeRound={createActiveRound("round-2")}
        installedRounds={[createInstalledRound("round-2", "/script-2.funscript")]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
      />
    );

    const secondVideo = await waitFor(() => {
      const candidate = view.container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(secondVideo, { duration: 30, currentTime: 0 });
    fireEvent.loadedMetadata(secondVideo);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledTimes(2);
    });
  });

  it("retries the initial TheHandy bootstrap after a failed first sync", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync)
      .mockRejectedValueOnce(new Error("sync failed"))
      .mockResolvedValue("sent");

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);
    await waitFor(() => {
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({
        synced: false,
        error: "sync failed",
      });
      expect(screen.getByTestId("thehandy-sync-card")).not.toBeNull();
      expect(screen.getByText("sync failed")).not.toBeNull();
    });

    fireEvent.canPlay(video);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledTimes(2);
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledTimes(2);
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
    });
  });

  it("retries a temporary Handy sync error using the retained playback session", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 30_000, pos: 90 },
      ],
    });
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });
    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);
    await waitFor(() =>
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({
        synced: true,
        error: null,
      })
    );
    vi.mocked(handyRuntime.disconnectHapticsSession).mockClear();
    vi.mocked(handyRuntime.sendHapticsSync).mockClear();
    vi.mocked(handyRuntime.sendHapticsSync).mockRejectedValueOnce(new Error("Device timeout"));
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    await waitFor(() =>
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({
        synced: false,
        error: "Device timeout",
      })
    );
    await waitFor(() => expect(handyRuntime.sendHapticsSync).toHaveBeenCalledTimes(2));
    expect(handyRuntime.disconnectHapticsSession).not.toHaveBeenCalled();
    expect(handyRuntime.createHapticsSession).toHaveBeenCalledTimes(1);
  });

  it("names the MultiFunPlayer script after the playing round", async () => {
    mocks.handy.provider = "multifunplayer";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 30_000, pos: 90 },
      ],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const { container } = renderOverlay({
      installedRounds: [
        createInstalledRound("round-1", "/script.funscript", { name: "Edge Practice" }),
      ],
    });
    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);

    await waitFor(() =>
      expect(
        vi.mocked(handyRuntime.sendHapticsSync).mock.calls.map(([config]) => config)
      ).toContainEqual(
        expect.objectContaining({ provider: "multifunplayer", roundName: "Edge Practice" })
      )
    );
  });

  it("syncs the next round after a cum request ended the previous one", async () => {
    mocks.handy.provider = "multifunplayer";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 30_000, pos: 90 },
      ],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const props: RoundVideoOverlayProps = {
      activeRound: createActiveRound("round-1"),
      installedRounds: [
        createInstalledRound("round-1", "/script-1.funscript"),
        createInstalledRound("round-2", "/script-2.funscript"),
      ],
      currentPlayer: undefined,
      intermediaryProbability: 0,
      booruSearchPrompt: "animated gif webm",
      intermediaryLoadingDurationSec: 10,
      intermediaryReturnPauseSec: 4,
      onFinishRound: vi.fn(),
      onRequestCum: vi.fn(),
      cumRequestSignal: 0,
    };
    const view = render(<RoundVideoOverlay {...props} />);
    const startRound = async () => {
      const video = await waitFor(() => {
        const candidate = view.container.querySelector("video");
        expect(candidate).not.toBeNull();
        return candidate as HTMLVideoElement;
      });
      primeVideoElement(video);
      fireEvent.loadedMetadata(video);
      await waitFor(() =>
        expect(mocks.handy.setSyncStatus).toHaveBeenLastCalledWith({ synced: true, error: null })
      );
    };
    await startRound();

    view.rerender(<RoundVideoOverlay {...props} cumRequestSignal={1} />);
    expect(props.onRequestCum).toHaveBeenCalledOnce();
    vi.mocked(handyRuntime.sendHapticsSync).mockClear();
    view.rerender(
      <RoundVideoOverlay
        {...props}
        activeRound={{ ...createActiveRound("round-2"), fieldId: "field-2" }}
        cumRequestSignal={1}
      />
    );

    await startRound();
    expect(handyRuntime.sendHapticsSync).toHaveBeenCalled();
  });

  it("keeps playing with a still valid session while its renewal is pending", async () => {
    mocks.handy.provider = "multifunplayer";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 30_000, pos: 90 },
      ],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    // The first session is already inside the renewal margin; the renewal never finishes.
    const expiring = { ...createAnyHapticsSession(), expiresAtMs: Date.now() + 20_000 };
    vi.mocked(handyRuntime.createHapticsSession)
      .mockResolvedValueOnce(expiring)
      .mockReturnValueOnce(new Promise(() => undefined));
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });
    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(handyRuntime.createHapticsSession).toHaveBeenCalledTimes(2);
      expect(vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length).toBeGreaterThan(2);
    });
    expect(vi.mocked(handyRuntime.createHapticsSession).mock.calls[1]?.[1]).toBe(expiring);
    for (const [, session] of vi.mocked(handyRuntime.sendHapticsSync).mock.calls) {
      expect(session).toBe(expiring);
    }
    expect(mocks.handy.setSyncStatus).toHaveBeenLastCalledWith({ synced: true, error: null });
    expect(screen.queryByText("Waiting For Device Sync")).toBeNull();
  });

  it("does not mark TheHandy synced if manual stop is enabled while bootstrap sync is in flight", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    let resolveSync: (() => void) | null = null;
    vi.mocked(handyRuntime.sendHapticsSync).mockImplementation(
      () =>
        new Promise<handyRuntime.HapticsSyncResult>((resolve) => {
          resolveSync = () => resolve("sent");
        })
    );

    const activeRound = createActiveRound("round-1");
    const installedRounds = [createInstalledRound("round-1", "/script.funscript")];
    const onFinishRound = vi.fn();
    const view = render(
      <RoundVideoOverlay
        activeRound={activeRound}
        installedRounds={installedRounds}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={onFinishRound}
      />
    );

    const video = await waitFor(() => {
      const candidate = view.container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledTimes(1);
    });

    mocks.handy.manuallyStopped = true;
    view.rerender(
      <RoundVideoOverlay
        activeRound={activeRound}
        installedRounds={installedRounds}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={onFinishRound}
      />
    );

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.stopHapticsPlayback)).toHaveBeenCalled();
    });

    await act(async () => {
      resolveSync?.();
      await Promise.resolve();
    });

    expect(
      mocks.handy.setSyncStatus.mock.calls.some(
        ([value]) => value?.synced === true && value?.error === null
      )
    ).toBe(false);
  });

  it("stops device playback on a cum request and blocks further sync pushes", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 0, pos: 10 }] });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    const activeRound = createActiveRound();
    const installedRounds = [createInstalledRound("round-1", "/script.funscript")];
    const onRequestCum = vi.fn();
    const props = {
      activeRound,
      installedRounds,
      currentPlayer: undefined,
      intermediaryProbability: 0,
      booruSearchPrompt: "animated gif webm",
      intermediaryLoadingDurationSec: 10,
      intermediaryReturnPauseSec: 4,
      onFinishRound: vi.fn(),
      onRequestCum,
    };
    const view = render(<RoundVideoOverlay {...props} cumRequestSignal={0} />);
    const video = view.container.querySelector("video")!;
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(handyRuntime.sendHapticsSync).toHaveBeenCalled());
    vi.useFakeTimers();
    view.rerender(<RoundVideoOverlay {...props} cumRequestSignal={1} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onRequestCum).toHaveBeenCalledOnce();
    expect(handyRuntime.stopHapticsPlayback).toHaveBeenCalled();
    const syncCount = vi.mocked(handyRuntime.sendHapticsSync).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(handyRuntime.sendHapticsSync).toHaveBeenCalledTimes(syncCount);
  });

  it("force stop blocks further sync pushes immediately until the user resumes", async () => {
    vi.useFakeTimers();
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.sendHapticsSync).mockResolvedValue("sent");
    mocks.handy.toggleManualStop.mockImplementation(async () => {
      mocks.handy.manuallyStopped = true;
      return "stopped";
    });

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = container.querySelector("video")!;
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Force Stop" }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.handy.toggleManualStop).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Haptics stopped manually.")).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledTimes(1);
  });

  it("shows an in-game TheHandy sync card with an idle no-script preview", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.handy.offsetMs = 75;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue(null);

    renderOverlay();

    expect(await screen.findByTestId("thehandy-sync-card")).not.toBeNull();
    expect(screen.getByText("+75ms")).not.toBeNull();
    expect(screen.getByText("No Script")).not.toBeNull();
  });

  it("animates the original and adjusted script markers against the live video clock", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.handy.offsetMs = 50;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{ at: 0, pos: 10 }],
    });
    mocks.playback.getFunscriptPositionAtMs.mockImplementation((_timeline, at) => at / 10);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/script.funscript")],
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector("video");
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTime: 0 });

    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(mocks.playback.getFunscriptPositionAtMs).toHaveBeenCalledWith(
        { actions: [{ at: 0, pos: 10 }] },
        expect.any(Number)
      );
      const orb = screen.getByTestId("thehandy-preview-orb");
      const comparison = screen.getByTestId("thehandy-preview-comparison");
      expect(orb.style.top).toBe("95%");
      expect(comparison.style.visibility).toBe("visible");
      expect(comparison.style.getPropertyValue("--original-top")).toBe("100%");
      expect(comparison.style.getPropertyValue("--gap-height")).toBe("5%");
    });

    video.currentTime = 0.5;
    await waitFor(() => {
      expect(screen.getByTestId("thehandy-preview-orb").style.top).toBe("45%");
      expect(
        screen.getByTestId("thehandy-preview-comparison").style.getPropertyValue("--original-top")
      ).toBe("50%");
    });
  });

  it("does not apply an opaque black backdrop during active round playback", () => {
    const { container } = renderOverlay();
    const root = container.firstChild as HTMLElement | null;

    expect(root).not.toBeNull();
    expect(root?.className).toContain("bg-transparent");
    expect(root?.className).not.toContain("bg-black");
  });

  it("seeks main rounds to their trim start and finishes when trim end is reached", async () => {
    const onFinishRound = vi.fn();
    const mainRound = createInstalledRound("round-1", null, {
      startTime: 5_000,
      endTime: 25_000,
      durationMs: 30_000,
    });
    const mainTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound],
      onFinishRound,
    });

    const video = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });

    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(mainTime.value).toBe(5);
    });

    mainTime.value = 25;

    await waitFor(() => {
      expect(onFinishRound).toHaveBeenCalledWith({
        intermediaryCount: 0,
        activeAntiPerkCount: 0,
      });
    });
  });

  it("force-syncs haptics to the end of a skipped cut", async () => {
    const animationFrameCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        animationFrameCallbacks.push(callback);
        return animationFrameCallbacks.length;
      })
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 10 },
        { at: 30_000, pos: 90 },
      ],
    });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(50);
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const mainTime = { value: 4.9 };
    const mainRound = {
      ...createInstalledRound("round-1", "/script.funscript", { durationMs: 30_000 }),
      cutRangesJson: JSON.stringify([{ startTimeMs: 5_000, endTimeMs: 10_000 }]),
    } as InstalledRound;
    const { container } = renderOverlay({ installedRounds: [mainRound] });
    const video = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });
    fireEvent.loadedMetadata(video);

    await waitFor(() => {
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
    });
    vi.mocked(handyRuntime.sendHapticsSync).mockClear();

    mainTime.value = 5.1;
    expect(animationFrameCallbacks.length).toBeGreaterThan(0);
    const pendingAnimationFrames = animationFrameCallbacks.splice(0);
    act(() => {
      for (const callback of pendingAnimationFrames) callback(performance.now());
    });

    expect(mainTime.value).toBe(10);
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        10_000,
        expect.any(Number),
        "/video.mp4:main",
        [
          { at: 0, pos: 10 },
          { at: 30_000, pos: 90 },
        ],
        { forceTimeSync: true, timeFilter: null }
      );
    });
  });

  it("lands past known damage when a cut ends inside it", async () => {
    const animationFrameCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        animationFrameCallbacks.push(callback);
        return animationFrameCallbacks.length;
      })
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const LOCAL_URI = "app://media/%2Fvideos%2Fcut-into-damage.mp4";
    mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
      ranges: [{ startSec: 9.5, endSec: 12 }],
      fileKey: "100:1",
    }));
    onTestFinished(() => {
      mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
        ranges: [],
        fileKey: "100:1",
      }));
    });

    const mainTime = { value: 4.9 };
    const mainRound = {
      ...createInstalledRound("round-1", null, { videoUri: LOCAL_URI, durationMs: 30_000 }),
      cutRangesJson: JSON.stringify([{ startTimeMs: 5_000, endTimeMs: 10_000 }]),
    } as InstalledRound;
    const { container } = renderOverlay({ installedRounds: [mainRound] });
    const video = container.querySelector("video") as HTMLVideoElement;
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });
    Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
    // Like Chromium: right after the cut seek the video is still seeking, so the per-frame
    // damage check waits.
    Object.defineProperty(video, "seeking", {
      configurable: true,
      get: () => mainTime.value === 10,
    });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(mediaHealthMocks.getSkipRanges).toHaveBeenCalledWith(LOCAL_URI));
    await act(async () => {});

    mainTime.value = 5.1;
    await waitFor(() => expect(animationFrameCallbacks.length).toBeGreaterThan(0));
    const pendingAnimationFrames = animationFrameCallbacks.splice(0);
    act(() => {
      for (const callback of pendingAnimationFrames) callback(performance.now());
    });

    expect(mainTime.value).toBeGreaterThanOrEqual(12);
    expect(mainTime.value).toBeLessThan(13);
  });

  it("renders an accessible scrubber only when timeline seeking is enabled", async () => {
    const { container, rerender } = renderOverlay();

    expect(screen.queryByRole("slider", { name: "Seek video" })).toBeNull();

    rerender(
      <RoundVideoOverlay
        activeRound={createActiveRound()}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        allowTimelineSeeking
      />
    );

    await waitFor(() => {
      expect(container.querySelector('video[src="/video.mp4"]')).not.toBeNull();
    });
    expect(screen.getByRole("slider", { name: "Seek video" })).not.toBeNull();
  });

  it("scrubs within the trimmed preview window without changing playback state", async () => {
    const mainRound = createInstalledRound("round-1", null, {
      startTime: 5_000,
      endTime: 25_000,
      durationMs: 30_000,
    });
    const mainTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound],
      allowTimelineSeeking: true,
    });
    const video = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(mainTime.value).toBe(5));

    const wasPaused = video.paused;
    fireEvent.input(screen.getByRole("slider", { name: "Seek video" }), {
      target: { value: "0.5" },
    });

    expect(mainTime.value).toBe(15);
    expect(screen.getByText("0:10 / 0:20")).not.toBeNull();
    expect(video.paused).toBe(wasPaused);
  });

  it("scrubs past known damage instead of into it", async () => {
    const LOCAL_URI = "app://media/%2Fvideos%2Fdamaged-scrub.mp4";
    mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
      ranges: [{ startSec: 14, endSec: 17 }],
      fileKey: "100:1",
    }));
    onTestFinished(() => {
      mediaHealthMocks.getSkipRanges.mockImplementation(async () => ({
        ranges: [],
        fileKey: "100:1",
      }));
    });
    const mainRound = createInstalledRound("round-1", null, {
      videoUri: LOCAL_URI,
      startTime: 0,
      endTime: 30_000,
      durationMs: 30_000,
    });
    const mainTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound],
      allowTimelineSeeking: true,
    });
    const video = container.querySelector("video") as HTMLVideoElement;
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });
    Object.defineProperty(video, "currentSrc", { configurable: true, value: LOCAL_URI });
    fireEvent.loadedMetadata(video);
    await waitFor(() => expect(mediaHealthMocks.getSkipRanges).toHaveBeenCalledWith(LOCAL_URI));
    await act(async () => {});

    fireEvent.input(screen.getByRole("slider", { name: "Seek video" }), {
      target: { value: "0.5" },
    });

    expect(mainTime.value).toBeGreaterThanOrEqual(17);
    expect(mainTime.value).toBeLessThan(18);
  });

  it("clamps preview scrubbing to the actual video duration", async () => {
    const mainRound = createInstalledRound("round-1", null, {
      startTime: 5_000,
      endTime: 60_000,
      durationMs: 60_000,
    });
    const mainTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound],
      allowTimelineSeeking: true,
    });
    const video = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: 30, currentTimeRef: mainTime });
    fireEvent.loadedMetadata(video);

    fireEvent.input(screen.getByRole("slider", { name: "Seek video" }), {
      target: { value: "1" },
    });

    expect(mainTime.value).toBe(30);
  });

  it("ignores preview scrubbing until valid metadata is available", async () => {
    const mainTime = { value: 7 };
    const { container } = renderOverlay({ allowTimelineSeeking: true });
    const video = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(video, { duration: Number.NaN, currentTimeRef: mainTime });
    Object.defineProperty(video, "readyState", {
      configurable: true,
      get: () => HTMLMediaElement.HAVE_NOTHING,
    });

    fireEvent.input(screen.getByRole("slider", { name: "Seek video" }), {
      target: { value: "0.75" },
    });

    expect(mainTime.value).toBe(7);
  });

  it("starts intermediary rounds at their trim start and shows trim-relative timing", async () => {
    const mainRound = createInstalledRound("round-1", null, {
      startTime: 5_000,
      endTime: 25_000,
    });
    const intermediaryRound = createIntermediaryRound("intermediary-1", null, {
      videoUri: "/intermediary.mp4",
      startTime: 7_000,
      endTime: 12_000,
    });
    const mainTime = { value: 5 };
    const intermediaryTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound, intermediaryRound],
      allowDebugRoundControls: true,
      intermediaryLoadingDurationSec: 0,
      intermediaryReturnPauseSec: 0,
    });

    const mainVideo = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(mainVideo, { duration: 30, currentTimeRef: mainTime });
    fireEvent.loadedMetadata(mainVideo);

    mainTime.value = 12;
    openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Test Intermediary (I)" }));

    const intermediaryVideo = await waitFor(() => {
      const candidate = container.querySelector('video[src="/intermediary.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(intermediaryVideo, { duration: 30, currentTimeRef: intermediaryTime });

    fireEvent.loadedMetadata(intermediaryVideo);

    await waitFor(() => {
      expect(intermediaryTime.value).toBe(7);
      expect(screen.getByText("Segment: Intermediary")).not.toBeNull();
    });

    intermediaryTime.value = 9;

    await waitFor(() => {
      expect(screen.getByTestId("round-playback-timer").textContent).toContain("0:02 / 0:05");
    });
  });

  it("returns from an intermediary trim end and resumes the main round where it paused", async () => {
    const mainRound = createInstalledRound("round-1", null, {
      startTime: 5_000,
      endTime: 25_000,
    });
    const intermediaryRound = createIntermediaryRound("intermediary-1", null, {
      videoUri: "/intermediary.mp4",
      startTime: 7_000,
      endTime: 12_000,
    });
    const mainTime = { value: 0 };
    const intermediaryTime = { value: 0 };
    const { container } = renderOverlay({
      installedRounds: [mainRound, intermediaryRound],
      allowDebugRoundControls: true,
      intermediaryLoadingDurationSec: 0,
      intermediaryReturnPauseSec: 0,
    });

    const mainVideo = await waitFor(() => {
      const candidate = container.querySelector('video[src="/video.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(mainVideo, { duration: 30, currentTimeRef: mainTime });
    fireEvent.loadedMetadata(mainVideo);

    await waitFor(() => {
      expect(mainTime.value).toBe(5);
    });

    mainTime.value = 12;
    openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Test Intermediary (I)" }));

    const intermediaryVideo = await waitFor(() => {
      const candidate = container.querySelector('video[src="/intermediary.mp4"]');
      expect(candidate).not.toBeNull();
      return candidate as HTMLVideoElement;
    });
    primeVideoElement(intermediaryVideo, { duration: 30, currentTimeRef: intermediaryTime });
    fireEvent.loadedMetadata(intermediaryVideo);

    await waitFor(() => {
      expect(screen.getByText("Segment: Intermediary")).not.toBeNull();
      expect(intermediaryTime.value).toBe(7);
    });

    intermediaryTime.value = 12.05;

    await waitFor(() => {
      expect(screen.getByText("Segment: Main")).not.toBeNull();
      expect(mainTime.value).toBe(12);
    });
  });

  it("keeps the board visible during board-only anti-perk sequences", () => {
    const { container } = renderOverlay({ activeRound: null, boardSequence: "milker" });
    const root = container.firstChild as HTMLElement | null;

    expect(root).not.toBeNull();
    expect(root?.className).toContain("bg-transparent");
    expect(root?.className).not.toContain("bg-black");
  });

  it("shows the debug panel only when debug controls are enabled", async () => {
    renderOverlay({ allowDebugRoundControls: true });
    expect(await screen.findByText("Segment: Main")).not.toBeNull();
    expect(screen.queryByText("Intermediary queue: 0")).toBeNull();
  });

  it("does not show the next video dev button for single-video rounds", async () => {
    renderOverlay({ allowDebugRoundControls: true });

    expect(await screen.findByText("Segment: Main")).not.toBeNull();
    openMore();
    expect(screen.queryByRole("button", { name: "Next Video" })).toBeNull();
  });

  it("recovers the second clip and records its position every five seconds", async () => {
    vi.useFakeTimers();
    disableAnimationFrameLoop();
    const record = vi.fn();
    const { container } = renderOverlay({
      activeRound: { ...createActiveRound(), playlistRoundIds: ["round-1", "round-2"] },
      installedRounds: [
        createInstalledRound(),
        createInstalledRound("round-2", null, { videoUri: "/dawn.mp4" }),
      ],
      roundRecovery: {
        initial: {
          clipId: "round-2",
          timeSec: 12.375,
          fired: ["early"],
          queue: [],
          interruption: null,
        },
        record,
      },
    });
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("/dawn.mp4");
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(12.375);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.playing(video);
    expect(record).toHaveBeenCalledTimes(1);
    video.currentTime = 17.375;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_999);
    });
    expect(record).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenLastCalledWith(
      expect.objectContaining({ clipId: "round-2", timeSec: 17.375, fired: ["early"] })
    );
  });

  it("recovers an interjection with its main video return point", async () => {
    disableAnimationFrameLoop();
    const record = vi.fn();
    const interruption = { roundId: "break", id: "first", atProgress: 0.4, resumeAtSec: 12.75 };
    const { container } = renderOverlay({
      installedRounds: [
        createInstalledRound(),
        createInstalledRound("break", null, { type: "Interjection", videoUri: "/break.mp4" }),
      ],
      roundRecovery: {
        initial: { clipId: "round-1", timeSec: 2.375, fired: ["first"], queue: [], interruption },
        record,
      },
    });
    const video = container.querySelector<HTMLVideoElement>('video[src="/break.mp4"]')!;
    primeVideoElement(video);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(2.375);
    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ interruption, timeSec: 2.375 }))
    );
  });

  it("advances to the next playlist video from the dev button without finishing the round", async () => {
    const onFinishRound = vi.fn();
    mocks.db.getRoundLossCount.mockImplementation(async (roundId) =>
      roundId === "round-1" ? 3 : 0
    );
    const activeRound = {
      ...createActiveRound("round-1"),
      playlistRoundIds: ["round-1", "round-2"],
    };
    const { container } = renderOverlay({
      activeRound,
      installedRounds: [
        createInstalledRound("round-1", null, { videoUri: "/intro.mp4", name: "Intro" }),
        createInstalledRound("round-2", null, { videoUri: "/main.mp4", name: "Main" }),
      ],
      allowDebugRoundControls: true,
      onFinishRound,
      onPlaybackTelemetry: vi.fn(),
    });

    openMore();
    const nextButton = await screen.findByRole("button", { name: "Next Video" });
    expect(await screen.findByText("Losses 3")).not.toBeNull();
    expect((nextButton as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("Video queue: 1/2")).not.toBeNull();

    fireEvent.click(nextButton);

    expect(onFinishRound).not.toHaveBeenCalled();
    expect(screen.queryByText("Losses 3")).toBeNull();
    expect(await screen.findByText("Losses 0")).not.toBeNull();
    expect(mocks.db.getRoundLossCount.mock.calls).toEqual([["round-1"], ["round-2"]]);
    await waitFor(() => {
      expect(container.querySelector("video")?.getAttribute("src")).toBe("/main.mp4");
      expect(screen.getByText("Video queue: 2/2")).not.toBeNull();
    });
    openMore();
    expect((screen.getByRole("button", { name: "Next Video" }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it("keeps test skip available after the toolbar fades without spending a charge", async () => {
    vi.useFakeTimers();
    const onFinishRound = vi.fn();
    const onUseSkip = vi.fn();
    renderOverlay({
      allowTestSkip: true,
      onFinishRound,
      roundControl: { pauseCharges: 0, skipCharges: 0, onUsePause: vi.fn(), onUseSkip },
    });
    expect(screen.queryByRole("button", { name: "Skip 0" })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.queryByRole("button", { name: "Pause 0" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Skip round/ }));
    });
    expect(onUseSkip).not.toHaveBeenCalled();
    expect(onFinishRound).toHaveBeenCalledTimes(1);
  });

  it.each(["cum", "cumPoint"] as const)(
    "closes a %s test round with K without an outcome prompt",
    async (phaseKind) => {
      const onFinishRound = vi.fn();
      renderOverlay({
        activeRound: { ...createActiveRound(), phaseKind },
        allowTestSkip: true,
        onFinishRound,
      });
      fireEvent.keyDown(window, { key: "k" });
      await waitFor(() => expect(onFinishRound).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  );

  it("keeps dev skip finishing the whole playlist round immediately", async () => {
    const onFinishRound = vi.fn();
    renderOverlay({
      activeRound: {
        ...createActiveRound("round-1"),
        playlistRoundIds: ["round-1", "round-2"],
      },
      installedRounds: [
        createInstalledRound("round-1", null, { videoUri: "/intro.mp4", name: "Intro" }),
        createInstalledRound("round-2", null, { videoUri: "/main.mp4", name: "Main" }),
      ],
      allowDebugRoundControls: true,
      onFinishRound,
    });

    openMore();
    fireEvent.click(await screen.findByRole("button", { name: "Dev Skip (K)" }));

    await waitFor(() => {
      expect(onFinishRound).toHaveBeenCalledTimes(1);
    });
  });

  it("shows the intermediary queue only in development mode", async () => {
    mocks.isGameDevelopmentMode.mockReturnValue(true);

    renderOverlay();

    expect(await screen.findByText("Intermediary queue: 0")).not.toBeNull();
  });

  it("renders a beatbar for milker sequences when enabled", async () => {
    disableAnimationFrameLoop();
    renderOverlay({ activeRound: null, boardSequence: "milker" });
    expect(await screen.findByTestId("anti-perk-beatbar")).not.toBeNull();
  });

  it("applies playlist road palette colors to loading sequence chrome", async () => {
    const { container } = renderOverlay({
      activeRound: null,
      boardSequence: "milker",
      roadPalette: {
        presetId: "test",
        body: "#102030",
        railA: "#123456",
        railB: "#abcdef",
        glow: "#fedcba",
        center: "#445566",
        gate: "#778899",
        marker: "#ffffff",
      },
    });

    const card = await screen.findByTestId("anti-perk-sequence-card");
    expect((container.firstChild as HTMLElement | null)?.getAttribute("style")).toContain(
      "--loading-rail-b: #abcdef"
    );
    expect(card.style.borderColor).toBe("var(--loading-rail-b-30)");
  });

  it("renders a beatbar for jackhammer sequences when enabled", async () => {
    disableAnimationFrameLoop();
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    expect(await screen.findByTestId("anti-perk-beatbar")).not.toBeNull();
  });

  it("anchors the anti-perk sequence card in the lower-left corner", async () => {
    renderOverlay({ activeRound: null, boardSequence: "milker" });

    const sequenceCard = await screen.findByTestId("anti-perk-sequence-card");
    expect(sequenceCard.className).toContain("rounded-xl");
    expect(sequenceCard.parentElement?.className).toContain("bottom-5");
    expect(sequenceCard.parentElement?.className).toContain("left-5");
    expect(sequenceCard.parentElement?.className).not.toContain("left-1/2");
  });

  it("renders one preview marker per visible low-point beat", async () => {
    render(
      <AntiPerkBeatbar
        actions={[
          { at: 0, pos: 80 },
          { at: 300, pos: 10 },
          { at: 600, pos: 90 },
          { at: 900, pos: 12 },
          { at: 1200, pos: 82 },
        ]}
        beatbarBeats={[
          { at: 300, lowPos: 10, fromPos: 80, strength: 1 },
          { at: 900, lowPos: 12, fromPos: 90, strength: 1 },
        ]}
        elapsedMs={0}
        showBeatbar
        showBall={false}
        style="jackhammer"
      />
    );

    expect(await screen.findAllByTestId("anti-perk-beat-note")).toHaveLength(2);
    expect(screen.queryByTestId("anti-perk-position-ball")).toBeNull();
  });

  it("scrolls beatbar notes as elapsed time advances", async () => {
    const props = {
      actions: [
        { at: 0, pos: 80 },
        { at: 600, pos: 10 },
        { at: 900, pos: 90 },
      ],
      beatbarBeats: [{ at: 600, lowPos: 10, fromPos: 80, strength: 1 }],
      showBeatbar: true,
      showBall: false,
      style: "jackhammer" as const,
    };
    const view = render(<AntiPerkBeatbar {...props} elapsedMs={0} />);
    const note = (await screen.findByTestId("anti-perk-beat-note")) as HTMLElement;
    const initialTranslate = note.style.translate;

    view.rerender(<AntiPerkBeatbar {...props} elapsedMs={300} />);

    expect(note.style.translate).not.toBe(initialTranslate);
  });

  it("renders multiple preview markers from generated low-point anti-perk beats", async () => {
    disableAnimationFrameLoop();
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    expect((await screen.findAllByTestId("anti-perk-beat-note")).length).toBeGreaterThan(1);
    expect(screen.queryByTestId("anti-perk-position-ball")).toBeNull();
  });

  it("does not render a beatbar for no-rest sequences", async () => {
    renderOverlay({ activeRound: null, idleBoardSequence: "no-rest" });
    await waitFor(() => {
      expect(screen.queryByTestId("anti-perk-beatbar")).toBeNull();
    });
  });

  it("runs no-rest as a hidden board filler without booru loading media", async () => {
    renderOverlay({ activeRound: null, idleBoardSequence: "no-rest" });

    expect(screen.queryByTestId("anti-perk-sequence-card")).toBeNull();
    expect(screen.queryByAltText("loading media")).toBeNull();
    expect(vi.mocked(booru.refreshBooruMediaCache)).not.toHaveBeenCalled();
  });

  it("starts handy sync for no-rest idle filler without rendering a countdown overlay", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    renderOverlay({ activeRound: null, idleBoardSequence: "no-rest" });

    expect(screen.queryByTestId("anti-perk-sequence-card")).toBeNull();
    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalled();
    });
  });

  it("hides the beatbar when the setting is disabled", async () => {
    disableAnimationFrameLoop();
    renderOverlay({
      activeRound: null,
      boardSequence: "milker",
      initialShowAntiPerkBeatbar: false,
    });
    await waitFor(() => {
      expect(screen.queryByTestId("anti-perk-beatbar")).toBeNull();
    });
  });

  it("renders the beatbar even when TheHandy is disconnected", async () => {
    disableAnimationFrameLoop();
    mocks.handy.connected = false;
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    expect(await screen.findByTestId("anti-perk-beatbar")).not.toBeNull();
  });

  it("shows only the moving Handy position ball when TheHandy is connected", async () => {
    disableAnimationFrameLoop();
    mocks.handy.connected = true;
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    expect(await screen.findByTestId("anti-perk-beatbar")).not.toBeNull();
    expect(screen.getByTestId("anti-perk-position-ball")).not.toBeNull();
    expect(screen.queryByTestId("anti-perk-beat-note")).toBeNull();
  });

  it("starts generated sequence sync if TheHandy connects after the anti-perk overlay already started", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = false;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    const view = renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    expect(vi.mocked(handyRuntime.sendHapticsSync)).not.toHaveBeenCalled();

    mocks.handy.connected = true;
    view.rerender(
      <RoundVideoOverlay
        activeRound={null}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        boardSequence="jackhammer"
        initialShowAntiPerkBeatbar
      />
    );

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalled();
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalled();
    });
  });

  it("resets an existing Handy script before starting a generated anti-perk sequence", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue({
      ...createAnyHapticsSession(),
      loadedScriptId: "/video.mp4:main:120:0:30000",
      activeScriptId: "/video.mp4:main:120:0:30000",
      streamedPoints: [{ t: 0, x: 20 }],
      hspModeActive: true,
    } as handyRuntime.AnyHapticsSession);

    renderOverlay({ activeRound: null, boardSequence: "milker" });

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.stopHapticsPlayback)).toHaveBeenCalledWith(
        expect.objectContaining({ connectionKey: "conn-key", appApiKey: "app-key" }),
        expect.objectContaining({
          loadedScriptId: "/video.mp4:main:120:0:30000",
          activeScriptId: "/video.mp4:main:120:0:30000",
        })
      );
      expect(vi.mocked(handyRuntime.preloadHapticsScript)).toHaveBeenCalled();
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalled();
    });
  });

  it("does not apply the persisted Handy offset to generated anti-perk sync", async () => {
    vi.spyOn(performance, "now").mockImplementation(() => 1_000);

    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.offsetMs = 125;
    mocks.handy.connected = true;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        0,
        1,
        expect.stringMatching(/^anti-jackhammer-/),
        expect.any(Array)
      );
    });
  });

  it("recomputes generated anti-perk elapsed time after preload completes", async () => {
    let nowMs = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);

    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());
    vi.mocked(handyRuntime.preloadHapticsScript).mockImplementation(async () => {
      nowMs = 1_280;
    });

    renderOverlay({ activeRound: null, boardSequence: "milker" });

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        280,
        1,
        expect.stringMatching(/^anti-milker-/),
        expect.any(Array)
      );
    });
  });

  it("does not pause TheHandy during an active jackhammer anti-perk countdown", async () => {
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    renderOverlay({
      currentPlayer: {
        id: "p1",
        name: "Player 1",
        currentNodeId: "field-1",
        position: 0,
        score: 0,
        money: 0,
        perks: [],
        antiPerks: ["jackhammer"],
        inventory: [],
        activePerkEffects: [],
        roundControl: {
          pauseCharges: 0,
          skipCharges: 0,
        },
        shieldRoundsRemaining: 0,
        pendingIntensityCap: null,
        stats: {
          diceMin: 1,
          diceMax: 6,
          roundPauseMs: 0,
          perkFrequency: 0,
          perkLuck: 0,
        },
      },
    });

    await waitFor(() => {
      expect(vi.mocked(handyRuntime.sendHapticsSync)).toHaveBeenCalled();
    });
    expect(vi.mocked(handyRuntime.pauseHapticsPlayback)).not.toHaveBeenCalled();
  });

  it("keeps generated Handy sync marked fresh during a jackhammer sequence", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));

    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.connected = true;
    mocks.handy.setSyncStatus.mockClear();

    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(createAnyHapticsSession());

    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });

    await waitFor(() => {
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null });
    });

    const staleResetCountAtSync = mocks.handy.setSyncStatus.mock.calls.filter(
      ([value]) => value?.synced === false && value?.error === null
    ).length;

    await vi.advanceTimersByTimeAsync(2_500);

    const staleResetCountAfter = mocks.handy.setSyncStatus.mock.calls.filter(
      ([value]) => value?.synced === false && value?.error === null
    ).length;

    expect(staleResetCountAfter).toBe(staleResetCountAtSync);
  }, 10_000);

  it("does not play beatbar impact sounds during manual anti-perk overlays", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    const definition = getAntiPerkSequenceDefinition("jackhammer");

    await vi.advanceTimersByTimeAsync(definition.durationSec * 1000 + 250);

    expect(mocks.playAntiPerkBeatSound).not.toHaveBeenCalled();
  }, 10_000);

  it("keeps the manual beatbar silent before and after the first downstroke impact", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));

    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });

    const definition = getAntiPerkSequenceDefinition("jackhammer");
    const actions = definition.createActions(definition.durationSec * 1000, () => 0.37);
    const firstImpactAt = extractBeatbarMotionEvents(actions).find(
      (event) => event.kind === "downstroke"
    )?.at;

    expect(firstImpactAt).toBeTypeOf("number");

    await vi.advanceTimersByTimeAsync(Math.max(0, (firstImpactAt ?? 0) - 1));
    expect(mocks.playAntiPerkBeatSound).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2);
    expect(mocks.playAntiPerkBeatSound).not.toHaveBeenCalled();
  }, 10_000);

  it("does not play anti-perk beat sounds when only the Handy position ball is shown", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    mocks.handy.connected = true;
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });

    await vi.advanceTimersByTimeAsync(2_000);

    expect(mocks.playAntiPerkBeatSound).not.toHaveBeenCalled();
    expect(screen.getByTestId("anti-perk-position-ball")).not.toBeNull();
  }, 10_000);

  it("stops beatbar activity once the sequence finishes", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    renderOverlay({ activeRound: null, boardSequence: "jackhammer" });
    const callsBefore = mocks.playAntiPerkBeatSound.mock.calls.length;

    await vi.advanceTimersByTimeAsync(16_000);
    expect(screen.queryByTestId("anti-perk-beatbar")).toBeNull();

    const settledCalls = mocks.playAntiPerkBeatSound.mock.calls.length;
    expect(settledCalls).toBeGreaterThanOrEqual(callsBefore);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(mocks.playAntiPerkBeatSound.mock.calls.length).toBe(settledCalls);
  }, 10_000);

  it("does not restart the board-sequence countdown when the completion callback identity changes", async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
    const firstComplete = vi.fn();
    const secondComplete = vi.fn();

    const view = renderOverlay({
      activeRound: null,
      boardSequence: "jackhammer",
      onCompleteBoardSequence: firstComplete,
    });

    expect(screen.getByText("15")).not.toBeNull();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(screen.getByText("14")).not.toBeNull();

    view.rerender(
      <RoundVideoOverlay
        activeRound={null}
        installedRounds={[createInstalledRound()]}
        currentPlayer={undefined}
        intermediaryProbability={0}
        booruSearchPrompt="animated gif webm"
        intermediaryLoadingDurationSec={10}
        intermediaryReturnPauseSec={4}
        onFinishRound={vi.fn()}
        boardSequence="jackhammer"
        onCompleteBoardSequence={secondComplete}
        initialShowAntiPerkBeatbar
      />
    );

    expect(screen.getByText("14")).not.toBeNull();

    expect(screen.queryByText("15")).toBeNull();
    expect(screen.getByText("14")).not.toBeNull();
    expect(firstComplete).not.toHaveBeenCalled();
    expect(secondComplete).not.toHaveBeenCalled();
  }, 10_000);

  it.each([
    "app://external/stash?sourceId=test&target=https%3A%2F%2Fexample.com%2Fscene%2F42%2Fstream",
    "app://external/web-url?target=https%3A%2F%2Fexample.com%2Fwatch",
    "https://example.com/video.mp4",
  ])("offers live beat sync for streamed rounds with a script (%s)", async (videoUri) => {
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({
      actions: [{at: 0, pos: 0}, {at: 500, pos: 100}],
    });
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/test.funscript", { videoUri })],
    });
    const video = container.querySelector("video")!;
    primeVideoElement(video, { duration: 40 });
    fireEvent.loadedMetadata(video);
    openMore();
    fireEvent.click(await screen.findByText("Sync to beat indicator"));
    expect(screen.getByText("Start live sync")).toBeTruthy();
    expect(video.crossOrigin).toBe("anonymous");
    expect(video.src).toMatch(/^app:\/\/external\//);
  });

  it.each([
    { base: 75, saved: null, first: 10015, second: 17975 },
    { base: -20, saved: -20, first: 9940, second: 17900 },
    // A +25 ms manual nudge on a round saved at -20 ms stays in effect.
    { base: 5, saved: -20, first: 9965, second: 17925 },
    { base: -1920, saved: null, first: 8020, second: 16000 },
  ])("tracks live beat drift with base $base and saved offset $saved", async ({base,saved,first,second}) => {
    mocks.handy.connected = true;
    mocks.handy.connectionKey = "conn-key";
    mocks.handy.appApiKey = "app-key";
    mocks.handy.offsetMs = base;
    const actions = Array.from({ length: 200 }, (_, i) => ({
      at: i * 250 + (i % 2 ? 0 : [0, 40, -60, 90, -20, 70, -80][(i / 2) % 7]),
      pos: i % 2 ? 100 : 0,
    }));
    mocks.playback.loadFunscriptTimeline.mockResolvedValue({ actions });
    mocks.playback.getFunscriptPositionAtMs.mockReturnValue(10);
    const session = createAnyHapticsSession();
    vi.mocked(handyRuntime.createHapticsSession).mockResolvedValue(session);
    let shift = 60;
    mocks.scanBeatWindow.mockImplementation(async ({ start, duration }) => ({
      start,
      end: start + duration,
      hits: actions
        .filter((a) => a.pos === 0 && a.at > start && a.at < start + duration)
        .map((a) => a.at + shift),
    }));
    const videoUri = "app://media/%2Ftest.mp4";
    const { container } = renderOverlay({
      installedRounds: [createInstalledRound("round-1", "/test.funscript", { videoUri, funscriptOffsetMs: saved })],
    });
    const video = container.querySelector("video")!;
    const time = primeVideoElement(video, { duration: 40 });
    fireEvent.loadedMetadata(video);
    await waitFor(() =>
      expect(mocks.handy.setSyncStatus).toHaveBeenCalledWith({ synced: true, error: null })
    );
    Object.defineProperty(video, "readyState", { configurable: true, value: 4 });
    Object.defineProperty(video, "paused", { configurable: true, value: false });
    time.value = 10;
    const syncedAt = async (ms: number) =>
      waitFor(() =>
        expect(handyRuntime.sendHapticsSync).toHaveBeenCalledWith(
          expect.anything(),
          session,
          ms,
          1,
          videoUri + ":main",
          actions,
          expect.objectContaining({ forceTimeSync: true })
        )
      );
    const more = openMore();
    const syncButton = await screen.findByText("Sync to beat indicator");
    const resync = container.querySelector('[data-controller-focus-id="round-overlay-resync"]');
    expect(resync?.nextElementSibling?.contains(syncButton)).toBe(true);
    expect(syncButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(syncButton);
    expect(syncButton.getAttribute("aria-expanded")).toBe("true");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByText("Start live sync"));
    await syncedAt(first);
    expect(time.value).toBe(10);
    expect(mocks.scanBeatWindow).toHaveBeenCalledWith(
      expect.objectContaining({ start: 4000, duration: 12000 })
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Stop and undo live sync")).toBeNull();
    shift = 100;
    time.value = 18;
    fireEvent.timeUpdate(video);
    await syncedAt(second);
    expect(document.activeElement).toBe(more);
    openMore();
    fireEvent.click(await screen.findByTitle("Live sync · 100 ms later"));
    fireEvent.click(screen.getByText("Stop and undo live sync"));
    await syncedAt(18000 + base);
    expect(time.value).toBe(18);
    expect(mocks.db.updateResourceFunscriptOffset).not.toHaveBeenCalled();
  });

  it("sets resource offset override when the active round has a saved funscript offset", async () => {
    const installedRound = createInstalledRound("round-1", "/test.funscript", {
      funscriptOffsetMs: 150,
    });

    renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [installedRound],
    });

    await waitFor(() => {
      expect(mocks.handy.setResourceOffsetOverride).toHaveBeenCalledWith(150);
    });
  });

  it("clears resource offset override when the active round has no saved offset", async () => {
    const installedRound = createInstalledRound("round-1", "/test.funscript");

    renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [installedRound],
    });

    await waitFor(() => {
      expect(mocks.handy.setResourceOffsetOverride).toHaveBeenCalledWith(null);
    });
  });

  it("saves offset to round via the save button and shows a success toast", async () => {
    mocks.handy.connected = true;
    mocks.handy.offsetMs = 75;
    const installedRound = createInstalledRound("round-1", "/test.funscript", {
      funscriptOffsetMs: null,
    });

    renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [installedRound],
    });

    await waitFor(() => {
      expect(screen.getByText("Save Offset to Round")).not.toBeNull();
    });

    fireEvent.click(screen.getByText("Save Offset to Round"));

    await waitFor(() => {
      expect(mocks.db.updateResourceFunscriptOffset).toHaveBeenCalledWith(
        expect.objectContaining({ offsetMs: 75 })
      );
    });

    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.stringContaining("Offset saved"),
      "success"
    );
  });

  it("saves offset via Ctrl+Shift+S and shows a success toast", async () => {
    mocks.handy.offsetMs = 120;
    const installedRound = createInstalledRound("round-1", "/test.funscript");

    renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [installedRound],
    });

    await waitFor(() => {
      expect(screen.getByTestId("round-playback-timer")).not.toBeNull();
    });

    fireEvent.keyDown(window, {
      key: "S",
      ctrlKey: true,
      shiftKey: true,
    });

    await waitFor(() => {
      expect(mocks.db.updateResourceFunscriptOffset).toHaveBeenCalledWith(
        expect.objectContaining({ offsetMs: 120 })
      );
    });

    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.stringContaining("Offset saved"),
      "success"
    );
  });

  it("does not save offset via Ctrl+Shift+S outside an active round", async () => {
    mocks.handy.offsetMs = 50;

    renderOverlay({
      activeRound: null,
    });

    fireEvent.keyDown(window, {
      key: "S",
      ctrlKey: true,
      shiftKey: true,
    });

    expect(mocks.db.updateResourceFunscriptOffset).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it("ignores Ctrl+Shift+S when typing in an input element", async () => {
    mocks.handy.offsetMs = 50;
    const installedRound = createInstalledRound("round-1", "/test.funscript");

    renderOverlay({
      activeRound: createActiveRound("round-1"),
      installedRounds: [installedRound],
    });

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    fireEvent.keyDown(input, {
      key: "S",
      ctrlKey: true,
      shiftKey: true,
    });

    expect(mocks.db.updateResourceFunscriptOffset).not.toHaveBeenCalled();

    input.remove();
  });
});
