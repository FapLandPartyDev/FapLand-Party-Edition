import { flushSync } from "react-dom";
import { historyCue, type EditCue } from "./cutMotion";
import { useCutDraft, type CutDraft } from "./drafts";
import {
  useCallback,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useReducer,
  useState,
} from "react";
import { pickConverterVideoResource } from "./sourceResource";
import { useLingui } from "@lingui/react/macro";
import { loadFunscriptTimeline, type FunscriptAction } from "../../game/media/playback";
import { converter } from "../../services/converter";
import { db, type InstalledRound } from "../../services/db";
import { trpc } from "../../services/trpc";
import {
  playConverterAutoDetectSound,
  playConverterMarkInSound,
  playConverterMarkOutSound,
  playConverterSaveSuccessSound,
  playConverterSegmentAddSound,
  playConverterSegmentDeleteSound,
  playConverterValidationErrorSound,
  playSelectSound,
} from "../../utils/audio";
import {
  buildDetectedSegments,
  findAdaptiveDetectionSettings,
  findDetectionSettingsForTargetCount,
  getActionTrimRange,
} from "./detection";
import { applyAutoMetadataToSegments } from "./metadata";
import { CONVERTER_SHORTCUTS, type ConverterShortcutContext, type DeskCommand } from "./shortcuts";
import {
  clamp,
  CONVERTER_AUTO_TRIM_ROUNDS_KEY,
  CONVERTER_MIN_ROUND_KEY,
  CONVERTER_PAUSE_GAP_KEY,
  CONVERTER_TRIM_ALLOWANCE_KEY,
  CONVERTER_ZOOM_KEY,
  createSegmentId,
  DEFAULT_MIN_ROUND_MS,
  DEFAULT_PAUSE_GAP_MS,
  DEFAULT_TRIM_ALLOWANCE_MS,
  DEFAULT_ZOOM_PX_PER_SEC,
  formatMs,
  MAX_ZOOM_PX_PER_SEC,
  MIN_SEGMENT_MS,
  MIN_ZOOM_PX_PER_SEC,
  normalizeDetectionInput,
  normalizeOptionalNumberInput,
  sortSegments,
  segmentsOverlap,
  validateSegments,
  type DragState,
  type HeroOption,
  type InstalledSourceOption,
  type SegmentCutMarkDraft,
  type SegmentDraft,
  type SegmentType,
} from "./types";
import { usePlayableVideoFallback } from "../../hooks/usePlayableVideoFallback";
import { UndoManager } from "../map-editor/UndoManager";
import {
  MIN_ROUND_CUT_MS,
  normalizeRoundCutRanges,
  parseRoundCutRangesJson,
  skipCutIfNeeded,
} from "../../utils/roundCuts";
import {
  adjacentIndex,
  defaultFilters,
  roundIndex,
  searchSources,
  searchIndex,
} from "./sourceSearch";
import { getRoundVideoDurationMs } from "./sourceFilter";

type ConverterSearchParams = {
  sourceRoundId: string;
  heroName: string;
  minimumVideoLengthMinutes: number;
};

export type ConverterStep = "select" | "caching" | "edit";

export type SelectedSourceInfo = {
  kind: "round" | "hero" | "local" | "url";
  id: string;
  name: string;
} | null;

function toWebsiteSourceLabel(videoUri: string): string {
  try {
    const parsed = new URL(videoUri);
    const host = parsed.hostname.replace(/^www\./i, "");
    return host || videoUri;
  } catch {
    return videoUri;
  }
}

export type ConverterState = ReturnType<typeof useConverterState>;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function toCutDrafts(
  cutRangesJson: string | null | undefined,
  startTimeMs: number,
  endTimeMs: number
) {
  return parseRoundCutRangesJson(cutRangesJson, startTimeMs, endTimeMs).map((cut) => ({
    ...cut,
    id: createSegmentId(),
  }));
}

function toCustomRoundName(roundName: string, heroName: string | null | undefined): string | null {
  const normalizedHeroName = heroName?.trim();
  if (!normalizedHeroName) return roundName;
  const escapedHeroName = normalizedHeroName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escapedHeroName}\\s+-\\s+round\\s+\\d+$`, "i").test(roundName.trim())
    ? null
    : roundName;
}

function segmentOverlapsRange(
  segment: Pick<SegmentDraft, "startTimeMs" | "endTimeMs">,
  startTimeMs: number,
  endTimeMs: number
): boolean {
  return startTimeMs < segment.endTimeMs && endTimeMs > segment.startTimeMs;
}

function clampTimeToSegment(
  timeMs: number,
  segment: Pick<SegmentDraft, "startTimeMs" | "endTimeMs">
): number {
  return clamp(timeMs, segment.startTimeMs, segment.endTimeMs);
}

function clampSegmentCutMarkDraft(
  marks: SegmentCutMarkDraft,
  segment: Pick<SegmentDraft, "startTimeMs" | "endTimeMs">
): SegmentCutMarkDraft {
  return {
    markInMs: marks.markInMs === null ? null : clampTimeToSegment(marks.markInMs, segment),
    markOutMs: marks.markOutMs === null ? null : clampTimeToSegment(marks.markOutMs, segment),
  };
}

function hasOverlap(sorted: SegmentDraft[]) {
  return sorted.some((r, i) => i > 0 && segmentsOverlap(sorted[i - 1], r));
}

function getSkippedPreviewTimeSec(timeMs: number, segments: SegmentDraft[]): number | null {
  for (const segment of segments) {
    const skippedToSec = skipCutIfNeeded(timeMs / 1000, segment.cutRanges);
    if (skippedToSec !== null) {
      return skippedToSec;
    }
  }

  return null;
}

function getDefaultSegmentCutMarkDraft(): SegmentCutMarkDraft {
  return {
    markInMs: null,
    markOutMs: null,
  };
}

export function useConverterState(searchParams: ConverterSearchParams) {
  const { t } = useLingui();
  const {
    sourceRoundId: preselectedSourceRoundId,
    heroName: prefilledHeroName,
    minimumVideoLengthMinutes = 0,
  } = searchParams;

  const [step, setStep] = useState<ConverterStep>(
    preselectedSourceRoundId || prefilledHeroName ? "edit" : "select"
  );
  const [selectedSourceInfo, setSelectedSourceInfo] = useState<SelectedSourceInfo>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const targetSegmentCountInputRef = useRef<HTMLInputElement>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const dragAutoScrollFrameRef = useRef<number | null>(null);
  const hasAppliedPreselectedSourceRef = useRef(false);
  const sourceLoadTokenRef = useRef(0);
  // Identifies the latest source selection; results of superseded lookups are ignored.
  const selectionRequestRef = useRef(0);

  const [sourceMode, setSourceMode] = useState<"local" | "installed">("installed");
  const [videoUri, setVideoUri] = useState("");
  const [funscriptUri, setFunscriptUri] = useState<string | null>(null);
  const [allInstalledSourceOptions, setAllInstalledSourceOptions] = useState<
    InstalledSourceOption[]
  >([]);
  const [sourceFilters, setSourceFilters] = useState(defaultFilters);
  const [heroQuery, setHeroQuery] = useState("");
  const [selectedInstalledId, setSelectedInstalledId] = useState("");
  const [heroOptions, setHeroOptions] = useState<HeroOption[]>([]);
  const [selectedHeroId, setSelectedHeroId] = useState("");

  const [durationMs, setDurationMs] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [markInMs, setMarkInMs] = useState<number | null>(null);
  const [markOutMs, setMarkOutMs] = useState<number | null>(null);
  const [segmentCutMarks, setSegmentCutMarks] = useState<Record<string, SegmentCutMarkDraft>>({});

  const [segments, setSegments] = useState<SegmentDraft[]>([]);
  const [editCue, setEditCue] = useState<EditCue | null>(null);
  const [publication, setPublication] = useState<{
    revision: object;
    notice: string;
    visible: boolean;
  } | null>(null);
  const [selectedCutId, setSelectedCutId] = useState<string | null>(null);
  const [selection, setSelectedSegmentId] = useReducer(
    (ids: string[], change: React.SetStateAction<string | null> | { toggle: string }) => {
      if (change && typeof change === "object") {
        const id = change.toggle;
        return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
      }
      const id = typeof change === "function" ? change(ids[0] ?? null) : change;
      return id ? [id] : [];
    },
    []
  );
  const selectedSegmentId = selection[0] ?? null;
  const selectedIds = useMemo(() => new Set(selection), [selection]);
  const [detectedSegments, setDetectedSegments] = useState<SegmentDraft[]>([]);
  const [rawActions, setFunscriptActions] = useState<FunscriptAction[]>([]);
  const [funscriptOffsetMs, setOffset] = useState<number | null>(null);
  const [invertFunscript, setInverted] = useState(false);
  const adjustActions = useCallback(
    (actions: FunscriptAction[]) => {
      if (!funscriptOffsetMs && !invertFunscript) return actions;
      // Playback reads the script at video time plus the resource offset.
      const shifted = actions
        .map(({ at, pos }) => ({
          at: at - (funscriptOffsetMs ?? 0),
          pos: invertFunscript ? 100 - pos : pos,
        }))
        .filter((action) => action.at >= 0);
      // Preserve interpolation across the start of the video.
      const offset = funscriptOffsetMs ?? 0;
      const before = actions[actions.length - shifted.length - 1];
      const first = shifted[0];
      if (before && first?.at > 0) {
        const pos = invertFunscript ? 100 - before.pos : before.pos;
        const fraction = (offset - before.at) / (first.at + offset - before.at);
        shifted.unshift({ at: 0, pos: pos + (first.pos - pos) * fraction });
      }
      return shifted;
    },
    [funscriptOffsetMs, invertFunscript]
  );
  const funscriptActions = useMemo(() => adjustActions(rawActions), [adjustActions, rawActions]);
  const [allowOverlappingSegments, setOverlap] = useState(true);
  const [previewSkipsCuts, setPreviewSkipsCuts] = useState(true);

  const latestSegmentsRef = useRef<SegmentDraft[]>([]);

  const [canUndoState, setCanUndoState] = useState(false);
  const [canRedoState, setCanRedoState] = useState(false);
  const undoManagerRef = useRef(
    new UndoManager<SegmentDraft[]>([], {
      isEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    })
  );
  const syncUndoState = useCallback(() => {
    const manager = undoManagerRef.current;
    setCanUndoState(manager.canUndo());
    setCanRedoState(manager.canRedo());
  }, []);

  const [zoomPxPerSec, setZoomPxPerSec] = useState(DEFAULT_ZOOM_PX_PER_SEC);
  const [pauseGapMs, setPauseGapMs] = useState(DEFAULT_PAUSE_GAP_MS);
  const [minRoundMs, setMinRoundMs] = useState(DEFAULT_MIN_ROUND_MS);
  const [pauseGapDraft, setPauseGapDraft] = useState(`${DEFAULT_PAUSE_GAP_MS}`);
  const [minRoundDraft, setMinRoundDraft] = useState(`${DEFAULT_MIN_ROUND_MS}`);
  const [autoTrimRounds, setAutoTrimRounds] = useState(false);
  const [trimAllowanceMs, setTrimAllowanceMs] = useState(DEFAULT_TRIM_ALLOWANCE_MS);
  const [trimAllowanceDraft, setTrimAllowanceDraft] = useState(`${DEFAULT_TRIM_ALLOWANCE_MS}`);
  const [targetSegmentCountDraft, setTargetSegmentCountDraft] = useState("");
  const [targetDetectionResultSummary, setTargetDetectionResultSummary] = useState<string | null>(
    null
  );

  const [heroName, setHeroName] = useState("");
  const [heroAuthor, setHeroAuthor] = useState("");
  const [heroDescription, setHeroDescription] = useState("");
  const [deleteSourceRound, setDeleteSourceRound] = useState(true);
  const [sourceRoundIdsToReplace, setSourceRoundIdsToReplace] = useState<string[]>([]);

  const [isSaving, setIsSaving] = useState(false);
  const [isConvertingHardMode, setIsConvertingHardMode] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHotkeys, setShowHotkeys] = useState(false);
  const { getVideoSrc, ensurePlayableVideo, handleVideoError } = usePlayableVideoFallback();

  const [cachingUrl, setCachingUrl] = useState<string | null>(null);
  const [cachingProgress, setCachingProgress] = useState<{
    percent: number;
    speedBytesPerSec: number | null;
    etaSeconds: number | null;
    totalBytes: number | null;
    downloadedBytes: number | null;
  } | null>(null);
  const [cachingError, setCachingError] = useState<string | null>(null);
  const cachingAbortRef = useRef(false);

  const [fromLibrary, setFromLibrary] = useState(false);
  const scriptRequest = useRef(0);
  const detectionRequest = useRef(0);
  const pendingScript = useRef<string | null>(null);
  const isCurrentSelection = useRef<SelectedSourceInfo>(null);
  useLayoutEffect(() => {
    isCurrentSelection.current = selectedSourceInfo;
    ++scriptRequest.current;
    ++detectionRequest.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- invalidate previous script data before playback or Save can use it
    setFunscriptActions([]);
    setIsDetecting(false);
    setIsConvertingHardMode(false);
  }, [selectedSourceInfo, funscriptUri]);

  function editScript(offset: number | null, inverted: boolean) {
    ++detectionRequest.current;
    setIsDetecting(false);
    setOffset(offset);
    setInverted(inverted);
    setDetectedSegments([]);
    setTargetDetectionResultSummary(null);
  }

  const replaceScript = useCallback((uri: string | null) => {
    setFunscriptUri(uri);
    setDetectedSegments([]);
    setTargetDetectionResultSummary(null);
  }, []);

  const goToSelectStep = useCallback(() => {
    ++selectionRequestRef.current;
    pendingScript.current = null;
    setPublication(null);
    setEditCue(null);
    setSelectedCutId(null);
    sourceLoadTokenRef.current += 1;
    setStep("select");
    setFromLibrary(false);
    setSelectedSourceInfo(null);
    setVideoUri("");
    setFunscriptUri(null);
    setOffset(null);
    setInverted(false);
    setSelectedInstalledId("");
    setSourceRoundIdsToReplace([]);
    setSegments([]);
    setSegmentCutMarks({});
    setSelectedSegmentId(null);
    setDetectedSegments([]);
    setMarkInMs(null);
    setMarkOutMs(null);
    setDurationMs(0);
    setCurrentTimeMs(0);
    setHeroName("");
    setHeroAuthor("");
    setHeroDescription("");
    setMessage(null);
    setError(null);
    undoManagerRef.current.reset([]);
    syncUndoState();
  }, [syncUndoState]);

  const selectRoundAndEdit = useCallback(
    async (roundId: string, options?: { silent?: boolean; onLoaded?: () => void }) => {
      const requestId = ++selectionRequestRef.current;
      if (isCurrentSelection.current?.kind === "round" && isCurrentSelection.current.id === roundId)
        return;
      setError(null);
      let rounds: Awaited<ReturnType<typeof db.round.findInstalled>>;
      try {
        rounds = await db.round.findInstalled(true);
      } catch (loadError) {
        if (selectionRequestRef.current !== requestId) return;
        console.error("Failed to load the selected round", loadError);
        setError(t`Could not load the selected round.`);
        return;
      }
      if (selectionRequestRef.current !== requestId) return;
      const round = rounds.find((r) => r.id === roundId);
      if (!round) {
        setError(t`Round not found.`);
        return;
      }

      const resource = pickConverterVideoResource(round.resources);
      if (!resource) {
        setError(t`This round has no usable video, so it can't be converted.`);
        return;
      }

      setFromLibrary(true);
      setSelectedSourceInfo({ kind: "round", id: roundId, name: round.name });
      setSourceMode("installed");
      setDeleteSourceRound(true);
      setSelectedInstalledId(roundId);
      setSourceRoundIdsToReplace([roundId]);
      setVideoUri(resource.videoUri);
      setFunscriptUri(resource.funscriptUri ?? null);
      setOffset(resource.funscriptOffsetMs ?? null);
      setInverted(resource.invertFunscript ?? false);
      setHeroName(round.hero?.name ?? round.name);
      setHeroAuthor(round.hero?.author ?? round.author ?? "");
      setHeroDescription(round.hero?.description ?? round.description ?? "");

      let resetSegments: SegmentDraft[] = [];
      if (round.startTime != null && round.endTime != null) {
        const draft: SegmentDraft = {
          id: createSegmentId(),
          startTimeMs: round.startTime,
          endTimeMs: round.endTime,
          cutRanges: toCutDrafts(round.cutRangesJson ?? null, round.startTime, round.endTime),
          type: round.type ?? "Normal",
          customName: toCustomRoundName(round.name, round.hero?.name),
          excludeFromNumbering: round.excludeFromNumbering ?? false,
          bpm: round.bpm ?? null,
          difficulty: round.difficulty ?? null,
          bpmOverride: round.bpm != null,
          difficultyOverride: round.difficulty != null,
        };
        resetSegments = [draft];
        setSegments(resetSegments);
        setSegmentCutMarks({});
        setSelectedSegmentId(draft.id);
      } else {
        setSegments([]);
        setSegmentCutMarks({});
        setSelectedSegmentId(null);
      }

      sourceLoadTokenRef.current += 1;

      setDetectedSegments([]);
      setMarkInMs(null);
      setMarkOutMs(null);
      setCurrentTimeMs(0);
      setDurationMs(0);
      setMessage(null);
      setError(null);
      undoManagerRef.current.reset(resetSegments);
      syncUndoState();
      if (!options?.silent) {
        playSelectSound();
      }
      setStep("edit");
      options?.onLoaded?.();
    },
    [syncUndoState, t]
  );

  const selectHeroAndEdit = useCallback(
    async (heroId: string) => {
      const requestId = ++selectionRequestRef.current;
      setError(null);
      let heroes: Awaited<ReturnType<typeof db.hero.findMany>>;
      let rounds: Awaited<ReturnType<typeof db.round.findInstalled>>;
      try {
        [heroes, rounds] = await Promise.all([db.hero.findMany(), db.round.findInstalled(true)]);
      } catch (loadError) {
        if (selectionRequestRef.current !== requestId) return;
        console.error("Failed to load the selected hero", loadError);
        setError(t`Could not load the selected hero.`);
        return;
      }
      if (selectionRequestRef.current !== requestId) return;
      const hero = heroes.find((h) => h.id === heroId);
      if (!hero) {
        setError(t`Hero not found.`);
        return;
      }

      const attachedRounds = rounds.filter(
        (r) => r.heroId === heroId && pickConverterVideoResource(r.resources) !== null
      );

      if (attachedRounds.length === 0) {
        setError(t`This hero has no rounds with a usable video, so it can't be converted.`);
        return;
      }

      const firstRound = attachedRounds[0];
      const resource = pickConverterVideoResource(firstRound?.resources);
      if (!resource || !firstRound) {
        setError(t`This hero's rounds have no usable video, so it can't be converted.`);
        return;
      }

      const heroRounds = attachedRounds.filter(
        (r) =>
          pickConverterVideoResource(r.resources)?.videoUri === resource.videoUri &&
          r.startTime != null &&
          r.endTime != null &&
          r.endTime > r.startTime
      );
      setFromLibrary(true);
      setSelectedSourceInfo({ kind: "hero", id: heroId, name: hero.name });
      setSourceMode("installed");
      setDeleteSourceRound(true);
      setSelectedInstalledId(firstRound.id);
      setSourceRoundIdsToReplace(heroRounds.map((round) => round.id));
      setVideoUri(resource.videoUri);
      setFunscriptUri(resource.funscriptUri ?? null);
      setOffset(resource.funscriptOffsetMs ?? null);
      setInverted(resource.invertFunscript ?? false);
      setHeroName(hero.name);
      setHeroAuthor(hero.author ?? "");
      setHeroDescription(hero.description ?? "");

      const segmentDrafts: SegmentDraft[] = heroRounds
        .filter((round) => round.startTime != null && round.endTime != null)
        .map((round) => ({
          id: createSegmentId(),
          startTimeMs: round.startTime!,
          endTimeMs: round.endTime!,
          cutRanges: toCutDrafts(round.cutRangesJson ?? null, round.startTime!, round.endTime!),
          type: round.type ?? "Normal",
          customName: toCustomRoundName(round.name, hero.name),
          excludeFromNumbering: round.excludeFromNumbering ?? false,
          bpm: round.bpm ?? null,
          difficulty: round.difficulty ?? null,
          bpmOverride: round.bpm != null,
          difficultyOverride: round.difficulty != null,
        }));
      const sortedSegmentDrafts = sortSegments(segmentDrafts);
      if (hasOverlap(sortedSegmentDrafts)) setOverlap(true);

      sourceLoadTokenRef.current += 1;

      setSegments(sortedSegmentDrafts);
      setSegmentCutMarks({});
      setSelectedSegmentId(sortedSegmentDrafts[0]?.id ?? null);

      setDetectedSegments([]);
      setMarkInMs(null);
      setMarkOutMs(null);
      setCurrentTimeMs(0);
      setDurationMs(0);
      setMessage(
        heroRounds.length < attachedRounds.length
          ? "Only timed rounds from this video are loaded. Other sources are preserved."
          : null
      );
      setError(null);
      undoManagerRef.current.reset(sortedSegmentDrafts);
      syncUndoState();
      playSelectSound();
      setStep("edit");
    },
    [syncUndoState, t]
  );

  /**
   * Scopes selection errors to the current source tab/request: clears the error
   * and invalidates any in-flight round/hero lookup so it can't apply late.
   */
  const resetSourceSelection = useCallback(() => {
    selectionRequestRef.current += 1;
    setError(null);
  }, []);

  const selectLocalAndEdit = useCallback(async () => {
    const requestId = ++selectionRequestRef.current;
    const path = await window.electronAPI.dialog.selectConverterVideoFile();
    if (!path || requestId !== selectionRequestRef.current) return;
    pendingScript.current = funscriptUri;
    setOffset(null);
    setInverted(false);
    sourceLoadTokenRef.current += 1;

    const converted = window.electronAPI.file.convertFileSrc(path);
    setSelectedSourceInfo({
      kind: "local",
      id: path,
      name: path.split(/[/\\]/).pop() ?? "Local file",
    });
    setSourceMode("local");
    setDeleteSourceRound(false);
    setSelectedInstalledId("");
    setSourceRoundIdsToReplace([]);
    setVideoUri(converted);
    setHeroName("");
    setHeroAuthor("");
    setHeroDescription("");
    setSegments([]);
    setSegmentCutMarks({});
    setSelectedSegmentId(null);
    setDetectedSegments([]);
    setMarkInMs(null);
    setMarkOutMs(null);
    setCurrentTimeMs(0);
    setDurationMs(0);
    setMessage("Local video loaded.");
    setError(null);
    undoManagerRef.current.reset([]);
    syncUndoState();
    playSelectSound();
    setStep("edit");
  }, [syncUndoState, funscriptUri]);

  const attachLocalFunscript = useCallback(async () => {
    const request = scriptRequest.current;
    const selection = selectionRequestRef.current;
    const path = await window.electronAPI.dialog.selectConverterFunscriptFile();
    if (!path || request !== scriptRequest.current || selection !== selectionRequestRef.current)
      return;
    const converted = window.electronAPI.file.convertFileSrc(path);
    replaceScript(converted);
    setError(null);
    setMessage("Funscript attached.");
  }, [replaceScript]);

  const attachEroScriptsFunscript = useCallback(
    (nextFunscriptUri: string) => {
      const normalizedFunscriptUri = nextFunscriptUri.trim();
      if (!normalizedFunscriptUri) {
        setError("The downloaded EroScripts funscript is unavailable.");
        return;
      }
      replaceScript(normalizedFunscriptUri);
      setError(null);
      setMessage("EroScripts funscript attached.");
    },
    [replaceScript]
  );

  const convertAttachedFunscriptToHardMode = useCallback(async () => {
    if (!funscriptUri || isConvertingHardMode) return;

    const request = scriptRequest.current;
    setIsConvertingHardMode(true);
    setError(null);
    setMessage(t`Converting attached script to hard mode...`);
    try {
      const converted = await trpc.db.convertFunscriptToHardMode.mutate({ funscriptUri });
      if (request !== scriptRequest.current) return;
      replaceScript(converted.funscriptUri);
      setMessage(t`Hard mode script is ready.`);
      playSelectSound();
    } catch (conversionError) {
      if (request !== scriptRequest.current) return;
      setMessage(null);
      setError(
        conversionError instanceof Error
          ? conversionError.message
          : t`Failed to convert the funscript.`
      );
      playConverterValidationErrorSound();
    } finally {
      if (request === scriptRequest.current) setIsConvertingHardMode(false);
    }
  }, [funscriptUri, isConvertingHardMode, t, replaceScript]);

  const selectWebsiteAndEdit = useCallback(
    async (nextVideoUri: string, nextFunscriptUri: string | null) => {
      selectionRequestRef.current += 1;
      const normalizedVideoUri = nextVideoUri.trim();
      const normalizedFunscriptUri = nextFunscriptUri?.trim() || null;
      if (!normalizedVideoUri) {
        setError("Website video URL is required.");
        return;
      }
      pendingScript.current = normalizedFunscriptUri;
      sourceLoadTokenRef.current += 1;

      setSelectedSourceInfo({
        kind: "url",
        id: normalizedVideoUri,
        name: toWebsiteSourceLabel(normalizedVideoUri),
      });
      setSourceMode("local");
      setDeleteSourceRound(false);
      setSelectedInstalledId("");
      setSourceRoundIdsToReplace([]);
      setVideoUri(normalizedVideoUri);
      setFunscriptUri(normalizedFunscriptUri);
      setOffset(null);
      setInverted(false);
      setHeroName("");
      setHeroAuthor("");
      setHeroDescription("");
      setSegments([]);
      setSegmentCutMarks({});
      setSelectedSegmentId(null);
      setDetectedSegments([]);
      setMarkInMs(null);
      setMarkOutMs(null);
      setCurrentTimeMs(0);
      setDurationMs(0);
      setError(null);
      playSelectSound();

      setCachingUrl(normalizedVideoUri);
      setCachingProgress(null);
      setCachingError(null);
      cachingAbortRef.current = false;
      const token = ++sourceLoadTokenRef.current;
      setStep("caching");

      try {
        await trpc.db.ensureWebsiteVideoCachedForConverter.mutate({ url: normalizedVideoUri });
        if (token === sourceLoadTokenRef.current && !cachingAbortRef.current) {
          setCachingUrl(null);
          setCachingProgress(null);
          setMessage("Website source loaded. Add segments and save as usual.");
          setStep("edit");
        }
      } catch (error) {
        if (token === sourceLoadTokenRef.current && !cachingAbortRef.current) {
          const message = error instanceof Error ? error.message : "Failed to cache website video.";
          setCachingError(message);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (step !== "caching" || !cachingUrl) return;

    let active = true;

    const poll = async () => {
      if (!active || !cachingUrl) return;
      try {
        const progress = await trpc.db.getWebsiteVideoDownloadProgressForUrl.query({
          url: cachingUrl,
        });
        if (active && progress) {
          setCachingProgress({
            percent: progress.percent,
            speedBytesPerSec: progress.speedBytesPerSec,
            etaSeconds: progress.etaSeconds,
            totalBytes: progress.totalBytes,
            downloadedBytes: progress.downloadedBytes,
          });
        }
      } catch {
        // polling error is non-critical
      }
    };

    void poll();
    const interval = setInterval(() => void poll(), 500);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [step, cachingUrl]);

  const cancelCaching = useCallback(async () => {
    cachingAbortRef.current = true;
    if (cachingUrl) {
      try {
        await trpc.db.cancelWebsiteVideoCache.mutate({ url: cachingUrl });
      } catch {
        // cancellation cleanup is best-effort
      }
    }
    setCachingUrl(null);
    setCachingProgress(null);
    setCachingError(null);
    setStep("select");
    setFromLibrary(false);
    setSelectedSourceInfo(null);
    setVideoUri("");
    setFunscriptUri(null);
    setOffset(null);
    setInverted(false);
    setSelectedInstalledId("");
    setSourceRoundIdsToReplace([]);
    setSegments([]);
    setSegmentCutMarks({});
    setSelectedSegmentId(null);
    setDetectedSegments([]);
    setMarkInMs(null);
    setMarkOutMs(null);
    setDurationMs(0);
    setCurrentTimeMs(0);
    setMessage(null);
    setError(null);
  }, [cachingUrl]);

  const retryCaching = useCallback(() => {
    if (!cachingUrl) return;
    setCachingError(null);
    setCachingProgress(null);
    cachingAbortRef.current = false;
    const token = ++sourceLoadTokenRef.current;
    void (async () => {
      try {
        await trpc.db.ensureWebsiteVideoCachedForConverter.mutate({ url: cachingUrl });
        if (token === sourceLoadTokenRef.current && !cachingAbortRef.current) {
          setCachingUrl(null);
          setCachingProgress(null);
          setMessage("Website source loaded. Add segments and save as usual.");
          setStep("edit");
        }
      } catch (error) {
        if (token === sourceLoadTokenRef.current && !cachingAbortRef.current) {
          const message = error instanceof Error ? error.message : "Failed to cache website video.";
          setCachingError(message);
        }
      }
    })();
  }, [cachingUrl]);

  const readTime = useCallback(
    () =>
      videoRef.current?.readyState
        ? Math.round(videoRef.current.currentTime * 1000)
        : currentTimeMs,
    [currentTimeMs]
  );
  const deskCommands = useRef<
    (Record<DeskCommand, () => void> & Partial<Record<string, () => void>>) | null
  >(null);
  const registerDeskCommands = useCallback((commands: typeof deskCommands.current) => {
    deskCommands.current = commands;
  }, []);
  const requestSave = useRef<null | (() => void)>(null);
  const registerSave = useCallback((fn: (() => void) | null) => {
    requestSave.current = fn;
  }, []);
  const snapshot = useMemo<CutDraft | null>(
    () =>
      step === "edit" && selectedSourceInfo && videoUri
        ? {
            source: selectedSourceInfo,
            sourceRoundIdsToReplace,
            videoUri,
            funscriptUri,
            funscriptOffsetMs,
            invertFunscript,
            heroName,
            heroAuthor,
            heroDescription,
            segments,
            selectedCutId,
            selectedSegmentId,
            markInMs,
            markOutMs,
            segmentCutMarks,
            allowOverlappingSegments,
            deleteSourceRound,
            detectedSegments,
          }
        : null,
    [
      step,
      selectedSourceInfo,
      sourceRoundIdsToReplace,
      videoUri,
      funscriptUri,
      funscriptOffsetMs,
      invertFunscript,
      heroName,
      heroAuthor,
      heroDescription,
      segments,
      selectedCutId,
      selectedSegmentId,
      markInMs,
      markOutMs,
      segmentCutMarks,
      allowOverlappingSegments,
      deleteSourceRound,
      detectedSegments,
    ]
  );
  const restoreDraft = useCallback(
    (d: CutDraft, history: { draft: CutDraft }[], cursor: number) => {
      setHeroName(d.heroName);
      setHeroAuthor(d.heroAuthor);
      setHeroDescription(d.heroDescription);
      const script = pendingScript.current ?? d.funscriptUri;
      setFunscriptUri(script);
      setOffset(script === d.funscriptUri ? (d.funscriptOffsetMs ?? null) : null);
      setInverted(script === d.funscriptUri ? (d.invertFunscript ?? false) : false);
      setSegments(d.segments);
      setSelectedSegmentId(d.selectedSegmentId);
      setSelectedCutId(d.selectedCutId ?? null);
      setMarkInMs(d.markInMs);
      setMarkOutMs(d.markOutMs);
      setSegmentCutMarks(d.segmentCutMarks);
      setSourceRoundIdsToReplace(d.sourceRoundIdsToReplace ?? []);
      setSelectedInstalledId(d.sourceRoundIdsToReplace?.[0] ?? "");
      setOverlap(d.allowOverlappingSegments || hasOverlap(sortSegments(d.segments)));
      setDeleteSourceRound(d.deleteSourceRound);
      setDetectedSegments(script === d.funscriptUri ? d.detectedSegments : []);
      setCurrentTimeMs(cursor);
      const manager = undoManagerRef.current;
      manager.reset(history.at(-1)?.draft.segments ?? d.segments);
      for (const rev of [...history].reverse()) manager.push(rev.draft.segments);
      manager.push(d.segments);
      syncUndoState();
      setMessage("Draft restored");
    },
    [syncUndoState]
  );
  const draft = useCutDraft(snapshot, currentTimeMs, restoreDraft, fromLibrary);
  useLayoutEffect(() => {
    if (draft.status !== "saved" || isSaving) ++selectionRequestRef.current;
  }, [draft.status, isSaving]);
  useLayoutEffect(() => {
    if (step !== "caching") pendingScript.current = null;
  }, [step, selectedSourceInfo]);
  const resumeDraft = useCallback((d: CutDraft) => {
    selectionRequestRef.current++;
    sourceLoadTokenRef.current++;
    setFromLibrary(false);
    setSelectedSourceInfo(d.source);
    setSourceMode(d.sourceRoundIdsToReplace?.length ? "installed" : "local");
    setSelectedInstalledId(d.sourceRoundIdsToReplace?.[0] ?? "");
    setSourceRoundIdsToReplace(d.sourceRoundIdsToReplace ?? []);
    setVideoUri(d.videoUri);
    setDurationMs(0);
    setStep("edit");
    setError(null);
  }, []);

  const sortedSegments = useMemo(() => sortSegments(segments), [segments]);

  useLayoutEffect(() => {
    latestSegmentsRef.current = sortedSegments;
  }, [sortedSegments]);
  const selectedSegment = useMemo(
    () => sortedSegments.find((segment) => segment.id === selectedSegmentId) ?? null,
    [sortedSegments, selectedSegmentId]
  );

  const clearSegmentCutMarks = useCallback((segmentId: string) => {
    setSegmentCutMarks((previous) => {
      if (!(segmentId in previous)) return previous;
      const next = { ...previous };
      delete next[segmentId];
      return next;
    });
  }, []);

  const setSegmentCutMark = useCallback(
    (segmentId: string, edge: "markInMs" | "markOutMs") => {
      const segment = sortedSegments.find((entry) => entry.id === segmentId);
      if (!segment) return;

      setSegmentCutMarks((previous) => ({
        ...previous,
        [segmentId]: {
          ...(previous[segmentId] ?? getDefaultSegmentCutMarkDraft()),
          [edge]: clampTimeToSegment(currentTimeMs, segment),
        },
      }));
      setSelectedSegmentId(segmentId);
      setError(null);
    },
    [currentTimeMs, sortedSegments]
  );

  useEffect(() => {
    setSegmentCutMarks((previous) => {
      const next: Record<string, SegmentCutMarkDraft> = {};
      let changed = false;

      for (const segment of sortedSegments) {
        const marks = previous[segment.id];
        if (!marks) continue;
        const clamped = clampSegmentCutMarkDraft(marks, segment);
        next[segment.id] = clamped;
        if (clamped.markInMs !== marks.markInMs || clamped.markOutMs !== marks.markOutMs) {
          changed = true;
        }
      }

      if (!changed && Object.keys(previous).length === Object.keys(next).length) {
        return previous;
      }

      return next;
    });
  }, [sortedSegments]);

  const resolveCutTarget = useCallback(
    (
      startTimeMs: number,
      endTimeMs: number
    ): { segment: SegmentDraft | null; reason: string | null } => {
      const overlappingSegments = sortedSegments.filter((segment) =>
        segmentOverlapsRange(segment, startTimeMs, endTimeMs)
      );

      if (selectedSegmentId) {
        const explicitSegment =
          sortedSegments.find((segment) => segment.id === selectedSegmentId) ?? null;
        if (!explicitSegment) {
          return { segment: null, reason: "Select a segment before adding a cut." };
        }
        if (!segmentOverlapsRange(explicitSegment, startTimeMs, endTimeMs)) {
          return { segment: null, reason: "Cut marks must overlap the selected segment." };
        }
        return { segment: explicitSegment, reason: null };
      }

      if (overlappingSegments.length === 1) {
        return { segment: overlappingSegments[0] ?? null, reason: null };
      }

      if (overlappingSegments.length > 1) {
        return {
          segment: null,
          reason:
            "Select a segment before adding a cut when multiple segments overlap the cut marks.",
        };
      }

      return { segment: null, reason: "Cut marks must overlap the selected segment." };
    },
    [selectedSegmentId, sortedSegments]
  );

  const timelineWidthPx = useMemo(() => {
    if (durationMs <= 0) return 1200;
    return Math.max(1200, Math.ceil((durationMs / 1000) * zoomPxPerSec));
  }, [durationMs, zoomPxPerSec]);

  const canSave =
    heroName.trim().length > 0 &&
    videoUri.trim().length > 0 &&
    sortedSegments.length > 0 &&
    durationMs > 0;
  const sourceSummary =
    sourceMode === "installed"
      ? "Installed source"
      : videoUri.startsWith("http://") || videoUri.startsWith("https://")
        ? "Website source"
        : "Local source";

  const loadInstalledSources = useCallback(async () => {
    const rounds = await db.round.findInstalled(true);
    const options: InstalledSourceOption[] = rounds
      .flatMap((round: InstalledRound) => {
        const resource = pickConverterVideoResource(round.resources);
        if (!resource) return [];
        const heroLabel = round.hero?.name ? ` [${round.hero.name}]` : "";
        return [
          {
            id: round.id,
            heroId: round.heroId ?? null,
            label: `${round.name}${heroLabel}`,
            roundName: round.name,
            startTimeMs: round.startTime ?? null,
            endTimeMs: round.endTime ?? null,
            type: round.type,
            bpm: round.bpm ?? null,
            difficulty: round.difficulty ?? null,
            excludeFromNumbering: round.excludeFromNumbering ?? false,
            cutRangesJson: round.cutRangesJson ?? null,
            videoDurationMs: getRoundVideoDurationMs(round),
            videoUri: resource.videoUri,
            funscriptUri: resource.funscriptUri,
            heroName: round.hero?.name ?? null,
            heroAuthor: round.hero?.author ?? round.author ?? null,
            heroDescription: round.hero?.description ?? round.description ?? null,
            createdAt: round.createdAt,
            updatedAt: round.updatedAt,
          } satisfies InstalledSourceOption,
        ];
      })
      .sort((a, b) => a.label.localeCompare(b.label));
    setAllInstalledSourceOptions(options);
  }, []);

  const loadHeroes = useCallback(async () => {
    const heroes = await db.hero.findMany();
    const options = heroes
      .map((hero) => ({
        id: hero.id,
        label: hero.author?.trim() ? `${hero.name} - ${hero.author}` : hero.name,
        name: hero.name,
        author: hero.author ?? null,
        description: hero.description ?? null,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    setHeroOptions(options);
  }, []);

  /* ─── Init effect ──────────────────────────────────────────────── */

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      try {
        const [
          storedZoom,
          storedPauseGap,
          storedMinRound,
          storedAutoTrimRounds,
          storedTrimAllowance,
        ] = await Promise.all([
          trpc.store.get.query({ key: CONVERTER_ZOOM_KEY }),
          trpc.store.get.query({ key: CONVERTER_PAUSE_GAP_KEY }),
          trpc.store.get.query({ key: CONVERTER_MIN_ROUND_KEY }),
          trpc.store.get.query({ key: CONVERTER_AUTO_TRIM_ROUNDS_KEY }),
          trpc.store.get.query({ key: CONVERTER_TRIM_ALLOWANCE_KEY }),
        ]);

        if (!mounted) return;

        const parsedZoom = Number(storedZoom);
        if (storedZoom != null && Number.isFinite(parsedZoom)) {
          setZoomPxPerSec(clamp(Math.floor(parsedZoom), MIN_ZOOM_PX_PER_SEC, MAX_ZOOM_PX_PER_SEC));
        }

        const parsedPauseGap = Number(storedPauseGap ?? NaN);
        const resolvedPauseGap = Number.isFinite(parsedPauseGap)
          ? Math.max(100, Math.floor(parsedPauseGap))
          : DEFAULT_PAUSE_GAP_MS;
        setPauseGapMs(resolvedPauseGap);
        setPauseGapDraft(`${resolvedPauseGap}`);

        const parsedMinRound = Number(storedMinRound ?? NaN);
        const resolvedMinRound = Number.isFinite(parsedMinRound)
          ? Math.max(500, Math.floor(parsedMinRound))
          : DEFAULT_MIN_ROUND_MS;
        setMinRoundMs(resolvedMinRound);
        setMinRoundDraft(`${resolvedMinRound}`);

        setAutoTrimRounds(storedAutoTrimRounds === true || storedAutoTrimRounds === "true");

        const parsedTrimAllowance =
          storedTrimAllowance === null || storedTrimAllowance === undefined
            ? Number.NaN
            : Number(storedTrimAllowance);
        const resolvedTrimAllowance = Number.isFinite(parsedTrimAllowance)
          ? Math.max(0, Math.floor(parsedTrimAllowance))
          : DEFAULT_TRIM_ALLOWANCE_MS;
        setTrimAllowanceMs(resolvedTrimAllowance);
        setTrimAllowanceDraft(`${resolvedTrimAllowance}`);
      } catch {
        // Keep defaults.
      }

      try {
        await Promise.all([loadInstalledSources(), loadHeroes()]);
      } catch (loadError) {
        console.error("Failed to load converter selections", loadError);
      }
    };

    void load();

    return () => {
      mounted = false;
    };
  }, [loadHeroes, loadInstalledSources]);

  /* ─── Funscript timeline ───────────────────────────────────────── */

  useEffect(() => {
    let cancelled = false;

    const loadTimeline = async () => {
      if (!funscriptUri) {
        setFunscriptActions([]);
        return;
      }

      try {
        const sourceVersion = sourceLoadTokenRef.current;
        const timeline = await loadFunscriptTimeline(funscriptUri);
        if (sourceVersion !== sourceLoadTokenRef.current) return;
        if (cancelled) return;
        setFunscriptActions(timeline?.actions ?? []);
      } catch {
        if (cancelled) return;
        setFunscriptActions([]);
      }
    };

    void loadTimeline();

    return () => {
      cancelled = true;
    };
  }, [funscriptUri, selectedSourceInfo]);

  /* ─── Persistence effects ──────────────────────────────────────── */

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void trpc.store.set
        .mutate({ key: CONVERTER_ZOOM_KEY, value: zoomPxPerSec })
        .catch((storeError) => console.warn("Failed to persist converter zoom", storeError));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [zoomPxPerSec]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void trpc.store.set
        .mutate({ key: CONVERTER_PAUSE_GAP_KEY, value: pauseGapMs })
        .catch((storeError) => console.warn("Failed to persist pause gap", storeError));
      void trpc.store.set
        .mutate({ key: CONVERTER_MIN_ROUND_KEY, value: minRoundMs })
        .catch((storeError) => console.warn("Failed to persist min round", storeError));
      void trpc.store.set
        .mutate({ key: CONVERTER_AUTO_TRIM_ROUNDS_KEY, value: autoTrimRounds })
        .catch((storeError) => console.warn("Failed to persist auto trim rounds", storeError));
      void trpc.store.set
        .mutate({ key: CONVERTER_TRIM_ALLOWANCE_KEY, value: trimAllowanceMs })
        .catch((storeError) => console.warn("Failed to persist trim allowance", storeError));
    }, 300);
    return () => window.clearTimeout(handle);
  }, [autoTrimRounds, minRoundMs, pauseGapMs, trimAllowanceMs]);

  /* ─── Draft commit helpers ─────────────────────────────────────── */

  const commitPauseGapDraft = useCallback(() => {
    const normalized = normalizeDetectionInput(pauseGapDraft, 100, DEFAULT_PAUSE_GAP_MS);
    setPauseGapMs(normalized);
    setPauseGapDraft(`${normalized}`);
    return normalized;
  }, [pauseGapDraft]);

  const commitMinRoundDraft = useCallback(() => {
    const normalized = normalizeDetectionInput(minRoundDraft, 500, DEFAULT_MIN_ROUND_MS);
    setMinRoundMs(normalized);
    setMinRoundDraft(`${normalized}`);
    return normalized;
  }, [minRoundDraft]);

  const commitTrimAllowanceDraft = useCallback(() => {
    const normalized = normalizeDetectionInput(trimAllowanceDraft, 0, DEFAULT_TRIM_ALLOWANCE_MS);
    setTrimAllowanceMs(normalized);
    setTrimAllowanceDraft(`${normalized}`);
    return normalized;
  }, [trimAllowanceDraft]);

  /* ─── Pointer drag for segment edges ───────────────────────────── */

  useEffect(() => {
    const stopAutoScroll = () => {
      if (dragAutoScrollFrameRef.current === null) return;
      window.cancelAnimationFrame(dragAutoScrollFrameRef.current);
      dragAutoScrollFrameRef.current = null;
    };

    const syncDraggedSegment = () => {
      const drag = dragStateRef.current;
      if (!drag || durationMs <= 0) return;

      const scrollLeft = timelineScrollRef.current?.scrollLeft ?? drag.initialScrollLeft;
      const deltaPx = drag.currentPointerX - drag.pointerX + (scrollLeft - drag.initialScrollLeft);
      const deltaMs = Math.round((deltaPx / zoomPxPerSec) * 1000);

      setSegments((previous) => {
        const sorted = sortSegments(previous);
        const index = sorted.findIndex((segment) => segment.id === drag.segmentId);
        if (index < 0) return previous;

        if (!sorted[index]) return previous;
        const segment = { ...sorted[index] };
        sorted[index] = segment;

        const prev = sorted[index - 1];
        const next = sorted[index + 1];
        const prevEnd = allowOverlappingSegments ? 0 : (prev?.endTimeMs ?? 0);
        const nextStart = allowOverlappingSegments ? durationMs : (next?.startTimeMs ?? durationMs);

        if (drag.edge === "start") {
          const firstCutStart = segment.cutRanges[0]?.startTimeMs ?? segment.endTimeMs;
          segment.startTimeMs = clamp(
            drag.initialStartTimeMs + deltaMs,
            prevEnd,
            Math.min(segment.endTimeMs - MIN_SEGMENT_MS, firstCutStart - MIN_SEGMENT_MS)
          );
        } else {
          const lastCutEnd =
            segment.cutRanges[segment.cutRanges.length - 1]?.endTimeMs ?? segment.startTimeMs;
          segment.endTimeMs = clamp(
            drag.initialEndTimeMs + deltaMs,
            Math.max(segment.startTimeMs + MIN_SEGMENT_MS, lastCutEnd + MIN_SEGMENT_MS),
            nextStart
          );
        }

        return [...sorted];
      });
    };

    const stepAutoScroll = () => {
      const drag = dragStateRef.current;
      const scrollContainer = timelineScrollRef.current;
      if (!drag || !scrollContainer || durationMs <= 0) {
        stopAutoScroll();
        return;
      }

      const rect = scrollContainer.getBoundingClientRect();
      const edgeThresholdPx = 64;
      const maxStepPx = 18;

      let scrollDelta = 0;
      if (drag.currentPointerX < rect.left + edgeThresholdPx) {
        const ratio = (rect.left + edgeThresholdPx - drag.currentPointerX) / edgeThresholdPx;
        scrollDelta = -Math.ceil(Math.min(1, ratio) * maxStepPx);
      } else if (drag.currentPointerX > rect.right - edgeThresholdPx) {
        const ratio = (drag.currentPointerX - (rect.right - edgeThresholdPx)) / edgeThresholdPx;
        scrollDelta = Math.ceil(Math.min(1, ratio) * maxStepPx);
      }

      if (scrollDelta !== 0) {
        const maxScrollLeft = Math.max(
          0,
          scrollContainer.scrollWidth - scrollContainer.clientWidth
        );
        const nextScrollLeft = clamp(scrollContainer.scrollLeft + scrollDelta, 0, maxScrollLeft);
        if (nextScrollLeft !== scrollContainer.scrollLeft) {
          scrollContainer.scrollLeft = nextScrollLeft;
          syncDraggedSegment();
          dragAutoScrollFrameRef.current = window.requestAnimationFrame(stepAutoScroll);
          return;
        }
      }

      stopAutoScroll();
    };

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || durationMs <= 0) return;

      event.preventDefault();
      drag.currentPointerX = event.clientX;
      syncDraggedSegment();
      if (dragAutoScrollFrameRef.current === null) {
        dragAutoScrollFrameRef.current = window.requestAnimationFrame(stepAutoScroll);
      }
    };

    const onPointerUp = () => {
      stopAutoScroll();
      if (dragStateRef.current) {
        undoManagerRef.current.push(latestSegmentsRef.current);
        syncUndoState();
      }
      dragStateRef.current = null;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    return () => {
      stopAutoScroll();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [allowOverlappingSegments, durationMs, syncUndoState, zoomPxPerSec]);

  /* ─── Zoom helpers ─────────────────────────────────────────────── */

  const setTimelineZoom = useCallback(
    (next: number) => {
      const clamped = clamp(Math.floor(next), MIN_ZOOM_PX_PER_SEC, MAX_ZOOM_PX_PER_SEC);
      if (clamped === zoomPxPerSec) return;

      setZoomPxPerSec(clamped);
    },
    [zoomPxPerSec]
  );

  const zoomByFactor = useCallback(
    (factor: number) => {
      const next = clamp(
        factor > 1 ? Math.ceil(zoomPxPerSec * factor) : Math.floor(zoomPxPerSec * factor),
        MIN_ZOOM_PX_PER_SEC,
        MAX_ZOOM_PX_PER_SEC
      );
      setTimelineZoom(next);
    },
    [setTimelineZoom, zoomPxPerSec]
  );

  /* ─── Seek / playback ──────────────────────────────────────────── */

  const seekToMs = useCallback(
    (timeMs: number) => {
      const safe = clamp(Math.floor(timeMs), 0, Math.max(0, durationMs));
      const video = videoRef.current;
      if (video && video.readyState > 0) {
        video.currentTime = safe / 1000;
      }
      setCurrentTimeMs(safe);
    },
    [durationMs]
  );

  const syncPreviewTimeMs = useCallback(
    (timeMs: number) => {
      const video = videoRef.current;
      const previewSegments =
        selectedSegment &&
        timeMs >= selectedSegment.startTimeMs &&
        timeMs < selectedSegment.endTimeMs
          ? [selectedSegment]
          : sortedSegments;
      const skippedToSec = previewSkipsCuts
        ? getSkippedPreviewTimeSec(timeMs, previewSegments)
        : null;
      if (video && skippedToSec !== null && !video.paused) {
        // A previous round’s exclusion must never jump over the selected round’s entry.
        const skippedToMs = Math.min(
          Math.round(skippedToSec * 1000),
          selectedSegment && timeMs < selectedSegment.startTimeMs
            ? selectedSegment.startTimeMs
            : Infinity
        );
        video.currentTime = skippedToMs / 1000;
        setCurrentTimeMs(skippedToMs);
        return;
      }

      setCurrentTimeMs(timeMs);
    },
    [previewSkipsCuts, sortedSegments, selectedSegment]
  );

  const jumpToRandomPoint = useCallback(() => {
    if (durationMs <= 0) {
      setError("Load a source video before jumping.");
      playConverterValidationErrorSound();
      return;
    }

    const targetMs = Math.floor(Math.random() * durationMs);
    seekToMs(targetMs);
    setError(null);
    setMessage(`Jumped to ${formatMs(targetMs)}.`);
    playSelectSound();
  }, [durationMs, seekToMs]);

  const togglePlayback = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      try {
        await video.play();
      } catch (playError) {
        console.error("Failed to play converter video", playError);
      }
      return;
    }

    video.pause();
  }, []);

  /* ─── Segment auto-metadata ────────────────────────────────────── */

  const withAutoMetadata = useCallback(
    <T extends SegmentDraft>(nextSegments: T[]): T[] =>
      applyAutoMetadataToSegments(nextSegments, funscriptActions) as T[],
    [funscriptActions]
  );

  useEffect(() => {
    setSegments((previous) => sortSegments(withAutoMetadata(previous)));
  }, [withAutoMetadata]);

  /* ─── Segment CRUD ─────────────────────────────────────────────── */

  const applySegments = useCallback(
    (nextSegments: SegmentDraft[], pushUndo = true) => {
      if (durationMs <= 0) {
        setError("Load a source video before editing segments.");
        playConverterValidationErrorSound();
        return false;
      }

      const issue = validateSegments(nextSegments, durationMs, {
        allowOverlaps: allowOverlappingSegments,
      });
      if (issue) {
        setError(issue);
        playConverterValidationErrorSound();
        return false;
      }

      setError(null);
      const sorted = sortSegments(withAutoMetadata(nextSegments));
      if (pushUndo) {
        undoManagerRef.current.push(sorted);
        syncUndoState();
      }
      setSegments(sorted);
      return true;
    },
    [allowOverlappingSegments, durationMs, syncUndoState, withAutoMetadata]
  );

  const addSegmentFromMarks = useCallback(() => {
    if (markInMs === null || markOutMs === null) {
      setError("Set both IN and OUT marks before adding a segment.");
      playConverterValidationErrorSound();
      return;
    }

    const startTimeMs = Math.min(markInMs, markOutMs);
    const endTimeMs = Math.max(markInMs, markOutMs);
    if (endTimeMs - startTimeMs < MIN_SEGMENT_MS) {
      setError("Segment is too short.");
      playConverterValidationErrorSound();
      return;
    }

    const candidate: SegmentDraft = {
      id: createSegmentId(),
      startTimeMs,
      endTimeMs,
      cutRanges: [],
      type: "Normal",
      customName: null,
      excludeFromNumbering: false,
      bpm: null,
      difficulty: null,
      bpmOverride: false,
      difficultyOverride: false,
    };

    const next = [...segments, candidate];
    if (!applySegments(next)) return;

    setEditCue({ kind: "create", id: candidate.id });
    setSelectedSegmentId(candidate.id);
    setMarkInMs(null);
    setMarkOutMs(null);
    setMessage(`Segment added (${formatMs(startTimeMs)} - ${formatMs(endTimeMs)}).`);
    playConverterSegmentAddSound();
  }, [applySegments, markInMs, markOutMs, segments]);

  const applyCutToSegment = useCallback(
    (
      segmentId: string,
      startTimeMs: number,
      endTimeMs: number,
      source: "global" | "local" | "invasion"
    ) => {
      const targetSegment = segments.find((segment) => segment.id === segmentId) ?? null;
      if (!targetSegment) {
        setError(
          source === "local"
            ? "Segment timeline is no longer available."
            : "Select a segment before adding a cut."
        );
        playConverterValidationErrorSound();
        return false;
      }

      const invasion = source === "invasion";
      if (invasion) {
        const fail = (reason: string) => {
          setError(reason);
          playConverterValidationErrorSound();
          return false;
        };
        if (targetSegment.type === "Interjection")
          return fail("Select the source round, not an invasion.");
        if (startTimeMs < targetSegment.startTimeMs || endTimeMs > targetSegment.endTimeMs)
          return fail("Keep both invasion marks inside the selected round.");
        if (
          targetSegment.cutRanges.some(
            (c) => c.startTimeMs < endTimeMs && c.endTimeMs > startTimeMs
          )
        )
          return fail("The invasion overlaps an existing cut. Mark footage still in the round.");
        if (
          !allowOverlappingSegments &&
          startTimeMs > targetSegment.startTimeMs &&
          endTimeMs < targetSegment.endTimeMs
        )
          return fail("Enable Overlap to place an invasion inside this round.");
      }
      let boundedStartTimeMs = clamp(
        startTimeMs,
        targetSegment.startTimeMs,
        targetSegment.endTimeMs
      );
      let boundedEndTimeMs = clamp(endTimeMs, targetSegment.startTimeMs, targetSegment.endTimeMs);
      // Trimming into an existing exclusion consumes the entire connected cut.
      const cuts = [...targetSegment.cutRanges].sort((a, b) => a.startTimeMs - b.startTimeMs);
      if (boundedStartTimeMs === targetSegment.startTimeMs) {
        for (const cut of cuts)
          if (cut.startTimeMs <= boundedEndTimeMs)
            boundedEndTimeMs = Math.max(boundedEndTimeMs, cut.endTimeMs);
      }
      if (boundedEndTimeMs === targetSegment.endTimeMs) {
        for (const cut of cuts.reverse())
          if (cut.endTimeMs >= boundedStartTimeMs)
            boundedStartTimeMs = Math.min(boundedStartTimeMs, cut.startTimeMs);
      }

      if (
        boundedStartTimeMs <= targetSegment.startTimeMs &&
        boundedEndTimeMs >= targetSegment.endTimeMs
      ) {
        if (invasion) {
          setError("An invasion must leave some footage in the source round.");
          playConverterValidationErrorSound();
          return false;
        }
        const next = segments.filter((segment) => segment.id !== targetSegment.id);
        const sorted = sortSegments(withAutoMetadata(next));
        undoManagerRef.current.push(sorted);
        syncUndoState();
        setSegments(sorted);
        setSegmentCutMarks((previous) => {
          if (!(targetSegment.id in previous)) return previous;
          const nextMarks = { ...previous };
          delete nextMarks[targetSegment.id];
          return nextMarks;
        });
        if (selectedSegmentId === targetSegment.id) {
          setSelectedSegmentId(sorted[0]?.id ?? null);
        }
        setMessage(
          `Segment cut out (${formatMs(targetSegment.startTimeMs)} - ${formatMs(targetSegment.endTimeMs)}).`
        );
        setError(null);
        playConverterSegmentDeleteSound();
        return true;
      }

      let nextSelectedSegment: SegmentDraft = targetSegment;
      if (boundedStartTimeMs <= targetSegment.startTimeMs) {
        nextSelectedSegment = {
          ...targetSegment,
          startTimeMs: boundedEndTimeMs,
          cutRanges: targetSegment.cutRanges.filter((cut) => cut.endTimeMs > boundedEndTimeMs),
        };
      } else if (boundedEndTimeMs >= targetSegment.endTimeMs) {
        nextSelectedSegment = {
          ...targetSegment,
          endTimeMs: boundedStartTimeMs,
          cutRanges: targetSegment.cutRanges.filter((cut) => cut.startTimeMs < boundedStartTimeMs),
        };
      } else {
        const normalizedCuts = normalizeRoundCutRanges(
          [
            ...targetSegment.cutRanges,
            { id: createSegmentId(), startTimeMs: boundedStartTimeMs, endTimeMs: boundedEndTimeMs },
          ],
          targetSegment.startTimeMs,
          targetSegment.endTimeMs
        ).map((cut) => ({ ...cut, id: createSegmentId() }));
        nextSelectedSegment = { ...targetSegment, cutRanges: normalizedCuts };
      }

      const next = segments.map((segment) =>
        segment.id === targetSegment.id ? nextSelectedSegment : segment
      );
      if (invasion) {
        const extracted: SegmentDraft = {
          id: createSegmentId(),
          invasionOf: targetSegment.id,
          type: "Interjection",
          startTimeMs,
          endTimeMs,
          cutRanges: [],
          customName: null,
          excludeFromNumbering: false,
          bpm: null,
          difficulty: null,
          bpmOverride: false,
          difficultyOverride: false,
        };
        // One validated update gives the cut and new round a single undo entry.
        if (!applySegments([...next, extracted])) return false;
        setEditCue({ kind: "create", id: extracted.id });
        setSelectedSegmentId(extracted.id);
        setSelectedCutId(null);
        setMarkInMs(null);
        setMarkOutMs(null);
        setMessage("Invasion added as an Interjection on the next lane.");
        playConverterSegmentAddSound();
        return true;
      }
      if (!applySegments(next)) return false;

      // Normalization can merge several existing cuts and regenerates their IDs.
      const added = nextSelectedSegment.cutRanges.find(
        (c) => c.startTimeMs <= boundedStartTimeMs && c.endTimeMs >= boundedEndTimeMs
      );
      setSelectedCutId(added?.id ?? null);
      setMessage(`Cut added (${formatMs(boundedStartTimeMs)} - ${formatMs(boundedEndTimeMs)}).`);
      setError(null);
      playConverterSegmentAddSound();
      return true;
    },
    [
      allowOverlappingSegments,
      applySegments,
      segments,
      selectedSegmentId,
      syncUndoState,
      withAutoMetadata,
    ]
  );

  const cutMarkedRange = useCallback(
    (source: "global" | "invasion") => {
      if (markInMs === null || markOutMs === null) {
        setError("Set both IN and OUT marks before adding a cut.");
        playConverterValidationErrorSound();
        return;
      }

      const startTimeMs = Math.min(markInMs, markOutMs);
      const endTimeMs = Math.max(markInMs, markOutMs);
      if (endTimeMs - startTimeMs < MIN_ROUND_CUT_MS) {
        setError("Cut is too short.");
        playConverterValidationErrorSound();
        return;
      }

      const { segment: targetSegment, reason } = resolveCutTarget(startTimeMs, endTimeMs);
      if (!targetSegment || reason) {
        setError(reason ?? "Select a segment before adding a cut.");
        playConverterValidationErrorSound();
        return;
      }

      return applyCutToSegment(targetSegment.id, startTimeMs, endTimeMs, source);
    },
    [applyCutToSegment, markInMs, markOutMs, resolveCutTarget]
  );
  const addCutFromMarks = useCallback(() => cutMarkedRange("global"), [cutMarkedRange]);
  const extractInvasion = useCallback(() => cutMarkedRange("invasion"), [cutMarkedRange]);

  const addCutToSegmentFromLocalMarks = useCallback(
    (segmentId: string) => {
      const marks = segmentCutMarks[segmentId] ?? getDefaultSegmentCutMarkDraft();
      if (marks.markInMs === null || marks.markOutMs === null) {
        setError("Set both local cut IN and OUT marks before cutting this segment.");
        playConverterValidationErrorSound();
        return;
      }

      const startTimeMs = Math.min(marks.markInMs, marks.markOutMs);
      const endTimeMs = Math.max(marks.markInMs, marks.markOutMs);
      if (endTimeMs - startTimeMs < MIN_ROUND_CUT_MS) {
        setError("Cut is too short.");
        playConverterValidationErrorSound();
        return;
      }

      const applied = applyCutToSegment(segmentId, startTimeMs, endTimeMs, "local");
      if (!applied) return;

      clearSegmentCutMarks(segmentId);
    },
    [applyCutToSegment, clearSegmentCutMarks, segmentCutMarks]
  );

  const removeCut = useCallback(
    (segmentId: string, cutId: string) => {
      const next = segments.map((segment) =>
        segment.id === segmentId
          ? { ...segment, cutRanges: segment.cutRanges.filter((cut) => cut.id !== cutId) }
          : segment
      );
      if (!applySegments(next)) return;
      setMessage("Cut removed.");
      setError(null);
      playConverterSegmentDeleteSound();
    },
    [applySegments, segments]
  );

  const removeSegment = useCallback(
    (segmentId: string) => {
      const removed = selectedIds.has(segmentId) ? selectedIds : new Set([segmentId]);
      const next = segments.filter((segment) => !removed.has(segment.id));
      const sorted = sortSegments(withAutoMetadata(next));
      undoManagerRef.current.push(sorted);
      syncUndoState();
      setSegments(sorted);
      removed.forEach(clearSegmentCutMarks);
      if (selectedSegmentId && removed.has(selectedSegmentId)) {
        setSelectedSegmentId(next[0]?.id ?? null);
      }
      playConverterSegmentDeleteSound();
    },
    [
      clearSegmentCutMarks,
      segments,
      selectedIds,
      selectedSegmentId,
      syncUndoState,
      withAutoMetadata,
    ]
  );

  const setSegmentType = useCallback(
    (segmentId: string, type: SegmentType) => {
      setSegments((previous) => {
        const next = previous.map((segment) =>
          (selectedIds.has(segmentId) ? selectedIds.has(segment.id) : segment.id === segmentId)
            ? { ...segment, type }
            : segment
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [selectedIds, syncUndoState]
  );

  const setSegmentCustomName = useCallback(
    (segmentId: string, customName: string) => {
      setSegments((previous) => {
        const next = previous.map((segment) =>
          segment.id === segmentId ? { ...segment, customName } : segment
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState]
  );

  const setSegmentExcludeFromNumbering = useCallback(
    (segmentId: string, excludeFromNumbering: boolean) => {
      setSegments((previous) => {
        const next = previous.map((segment) =>
          segment.id === segmentId ? { ...segment, excludeFromNumbering } : segment
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState]
  );

  const setSegmentBpm = useCallback(
    (segmentId: string, rawValue: string) => {
      const bpm = normalizeOptionalNumberInput(rawValue, 1, 400, true);
      setSegments((previous) => {
        const next = previous.map((segment) =>
          segment.id === segmentId ? { ...segment, bpm, bpmOverride: true } : segment
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState]
  );

  const resetSegmentBpm = useCallback(
    (segmentId: string) => {
      setSegments((previous) => {
        const next = sortSegments(
          withAutoMetadata(
            previous.map((segment) =>
              segment.id === segmentId ? { ...segment, bpmOverride: false } : segment
            )
          )
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState, withAutoMetadata]
  );

  const setSegmentDifficulty = useCallback(
    (segmentId: string, rawValue: string) => {
      const difficulty = normalizeOptionalNumberInput(rawValue, 1, 5, true);
      setSegments((previous) => {
        const next = previous.map((segment) =>
          segment.id === segmentId ? { ...segment, difficulty, difficultyOverride: true } : segment
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState]
  );

  const resetSegmentDifficulty = useCallback(
    (segmentId: string) => {
      setSegments((previous) => {
        const next = sortSegments(
          withAutoMetadata(
            previous.map((segment) =>
              segment.id === segmentId ? { ...segment, difficultyOverride: false } : segment
            )
          )
        );
        undoManagerRef.current.push(next);
        syncUndoState();
        return next;
      });
    },
    [syncUndoState, withAutoMetadata]
  );

  const updateSegmentTiming = useCallback(
    (segmentId: string, startTimeMs: number, endTimeMs: number) => {
      const next = segments.map((segment) =>
        segment.id === segmentId
          ? { ...segment, startTimeMs: Math.floor(startTimeMs), endTimeMs: Math.floor(endTimeMs) }
          : segment
      );
      void applySegments(next);
    },
    [applySegments, segments]
  );

  const nudgeSelectedSegment = useCallback(
    (amountMs: number) => {
      if (!selectedSegment) return;
      updateSegmentTiming(
        selectedSegment.id,
        selectedSegment.startTimeMs,
        selectedSegment.endTimeMs + amountMs
      );
    },
    [selectedSegment, updateSegmentTiming]
  );

  const moveSelectedSegmentStartToPlayhead = useCallback(() => {
    const currentTimeMs = readTime();
    if (!selectedSegment) return;

    const sorted = sortSegments(segments);
    const index = sorted.findIndex((segment) => segment.id === selectedSegment.id);
    if (index < 0) return;

    const previousSegment = sorted[index - 1];
    const nextStartTimeMs = clamp(
      currentTimeMs,
      allowOverlappingSegments ? 0 : (previousSegment?.endTimeMs ?? 0),
      selectedSegment.endTimeMs - MIN_SEGMENT_MS
    );

    updateSegmentTiming(selectedSegment.id, nextStartTimeMs, selectedSegment.endTimeMs);
  }, [allowOverlappingSegments, readTime, segments, selectedSegment, updateSegmentTiming]);

  const moveSelectedSegmentEndToPlayhead = useCallback(() => {
    const currentTimeMs = readTime();
    if (!selectedSegment) return;

    const sorted = sortSegments(segments);
    const index = sorted.findIndex((segment) => segment.id === selectedSegment.id);
    if (index < 0) return;

    const nextSegment = sorted[index + 1];
    const nextEndTimeMs = clamp(
      currentTimeMs,
      selectedSegment.startTimeMs + MIN_SEGMENT_MS,
      allowOverlappingSegments ? durationMs : (nextSegment?.startTimeMs ?? durationMs)
    );

    updateSegmentTiming(selectedSegment.id, selectedSegment.startTimeMs, nextEndTimeMs);
  }, [
    allowOverlappingSegments,
    readTime,
    durationMs,
    segments,
    selectedSegment,
    updateSegmentTiming,
  ]);

  const mergeSegmentWithNext = useCallback(
    (segmentId: string) => {
      const sorted = sortSegments(segments);
      const index = sorted.findIndex((segment) => segment.id === segmentId);
      const group =
        selectedIds.has(segmentId) && selectedIds.size > 1
          ? sorted.filter((segment) => selectedIds.has(segment.id))
          : sorted.slice(index, index + 2);
      const [current, next] = group;
      if (index < 0 || !current || !next) {
        setError("This segment has no next segment to merge with.");
        playConverterValidationErrorSound();
        return;
      }
      const endTimeMs = Math.max(...group.map((segment) => segment.endTimeMs));
      const merged: SegmentDraft = {
        ...current,
        endTimeMs,
        cutRanges: normalizeRoundCutRanges(
          group.flatMap((segment) => segment.cutRanges),
          current.startTimeMs,
          endTimeMs
        ).map((c) => ({ ...c, id: createSegmentId() })),
      };
      const members = new Set(group);
      const nextSegments = sorted.flatMap((segment) =>
        segment === current ? [merged] : members.has(segment) ? [] : [segment]
      );
      if (!applySegments(nextSegments)) return;

      group.forEach((segment) => clearSegmentCutMarks(segment.id));
      setEditCue({
        kind: "merge",
        id: merged.id,
        fraction: (next.startTimeMs - merged.startTimeMs) / (merged.endTimeMs - merged.startTimeMs),
      });
      setSelectedSegmentId(merged.id);
      setMessage(`Merged ${group.length} rounds.`);
      setError(null);
      playConverterSegmentAddSound();
    },
    [applySegments, clearSegmentCutMarks, segments, selectedIds]
  );

  const splitSegmentAtPlayhead = useCallback(() => {
    const currentTimeMs = readTime();
    const containingSelectedSegment =
      selectedSegment &&
      currentTimeMs > selectedSegment.startTimeMs &&
      currentTimeMs < selectedSegment.endTimeMs
        ? selectedSegment
        : null;
    const segmentToSplit =
      containingSelectedSegment ??
      segments.find(
        (segment) => currentTimeMs > segment.startTimeMs && currentTimeMs < segment.endTimeMs
      ) ??
      null;

    if (!segmentToSplit) {
      setError("Move the playhead inside a segment to split it.");
      playConverterValidationErrorSound();
      return;
    }

    if (
      segmentToSplit.cutRanges.some(
        (cut) => currentTimeMs > cut.startTimeMs && currentTimeMs < cut.endTimeMs
      )
    ) {
      setError("Move the playhead outside a cut before splitting.");
      playConverterValidationErrorSound();
      return;
    }

    const leftDurationMs = currentTimeMs - segmentToSplit.startTimeMs;
    const rightDurationMs = segmentToSplit.endTimeMs - currentTimeMs;
    if (leftDurationMs < MIN_SEGMENT_MS || rightDurationMs < MIN_SEGMENT_MS) {
      setError("Both split segments must be at least 100 ms long.");
      playConverterValidationErrorSound();
      return;
    }

    const splitSegment: SegmentDraft = {
      ...segmentToSplit,
      id: createSegmentId(),
      startTimeMs: currentTimeMs,
      cutRanges: segmentToSplit.cutRanges.filter((cut) => cut.startTimeMs >= currentTimeMs),
    };
    const nextSegments = segments.flatMap((segment) =>
      segment.id === segmentToSplit.id
        ? [
            {
              ...segment,
              endTimeMs: currentTimeMs,
              cutRanges: segment.cutRanges.filter((cut) => cut.endTimeMs <= currentTimeMs),
            },
            splitSegment,
          ]
        : [segment]
    );
    if (!applySegments(nextSegments)) return;

    clearSegmentCutMarks(segmentToSplit.id);
    setEditCue({ kind: "split", left: segmentToSplit.id, right: splitSegment.id });
    setSelectedSegmentId(splitSegment.id);
    setMessage(`Split segment at ${formatMs(currentTimeMs)}.`);
    setError(null);
    playConverterSegmentAddSound();
  }, [applySegments, clearSegmentCutMarks, readTime, segments, selectedSegment]);

  const focusTargetSegmentCountInput = useCallback(() => {
    const input = targetSegmentCountInputRef.current;
    if (!input) {
      window.dispatchEvent(new Event("converter:detect"));
      return;
    }
    input.focus();
    input.select();
  }, []);

  const focusTargetSegmentCountInputSoon = useCallback(() => {
    window.setTimeout(() => focusTargetSegmentCountInput(), 0);
  }, [focusTargetSegmentCountInput]);

  const clearMarks = useCallback(() => {
    if (markInMs === null && markOutMs === null) return false;
    setMarkInMs(null);
    setMarkOutMs(null);
    setMessage("Cleared IN/OUT marks.");
    setError(null);
    return true;
  }, [markInMs, markOutMs]);

  const clearSelection = useCallback(() => {
    if (!selectedSegmentId) return false;
    setSelectedSegmentId(null);
    setMessage("Cleared selected segment.");
    setError(null);
    return true;
  }, [selectedSegmentId]);

  const setSegmentCutMarkIn = useCallback(
    (segmentId: string) => {
      setSegmentCutMark(segmentId, "markInMs");
      playConverterMarkInSound();
    },
    [setSegmentCutMark]
  );

  const setSegmentCutMarkOut = useCallback(
    (segmentId: string) => {
      setSegmentCutMark(segmentId, "markOutMs");
      playConverterMarkOutSound();
    },
    [setSegmentCutMark]
  );

  const handleUndo = useCallback(() => {
    const nextState = undoManagerRef.current.undo();
    if (!nextState) {
      playConverterValidationErrorSound();
      return;
    }
    const parent = latestSegmentsRef.current.find((r) => r.id === selectedSegmentId)?.invasionOf;
    setEditCue(historyCue(latestSegmentsRef.current, nextState));
    setSegments(nextState);
    if (hasOverlap(sortSegments(nextState))) setOverlap(true);
    setSelectedSegmentId((id) =>
      nextState.some((r) => r.id === id)
        ? id
        : (nextState.find((r) => r.id === parent)?.id ?? nextState[0]?.id ?? null)
    );
    setSegmentCutMarks((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([segmentId]) =>
          nextState.some((segment) => segment.id === segmentId)
        )
      )
    );
    syncUndoState();
    setMessage("Undo.");
    setError(null);
    playSelectSound();
  }, [selectedSegmentId, syncUndoState]);

  const handleRedo = useCallback(() => {
    const nextState = undoManagerRef.current.redo();
    if (!nextState) {
      playConverterValidationErrorSound();
      return;
    }
    setEditCue(historyCue(latestSegmentsRef.current, nextState));
    setSegments(nextState);
    if (hasOverlap(sortSegments(nextState))) setOverlap(true);
    setSelectedSegmentId((id) =>
      nextState.some((r) => r.id === id) ? id : (nextState[0]?.id ?? null)
    );
    setSegmentCutMarks((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([segmentId]) =>
          nextState.some((segment) => segment.id === segmentId)
        )
      )
    );
    syncUndoState();
    setMessage("Redo.");
    setError(null);
    playSelectSound();
  }, [syncUndoState]);

  const toggleHotkeys = useCallback(() => {
    setShowHotkeys((previous) => {
      const next = !previous;
      setMessage(next ? "Shortcut overlay shown." : "Shortcut overlay hidden.");
      setError(null);
      return next;
    });
  }, []);

  const showHotkeysOverlay = useCallback(() => {
    setShowHotkeys(true);
    setMessage("Shortcut overlay shown.");
    setError(null);
  }, []);

  const hideHotkeysOverlay = useCallback(() => {
    setShowHotkeys(false);
    setMessage("Shortcut overlay hidden.");
    setError(null);
  }, []);

  const clearTransientEditorState = useCallback(() => {
    if (showHotkeys) {
      hideHotkeysOverlay();
      return;
    }

    if (clearMarks()) return;
    clearSelection();
  }, [clearMarks, clearSelection, hideHotkeysOverlay, showHotkeys]);

  const selectNextSegment = useCallback(() => {
    if (sortedSegments.length === 0) {
      setError("No segments available to select.");
      playConverterValidationErrorSound();
      return;
    }

    const currentIndex = sortedSegments.findIndex((segment) => segment.id === selectedSegmentId);
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % sortedSegments.length;
    const nextSegment = sortedSegments[nextIndex];
    if (!nextSegment) return;
    setSelectedSegmentId(nextSegment.id);
    setMessage(`Selected segment ${nextIndex + 1} of ${sortedSegments.length}.`);
    setError(null);
  }, [selectedSegmentId, sortedSegments]);

  const selectPreviousSegment = useCallback(() => {
    if (sortedSegments.length === 0) {
      setError("No segments available to select.");
      playConverterValidationErrorSound();
      return;
    }

    const currentIndex = sortedSegments.findIndex((segment) => segment.id === selectedSegmentId);
    const nextIndex =
      currentIndex < 0
        ? sortedSegments.length - 1
        : (currentIndex - 1 + sortedSegments.length) % sortedSegments.length;
    const nextSegment = sortedSegments[nextIndex];
    if (!nextSegment) return;
    setSelectedSegmentId(nextSegment.id);
    setMessage(`Selected segment ${nextIndex + 1} of ${sortedSegments.length}.`);
    setError(null);
  }, [selectedSegmentId, sortedSegments]);

  const selectSegmentAtPlayhead = useCallback(() => {
    const currentTimeMs = readTime();
    if (
      selectedSegment &&
      currentTimeMs >= selectedSegment.startTimeMs &&
      currentTimeMs < selectedSegment.endTimeMs
    ) {
      const index = sortedSegments.findIndex((entry) => entry.id === selectedSegment.id);
      setMessage(`Selected segment ${index + 1} at ${formatMs(currentTimeMs)}.`);
      setError(null);
      return;
    }

    const segment = sortedSegments.find(
      (entry) => currentTimeMs >= entry.startTimeMs && currentTimeMs < entry.endTimeMs
    );
    if (!segment) {
      setError("No segment found at the current playhead position.");
      playConverterValidationErrorSound();
      return;
    }

    const index = sortedSegments.findIndex((entry) => entry.id === segment.id);
    setSelectedSegmentId(segment.id);
    setMessage(`Selected segment ${index + 1} at ${formatMs(currentTimeMs)}.`);
    setError(null);
  }, [readTime, selectedSegment, sortedSegments]);

  const seekToSelectedSegmentStart = useCallback(() => {
    if (!selectedSegment) {
      setError("Select a segment first.");
      playConverterValidationErrorSound();
      return;
    }

    seekToMs(selectedSegment.startTimeMs);
    setMessage(`Jumped to selected segment start (${formatMs(selectedSegment.startTimeMs)}).`);
    setError(null);
  }, [seekToMs, selectedSegment]);

  const seekToSelectedSegmentEnd = useCallback(() => {
    if (!selectedSegment) {
      setError("Select a segment first.");
      playConverterValidationErrorSound();
      return;
    }

    seekToMs(selectedSegment.endTimeMs);
    setMessage(`Jumped to selected segment end (${formatMs(selectedSegment.endTimeMs)}).`);
    setError(null);
  }, [seekToMs, selectedSegment]);

  /* ─── Auto-detection ───────────────────────────────────────────── */

  const runAutoDetect = useCallback(async () => {
    if (!funscriptUri) {
      setError("Attach a funscript to use automatic detection.");
      playConverterValidationErrorSound();
      return;
    }

    if (!durationMs) {
      setError("Load source video first.");
      playConverterValidationErrorSound();
      return;
    }

    const token = ++detectionRequest.current;
    setIsDetecting(true);
    setError(null);
    try {
      const effectivePauseGapMs = commitPauseGapDraft();
      const effectiveMinRoundMs = commitMinRoundDraft();
      const effectiveTrimAllowanceMs = commitTrimAllowanceDraft();

      const actions = adjustActions((await loadFunscriptTimeline(funscriptUri))?.actions ?? []);
      if (token !== detectionRequest.current) return;

      const suggestions = buildDetectedSegments({
        actions: actions,
        durationMs,
        pauseGapMs: effectivePauseGapMs,
        minRoundMs: effectiveMinRoundMs,
        autoTrimRounds,
        trimAllowanceMs: effectiveTrimAllowanceMs,
        defaultType: "Normal",
      }).map((segment) => ({
        ...segment,
        id: createSegmentId(),
        cutRanges: [],
        bpm: null,
        difficulty: null,
        excludeFromNumbering: false,
        bpmOverride: false,
        difficultyOverride: false,
      }));

      setDetectedSegments(applyAutoMetadataToSegments(suggestions, actions) as SegmentDraft[]);
      setMessage(`Detected ${suggestions.length} candidate rounds.`);
      playConverterAutoDetectSound();
    } catch (detectError) {
      if (token !== detectionRequest.current) return;
      console.error("Auto-detection failed", detectError);
      setError("Failed to detect round boundaries from funscript.");
      playConverterValidationErrorSound();
    } finally {
      if (token === detectionRequest.current) setIsDetecting(false);
    }
  }, [
    autoTrimRounds,
    commitMinRoundDraft,
    commitPauseGapDraft,
    commitTrimAllowanceDraft,
    durationMs,
    funscriptUri,
    adjustActions,
  ]);

  const runThreeMinutePauseDetectAndApply = useCallback(async () => {
    if (!funscriptUri) {
      setError("Attach a funscript to use automatic detection.");
      playConverterValidationErrorSound();
      return;
    }

    if (!durationMs) {
      setError("Load source video first.");
      playConverterValidationErrorSound();
      return;
    }

    const token = ++detectionRequest.current;
    const initialSegments = latestSegmentsRef.current;
    setIsDetecting(true);
    setError(null);
    try {
      const effectivePauseGapMs = commitPauseGapDraft();
      const effectiveMinRoundMs = 60_000;
      const effectiveTrimAllowanceMs = commitTrimAllowanceDraft();
      setMinRoundMs(effectiveMinRoundMs);
      setMinRoundDraft(`${effectiveMinRoundMs}`);

      const actions = adjustActions((await loadFunscriptTimeline(funscriptUri))?.actions ?? []);
      if (token !== detectionRequest.current) return;

      const suggestions = buildDetectedSegments({
        actions,
        durationMs,
        pauseGapMs: effectivePauseGapMs,
        minRoundMs: effectiveMinRoundMs,
        autoTrimRounds,
        trimAllowanceMs: effectiveTrimAllowanceMs,
        defaultType: "Normal",
      }).map((segment) => ({
        ...segment,
        id: createSegmentId(),
        cutRanges: [],
        bpm: null,
        difficulty: null,
        excludeFromNumbering: false,
        bpmOverride: false,
        difficultyOverride: false,
      }));
      const nextSegments = applyAutoMetadataToSegments(suggestions, actions) as SegmentDraft[];

      setDetectedSegments(nextSegments);
      if (nextSegments.length === 0) {
        setMessage("Detected 0 candidate rounds with a 60 second minimum.");
        playConverterAutoDetectSound();
        return;
      }

      if (initialSegments !== latestSegmentsRef.current) {
        setMessage(
          "Rounds changed during analysis. Your edits were kept. Run detection again to update."
        );
        return;
      }
      if (!applySegments(nextSegments)) return;
      setSelectedSegmentId(nextSegments[0]?.id ?? null);
      setMessage(`Applied ${nextSegments.length} detected segments with a 60 second minimum.`);
      playConverterSegmentAddSound();
    } catch (detectError) {
      if (token !== detectionRequest.current) return;
      console.error("Auto-detection failed", detectError);
      setError("Failed to detect round boundaries from funscript.");
      playConverterValidationErrorSound();
    } finally {
      if (token === detectionRequest.current) setIsDetecting(false);
    }
  }, [
    applySegments,
    autoTrimRounds,
    commitPauseGapDraft,
    commitTrimAllowanceDraft,
    durationMs,
    funscriptUri,
    adjustActions,
  ]);

  const applyDetectedSuggestions = useCallback(() => {
    if (detectedSegments.length === 0) {
      setError("No detection suggestions available.");
      playConverterValidationErrorSound();
      return;
    }

    if (!applySegments(detectedSegments)) return;
    setSelectedSegmentId(detectedSegments[0]?.id ?? null);
    setMessage(`Applied ${detectedSegments.length} detected segments.`);
    playConverterSegmentAddSound();
  }, [applySegments, detectedSegments]);

  const trimExistingSegmentsToActions = useCallback(async () => {
    if (!funscriptUri) {
      setError("Attach a funscript before trimming existing sections.");
      playConverterValidationErrorSound();
      return;
    }
    if (durationMs <= 0 || segments.length === 0) {
      setError("Add at least one section before trimming.");
      playConverterValidationErrorSound();
      return;
    }

    const token = ++detectionRequest.current;
    const initialSegments = latestSegmentsRef.current;
    setIsDetecting(true);
    setError(null);
    try {
      const allowanceMs = commitTrimAllowanceDraft();

      const actions = adjustActions((await loadFunscriptTimeline(funscriptUri))?.actions ?? []);
      if (token !== detectionRequest.current) return;

      let trimmedCount = 0;
      const nextSegments = segments.map((segment) => {
        const range = getActionTrimRange({
          actions,
          startTimeMs: segment.startTimeMs,
          endTimeMs: segment.endTimeMs,
          allowanceMs,
        });
        if (
          !range ||
          (range.startTimeMs === segment.startTimeMs && range.endTimeMs === segment.endTimeMs)
        ) {
          return segment;
        }

        trimmedCount += 1;
        const cutRanges = normalizeRoundCutRanges(
          segment.cutRanges.map((cut) => ({
            startTimeMs: Math.max(range.startTimeMs, cut.startTimeMs),
            endTimeMs: Math.min(range.endTimeMs, cut.endTimeMs),
          })),
          range.startTimeMs,
          range.endTimeMs
        ).map((cut) => ({ ...cut, id: createSegmentId() }));

        return {
          ...segment,
          ...range,
          cutRanges,
        };
      });

      if (trimmedCount === 0) {
        setMessage("Existing sections already match their action boundaries.");
        playConverterAutoDetectSound();
        return;
      }
      if (initialSegments !== latestSegmentsRef.current) {
        setMessage(
          "Rounds changed during analysis. Your edits were kept. Run detection again to update."
        );
        return;
      }
      if (!applySegments(nextSegments)) return;

      setMessage(
        `Trimmed ${trimmedCount} existing ${trimmedCount === 1 ? "section" : "sections"}.`
      );
      playConverterSegmentAddSound();
    } catch (trimError) {
      if (token !== detectionRequest.current) return;
      console.error("Failed to trim existing converter sections", trimError);
      setError("Failed to trim existing sections from the funscript.");
      playConverterValidationErrorSound();
    } finally {
      if (token === detectionRequest.current) setIsDetecting(false);
    }
  }, [applySegments, commitTrimAllowanceDraft, durationMs, funscriptUri, adjustActions, segments]);

  const runTargetCountAutoDetect = useCallback(async () => {
    if (!funscriptUri) {
      setError("Attach a funscript to use target detection.");
      playConverterValidationErrorSound();
      return;
    }

    if (!durationMs) {
      setError("Load source video first.");
      playConverterValidationErrorSound();
      return;
    }

    const targetCount = Number(targetSegmentCountDraft.trim());
    if (!Number.isFinite(targetCount) || targetCount < 1) {
      setError("Enter a target segment count before detecting.");
      playConverterValidationErrorSound();
      focusTargetSegmentCountInput();
      return;
    }

    const token = ++detectionRequest.current;
    setIsDetecting(true);
    setError(null);
    setTargetDetectionResultSummary(null);
    try {
      const actions = adjustActions((await loadFunscriptTimeline(funscriptUri))?.actions ?? []);
      if (token !== detectionRequest.current) return;

      const result = findDetectionSettingsForTargetCount({
        actions,
        durationMs,
        targetCount: Math.floor(targetCount),
        currentPauseGapMs: pauseGapMs,
        currentMinRoundMs: minRoundMs,
        autoTrimRounds,
        trimAllowanceMs,
        defaultType: "Normal",
      });

      if (result.status === "failure") {
        const closestText = result.closest
          ? ` Closest result was ${result.closest.segmentCount} segments.`
          : "";
        setError(
          `Could not detect exactly ${Math.floor(targetCount)} segments after ${result.evaluations} attempts.${closestText}`
        );
        setTargetDetectionResultSummary(
          result.closest
            ? `No exact match. Closest: ${result.closest.segmentCount} segments.`
            : "No exact match."
        );
        playConverterValidationErrorSound();
        return;
      }

      const suggestions = result.segments.map((segment) => ({
        ...segment,
        id: createSegmentId(),
        cutRanges: [],
        bpm: null,
        difficulty: null,
        excludeFromNumbering: false,
        bpmOverride: false,
        difficultyOverride: false,
      }));
      const nextSuggestions = applyAutoMetadataToSegments(suggestions, actions) as SegmentDraft[];
      setPauseGapMs(result.pauseGapMs);
      setPauseGapDraft(`${result.pauseGapMs}`);
      setMinRoundMs(result.minRoundMs);
      setMinRoundDraft(`${result.minRoundMs}`);
      setDetectedSegments(nextSuggestions);
      setTargetDetectionResultSummary(
        `Matched ${result.segments.length} segments with ${result.pauseGapMs} ms pause and ${result.minRoundMs} ms minimum.`
      );
      setMessage(
        `Detected exactly ${result.segments.length} target segments after ${result.evaluations} attempts.`
      );
      setError(null);
      playConverterAutoDetectSound();
    } catch (detectError) {
      if (token !== detectionRequest.current) return;
      console.error("Target auto-detection failed", detectError);
      setError("Failed to detect target round count from funscript.");
      playConverterValidationErrorSound();
    } finally {
      if (token === detectionRequest.current) setIsDetecting(false);
    }
  }, [
    durationMs,
    autoTrimRounds,
    focusTargetSegmentCountInput,
    funscriptUri,
    adjustActions,
    minRoundMs,
    pauseGapMs,
    trimAllowanceMs,
    targetSegmentCountDraft,
  ]);

  const runAdaptiveAutoDetectAndApply = useCallback(async () => {
    if (!funscriptUri || durationMs <= 0) {
      setError("Load a source video with a funscript before detecting rounds.");
      playConverterValidationErrorSound();
      return;
    }

    const token = ++detectionRequest.current;
    const initialSegments = latestSegmentsRef.current;
    setIsDetecting(true);
    setError(null);
    try {
      const actions = adjustActions((await loadFunscriptTimeline(funscriptUri))?.actions ?? []);
      if (detectionRequest.current !== token) return;

      const result = findAdaptiveDetectionSettings({
        actions,
        durationMs,
        currentPauseGapMs: pauseGapMs,
        currentMinRoundMs: minRoundMs,
        autoTrimRounds,
        trimAllowanceMs,
        defaultType: "Normal",
      });
      if (detectionRequest.current !== token) return;

      if (result.segments.length < 2) {
        setMessage("Adaptive detection found no meaningful round split.");
        playConverterAutoDetectSound();
        return;
      }

      const nextSegments = applyAutoMetadataToSegments(
        result.segments.map((segment) => ({
          ...segment,
          id: createSegmentId(),
          cutRanges: [],
          customName: null,
          excludeFromNumbering: false,
          bpm: null,
          difficulty: null,
          bpmOverride: false,
          difficultyOverride: false,
        })),
        actions
      ) as SegmentDraft[];
      if (initialSegments !== latestSegmentsRef.current) {
        setMessage(
          "Rounds changed during analysis. Your edits were kept. Run detection again to update."
        );
        return;
      }
      if (detectionRequest.current !== token || !applySegments(nextSegments)) return;
      setPauseGapMs(result.pauseGapMs);
      setPauseGapDraft(`${result.pauseGapMs}`);
      setMinRoundMs(result.minRoundMs);
      setMinRoundDraft(`${result.minRoundMs}`);
      setSelectedSegmentId(nextSegments[0]?.id ?? null);
      setMessage(`Adaptively detected and applied ${nextSegments.length} rounds.`);
      playConverterSegmentAddSound();
    } catch (autoDetectError) {
      if (detectionRequest.current !== token) return;
      console.error("Adaptive round detection failed", autoDetectError);
      setError("Adaptive detection could not read this round's funscript.");
      playConverterValidationErrorSound();
    } finally {
      if (detectionRequest.current === token) setIsDetecting(false);
    }
  }, [
    applySegments,
    autoTrimRounds,
    durationMs,
    funscriptUri,
    adjustActions,
    minRoundMs,
    pauseGapMs,
    trimAllowanceMs,
  ]);

  /* ─── Source selection ─────────────────────────────────────────── */

  const chooseLocalVideo = useCallback(async () => {
    const path = await window.electronAPI.dialog.selectConverterVideoFile();
    if (!path) return;
    sourceLoadTokenRef.current += 1;

    const converted = window.electronAPI.file.convertFileSrc(path);
    setSourceMode("local");
    setDeleteSourceRound(false);
    setSelectedInstalledId("");
    setSourceRoundIdsToReplace([]);
    setVideoUri(converted);
    setFunscriptUri(null);
    setOffset(null);
    setInverted(false);
    setCurrentTimeMs(0);
    setDurationMs(0);
    setSegments([]);
    setSegmentCutMarks({});
    setDetectedSegments([]);
    setMarkInMs(null);
    setMarkOutMs(null);
    setMessage("Local source video selected.");
    setError(null);
  }, []);

  const chooseLocalFunscript = useCallback(async () => {
    const path = await window.electronAPI.dialog.selectConverterFunscriptFile();
    if (!path) return;
    const converted = window.electronAPI.file.convertFileSrc(path);
    setSourceMode("local");
    setDeleteSourceRound(false);
    setSourceRoundIdsToReplace([]);
    setFunscriptUri(converted);
    setMessage("Funscript attached.");
    setError(null);
  }, []);

  /* ─── Save ─────────────────────────────────────────────────────── */

  const revision = useMemo(
    () => ({
      segments,
      heroName,
      heroAuthor,
      heroDescription,
      videoUri,
      funscriptUri,
      funscriptOffsetMs,
      invertFunscript,
      deleteSourceRound,
      allowOverlappingSegments,
    }),
    [
      segments,
      heroName,
      heroAuthor,
      heroDescription,
      videoUri,
      funscriptUri,
      funscriptOffsetMs,
      invertFunscript,
      deleteSourceRound,
      allowOverlappingSegments,
    ]
  );
  const published = publication?.revision === revision && publication.visible;
  if (publication && publication.revision !== revision) {
    setPublication(null);
    if (message?.startsWith(publication.notice))
      setMessage(message.slice(publication.notice.length).trim() || null);
  }
  useEffect(() => {
    if (!publication?.visible || isSaving) return;
    const timeout = window.setTimeout(
      () => setPublication({ ...publication, visible: false }),
      1500
    );
    return () => window.clearTimeout(timeout);
  }, [publication, isSaving]);
  const saveConvertedRounds = useCallback(async () => {
    if (isSaving || draft.status !== "saved") return;
    if (!canSave) {
      setError("Provide hero name, valid source, and at least one segment before saving.");
      playConverterValidationErrorSound();
      return;
    }
    if (segments.some((segment) => segment.excludeFromNumbering && !segment.customName?.trim())) {
      setError("Excluded segments need a custom round name before saving.");
      playConverterValidationErrorSound();
      return;
    }

    const savingSource = sourceLoadTokenRef.current;
    setPublication(null);
    setIsSaving(true);
    setError(null);

    try {
      let segmentsToSave = sortSegments(withAutoMetadata(segments));
      if (funscriptUri && funscriptActions.length === 0) {
        const sourceVersion = sourceLoadTokenRef.current;
        const scriptVersion = scriptRequest.current;
        const timeline = await loadFunscriptTimeline(funscriptUri);
        if (sourceVersion !== sourceLoadTokenRef.current || scriptVersion !== scriptRequest.current)
          return;
        const loadedActions = timeline?.actions ?? [];
        setFunscriptActions(loadedActions);
        segmentsToSave = sortSegments(
          applyAutoMetadataToSegments(
            segmentsToSave,
            adjustActions(loadedActions)
          ) as SegmentDraft[]
        );
      }

      const result = await converter.saveSegments({
        hero: {
          name: heroName.trim(),
          author: heroAuthor.trim() || null,
          description: heroDescription.trim() || null,
        },
        source: {
          videoUri,
          funscriptUri,
          funscriptOffsetMs,
          invertFunscript,
          sourceRoundId: sourceMode === "installed" ? selectedInstalledId || null : null,
          sourceRoundIds: sourceMode === "installed" ? sourceRoundIdsToReplace : [],
          removeSourceRound:
            sourceMode === "installed" && sourceRoundIdsToReplace.length > 0 && deleteSourceRound,
        },
        allowOverlaps: allowOverlappingSegments,
        segments: segmentsToSave.map((segment) => ({
          startTimeMs: segment.startTimeMs,
          endTimeMs: segment.endTimeMs,
          type: segment.type,
          customName: segment.customName?.trim() ? segment.customName.trim() : null,
          excludeFromNumbering: segment.excludeFromNumbering,
          bpm: segment.bpm ?? null,
          difficulty: segment.difficulty ?? null,
          cutRanges: segment.cutRanges.map((cut) => ({
            startTimeMs: cut.startTimeMs,
            endTimeMs: cut.endTimeMs,
          })),
        })),
      });

      if (savingSource !== sourceLoadTokenRef.current) return;
      const removedSourceCount = result.stats.removedSources ?? (result.removedSourceRound ? 1 : 0);
      const removedSourceText =
        removedSourceCount === 0
          ? "."
          : `, ${removedSourceCount} source round${removedSourceCount === 1 ? "" : "s"} removed.`;
      const notice = `Saved ${result.stats.created} new and ${result.stats.updated} updated rounds${removedSourceText}`;
      setMessage(notice);
      setPublication({ revision, notice, visible: true });
      playConverterSaveSuccessSound();

      if (result.rounds?.length && deleteSourceRound && sourceMode === "installed") {
        setSelectedInstalledId(result.rounds[0].id);
        setSourceRoundIdsToReplace(result.rounds.map((r) => r.id));
      } else if (result.removedSourceRound) {
        setSelectedInstalledId("");
        setSourceRoundIdsToReplace([]);
      }
      // Persist committed identities before refreshing the catalog. A failed refresh must not
      // turn a successful transaction into a retry against deleted round IDs.
      const refresh = await Promise.allSettled([loadInstalledSources(), loadHeroes()]);
      if (
        savingSource === sourceLoadTokenRef.current &&
        refresh.some((r) => r.status === "rejected")
      )
        setMessage((previous) =>
          ((previous ?? "") + " Library refresh failed. Reopen Sources to refresh.").trim()
        );
    } catch (saveError) {
      if (savingSource !== sourceLoadTokenRef.current) return;
      console.error("Failed to save converted rounds", saveError);
      setError(saveError instanceof Error ? saveError.message : "Failed to save converted rounds.");
      playConverterValidationErrorSound();
    } finally {
      setIsSaving(false);
    }
  }, [
    revision,
    allowOverlappingSegments,
    canSave,
    draft.status,
    isSaving,
    adjustActions,
    funscriptOffsetMs,
    invertFunscript,
    funscriptUri,
    heroAuthor,
    heroDescription,
    heroName,
    loadHeroes,
    loadInstalledSources,
    deleteSourceRound,
    selectedInstalledId,
    sourceRoundIdsToReplace,
    segments,
    sourceMode,
    funscriptActions,
    videoUri,
    withAutoMetadata,
  ]);

  /* ─── Timeline interaction helpers ─────────────────────────────── */

  const onTimelineWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (!event.ctrlKey) return;
      event.preventDefault();

      const nextZoom = clamp(
        Math.floor(zoomPxPerSec * (event.deltaY < 0 ? 1.12 : 0.9)),
        MIN_ZOOM_PX_PER_SEC,
        MAX_ZOOM_PX_PER_SEC
      );
      if (nextZoom === zoomPxPerSec) return;

      const scrollContainer = timelineScrollRef.current;
      const previousPlayheadX = (currentTimeMs / 1000) * zoomPxPerSec;
      const nextPlayheadX = (currentTimeMs / 1000) * nextZoom;

      setTimelineZoom(nextZoom);

      if (scrollContainer) {
        scrollContainer.scrollLeft += nextPlayheadX - previousPlayheadX;
      }
    },
    [currentTimeMs, setTimelineZoom, zoomPxPerSec]
  );

  const onTimelinePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("button")) return;
      if (durationMs <= 0) return;

      const rect = event.currentTarget.getBoundingClientRect();
      const localX = clamp(event.clientX - rect.left, 0, rect.width);
      const ratio = rect.width > 0 ? localX / rect.width : 0;
      seekToMs(Math.floor(ratio * durationMs));
      setError(null);
    },
    [durationMs, seekToMs]
  );

  /* ─── Computed selections ──────────────────────────────────────── */

  const selectedInstalledOption = useMemo(
    () => allInstalledSourceOptions.find((option) => option.id === selectedInstalledId) ?? null,
    [allInstalledSourceOptions, selectedInstalledId]
  );
  const installedSourceOptions = useMemo(
    () => allInstalledSourceOptions.filter((option) => option.heroId === null),
    [allInstalledSourceOptions]
  );
  const sourceIndex = useMemo(
    () =>
      installedSourceOptions.map((r) => ({
        ...r,
        index: roundIndex(
          r.roundName,
          r.heroAuthor,
          r.heroDescription,
          r.videoUri,
          r.funscriptUri,
          r.type
        ),
      })),
    [installedSourceOptions]
  );
  const unconvertedSourceOptions = useMemo(
    () => searchSources(sourceIndex, sourceFilters, minimumVideoLengthMinutes),
    [sourceIndex, sourceFilters, minimumVideoLengthMinutes]
  );
  const heroIndex = useMemo(() => {
    const names = new Map<string, string[]>();
    for (const row of allInstalledSourceOptions) {
      if (!row.heroId) continue;
      const group = names.get(row.heroId) ?? [];
      group.push(row.roundName);
      names.set(row.heroId, group);
    }
    return heroOptions.flatMap((hero) => {
      const rounds = names.get(hero.id);
      if (!rounds) return [];
      return [
        {
          ...hero,
          roundCount: rounds.length,
          index: searchIndex(hero.name, hero.author, hero.description, rounds.join(" ")),
        },
      ];
    });
  }, [allInstalledSourceOptions, heroOptions]);
  const matchingHeroes = useMemo(
    () => searchSources(heroIndex, { ...defaultFilters, query: heroQuery }),
    [heroIndex, heroQuery]
  );
  const queueId =
    selectedSourceInfo?.kind === "round" ? selectedSourceInfo.id : selectedInstalledId;
  const currentUnconvertedIndex = useMemo(
    () => unconvertedSourceOptions.findIndex((item) => item.id === queueId),
    [unconvertedSourceOptions, queueId]
  );
  const lastQueue = useRef<{
    id: string;
    ids: string[];
    at: number;
    filters: typeof sourceFilters;
    minimum: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (currentUnconvertedIndex >= 0)
      lastQueue.current = {
        id: queueId,
        ids: unconvertedSourceOptions.map((r) => r.id),
        at: currentUnconvertedIndex,
        filters: sourceFilters,
        minimum: minimumVideoLengthMinutes,
      };
    else if (
      lastQueue.current?.id !== queueId ||
      lastQueue.current.filters !== sourceFilters ||
      lastQueue.current.minimum !== minimumVideoLengthMinutes
    )
      lastQueue.current = null;
  }, [
    queueId,
    unconvertedSourceOptions,
    currentUnconvertedIndex,
    minimumVideoLengthMinutes,
    sourceFilters,
  ]);
  const unconvertedPositionLabel =
    currentUnconvertedIndex >= 0
      ? `Unconverted ${currentUnconvertedIndex + 1}/${unconvertedSourceOptions.length}`
      : unconvertedSourceOptions.length > 0
        ? `Unconverted ${unconvertedSourceOptions.length}`
        : null;
  const canLoadPreviousUnconverted =
    unconvertedSourceOptions.length > (currentUnconvertedIndex >= 0 ? 1 : 0);
  const canLoadNextUnconverted = canLoadPreviousUnconverted;
  const selectedHeroOption = useMemo(
    () => heroOptions.find((option) => option.id === selectedHeroId) ?? null,
    [heroOptions, selectedHeroId]
  );

  const loadSelectedHero = useCallback(() => {
    if (selectedHeroOption) void selectHeroAndEdit(selectedHeroOption.id);
  }, [selectedHeroOption, selectHeroAndEdit]);
  const setSelectedInstalledIdForReplacement = useCallback((id: string) => {
    setSelectedInstalledId(id);
    setSourceRoundIdsToReplace(id.trim().length > 0 ? [id] : []);
  }, []);

  const setSourceModeForReplacement = useCallback((mode: "local" | "installed") => {
    setSourceMode(mode);
    if (mode === "local") {
      setSourceRoundIdsToReplace([]);
    }
  }, []);

  const loadAdjacentUnconvertedRound = useCallback(
    async (direction: "next" | "previous", options?: { focusTargetInput?: boolean }) => {
      if (isSaving || isDetecting || isConvertingHardMode || draft.status !== "saved") return;
      if (unconvertedSourceOptions.length === 0) {
        setError("No unconverted rounds are available.");
        playConverterValidationErrorSound();
        return;
      }

      const currentIndex = currentUnconvertedIndex;
      if (unconvertedSourceOptions.length === 1 && currentIndex >= 0) {
        setError("No other unconverted rounds.");
        playConverterValidationErrorSound();
        return;
      }

      const nextIndex = adjacentIndex(
        unconvertedSourceOptions,
        currentIndex,
        direction === "next" ? 1 : -1,
        lastQueue.current ?? undefined
      );
      const nextOption = unconvertedSourceOptions[nextIndex];
      if (!nextOption) return;

      let loaded = false;
      await selectRoundAndEdit(nextOption.id, {
        onLoaded: () => {
          loaded = true;
        },
      });
      if (!loaded) return;
      setMessage(
        `Loaded ${direction === "next" ? "next" : "previous"} unconverted round (${nextIndex + 1}/${unconvertedSourceOptions.length}).`
      );
      setError(null);
      if (options?.focusTargetInput) {
        focusTargetSegmentCountInputSoon();
      }
    },
    [
      currentUnconvertedIndex,
      isSaving,
      isDetecting,
      isConvertingHardMode,
      draft.status,
      focusTargetSegmentCountInputSoon,
      selectRoundAndEdit,
      unconvertedSourceOptions,
    ]
  );

  const loadNextUnconvertedRound = useCallback(
    (options?: { focusTargetInput?: boolean }) => loadAdjacentUnconvertedRound("next", options),
    [loadAdjacentUnconvertedRound]
  );

  const loadPreviousUnconvertedRound = useCallback(
    (options?: { focusTargetInput?: boolean }) => loadAdjacentUnconvertedRound("previous", options),
    [loadAdjacentUnconvertedRound]
  );

  /* ─── Preselect from search params ─────────────────────────────── */

  useEffect(() => {
    if (!preselectedSourceRoundId || selectionRequestRef.current !== 0) return;
    if (hasAppliedPreselectedSourceRef.current) return;
    if (installedSourceOptions.length === 0) return;
    if (!installedSourceOptions.some((option) => option.id === preselectedSourceRoundId)) return;

    hasAppliedPreselectedSourceRef.current = true;
    void selectRoundAndEdit(preselectedSourceRoundId, { silent: true });
  }, [installedSourceOptions, preselectedSourceRoundId, selectRoundAndEdit]);

  /* ─── Timeline auto-scroll ─────────────────────────────────────── */

  useEffect(() => {
    const scrollContainer = timelineScrollRef.current;
    const video = videoRef.current;
    if (!scrollContainer || !video) return;
    if (durationMs <= 0 || timelineWidthPx <= 0) return;
    if (video.paused) return;

    const playheadX = (currentTimeMs / durationMs) * timelineWidthPx;
    const viewportWidth = scrollContainer.clientWidth;
    const followOffsetPx = viewportWidth * 0.45;
    const maxScrollLeft = Math.max(0, timelineWidthPx - viewportWidth);
    const targetScrollLeft = clamp(playheadX - followOffsetPx, 0, maxScrollLeft);

    scrollContainer.scrollLeft = targetScrollLeft;
  }, [currentTimeMs, durationMs, timelineWidthPx]);

  /* ─── Keyboard shortcuts ───────────────────────────────────────── */

  const shortcutContext = useMemo<ConverterShortcutContext>(
    () => ({
      runDeskCommand: (id) => deskCommands.current?.[id](),
      showHotkeys,
      toggleHotkeys,
      clearTransientEditorState,
      togglePlayback,
      setMarkInAtPlayhead: () => {
        setMarkInMs(readTime());
        playConverterMarkInSound();
      },
      setMarkOutAtPlayhead: () => {
        setMarkOutMs(readTime());
        playConverterMarkOutSound();
      },
      addSegmentFromMarks,
      addCutFromMarks,
      extractInvasion,
      deleteSelectedSegment: () => {
        if (!selectedSegmentId) return;
        removeSegment(selectedSegmentId);
      },
      setSelectedSegmentType: (type) => {
        if (!selectedSegmentId) return;
        setSegmentType(selectedSegmentId, type);
      },
      seekByMs: (amountMs) => seekToMs(readTime() + amountMs),
      nudgeSelectedSegment,
      moveSelectedSegmentStartToPlayhead,
      moveSelectedSegmentEndToPlayhead,
      zoomByFactor,
      resetZoom: () => setTimelineZoom(DEFAULT_ZOOM_PX_PER_SEC),
      jumpToRandomPoint,
      splitSegmentAtPlayhead,
      selectNextSegment,
      selectPreviousSegment,
      selectSegmentAtPlayhead,
      seekToSelectedSegmentStart,
      seekToSelectedSegmentEnd,
      mergeSelectedSegmentWithNext: () => {
        if (!selectedSegmentId) return;
        mergeSegmentWithNext(selectedSegmentId);
      },
      runAutoDetect,
      runTargetCountAutoDetect,
      focusTargetSegmentCountInput,
      loadNextUnconvertedRound,
      loadPreviousUnconvertedRound,
      applyDetectedSuggestions,
      saveConvertedRounds: () =>
        requestSave.current ? requestSave.current() : saveConvertedRounds(),
      undo: handleUndo,
      redo: handleRedo,
    }),
    [
      addSegmentFromMarks,
      addCutFromMarks,
      extractInvasion,
      applyDetectedSuggestions,
      clearTransientEditorState,
      readTime,
      focusTargetSegmentCountInput,
      handleUndo,
      handleRedo,
      jumpToRandomPoint,
      loadNextUnconvertedRound,
      loadPreviousUnconvertedRound,
      mergeSegmentWithNext,
      moveSelectedSegmentEndToPlayhead,
      moveSelectedSegmentStartToPlayhead,
      nudgeSelectedSegment,
      removeSegment,
      runAutoDetect,
      runTargetCountAutoDetect,
      saveConvertedRounds,
      seekToMs,
      seekToSelectedSegmentEnd,
      seekToSelectedSegmentStart,
      selectNextSegment,
      selectPreviousSegment,
      selectSegmentAtPlayhead,
      selectedSegmentId,
      setSegmentType,
      setTimelineZoom,
      showHotkeys,
      splitSegmentAtPlayhead,
      toggleHotkeys,
      togglePlayback,
      zoomByFactor,
    ]
  );

  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.getModifierState?.("AltGraph") ||
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector('[data-cut-picker],dialog[open],[aria-modal="true"]')
      )
        return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("button,a") &&
        (event.key === "Enter" || event.key === " ") &&
        event.target.matches(":focus-visible")
      ) {
        if (event.repeat) {
          event.preventDefault();
          return;
        }
        if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) return;
        // Modified activation keys must never click the focused button.
        event.preventDefault();
      }
      if (showHotkeys && !["Escape", "?"].includes(event.key)) return;
      const target = event.target;
      const shortcut = CONVERTER_SHORTCUTS.find((candidate) => candidate.matches(event));
      if (isEditableTarget(target) && target instanceof HTMLElement) {
        const detect =
          target === targetSegmentCountInputRef.current &&
          (!event.shiftKey || event.key.toLowerCase() === "a") &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          /^[at]$/i.test(event.key);
        const exit = event.key === "Escape" && !target.matches(".cut-time");
        const commit =
          event.key === "Enter" &&
          target instanceof HTMLInputElement &&
          target.closest(".cut-body") &&
          !target.matches(".cut-time") &&
          (target.type === "text" || (target.type === "number" && target.closest(".cut-form")));
        if (exit || commit) {
          event.preventDefault();
          event.stopImmediatePropagation();
          target.blur();
          return;
        }
        const altNavigation =
          target === targetSegmentCountInputRef.current &&
          event.altKey &&
          ["ArrowRight", "ArrowLeft"].includes(event.key);
        if (
          !detect &&
          !altNavigation &&
          event.key !== "F6" &&
          shortcut?.id !== "findSources" &&
          shortcut?.id !== "findRounds" &&
          shortcut?.id !== "save" &&
          shortcut?.id !== "backup" &&
          shortcut?.id !== "focus-target-count"
        )
          return;
        if (shortcut?.id === "save" || shortcut?.id === "backup") {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.repeat || isSaving || !target.closest(".cut-desk")) return;
          if (target instanceof HTMLInputElement && !target.reportValidity()) return;
          flushSync(() => target.blur());
          if (shortcut.id === "save") requestSave.current?.();
          else deskCommands.current?.backup();
          return;
        }
      }
      if (!shortcut) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (
        event.repeat &&
        ![
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          ",",
          ".",
          "<",
          ">",
          "-",
          "=",
          "+",
          "j",
          "l",
        ].includes(event.key.length === 1 ? event.key.toLowerCase() : event.key)
      )
        return;
      if (event.repeat && (event.altKey || event.ctrlKey || event.metaKey)) return;
      if (
        (isSaving || isDetecting || isConvertingHardMode || draft.status !== "saved") &&
        event.altKey &&
        ["ArrowRight", "ArrowLeft"].includes(event.key)
      )
        return;
      if (isSaving || (isDetecting && /^[at]$/i.test(event.key))) return;
      // Enter and Space should no longer activate a stale button after editing.
      if (
        target instanceof HTMLElement &&
        event.key !== "F6" &&
        shortcut.id !== "toggle-hotkeys" &&
        (target.closest("button,a") || target === targetSegmentCountInputRef.current)
      )
        target.blur();
      const action = deskCommands.current?.[shortcut.id];
      if (action) action();
      else shortcut.trigger(shortcutContext);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [shortcutContext, isSaving, isDetecting, isConvertingHardMode, draft.status, showHotkeys]);

  return {
    registerDeskCommands,
    registerSave,
    editCue,
    published,
    selectedCutId,
    setSelectedCutId,
    readTime,
    draft,
    resumeDraft,
    restoreRevision: (d: CutDraft) =>
      restoreDraft({ ...d, sourceRoundIdsToReplace }, [{ draft: snapshot ?? d }], currentTimeMs),
    applySegments,
    // Refs
    videoRef,
    timelineScrollRef,
    targetSegmentCountInputRef,
    dragStateRef,

    // Step navigation
    step,
    selectedSourceInfo,
    goToSelectStep,
    selectRoundAndEdit,
    selectHeroAndEdit,
    selectLocalAndEdit,
    selectWebsiteAndEdit,
    attachLocalFunscript,
    attachEroScriptsFunscript,
    convertAttachedFunscriptToHardMode,
    isConvertingHardMode,

    // Caching
    cachingUrl,
    cachingProgress,
    cachingError,
    cancelCaching,
    retryCaching,

    // Source
    sourceMode,
    setSourceMode: setSourceModeForReplacement,
    videoUri,
    editScript,
    funscriptOffsetMs,
    invertFunscript,
    funscriptUri,
    setVideoUri,
    setFunscriptUri,
    installedSourceOptions,
    sourceFilters,
    setSourceFilters,
    minimumVideoLengthMinutes,
    heroQuery,
    setHeroQuery,
    matchingHeroes,
    unconvertedSourceOptions,
    currentUnconvertedIndex,
    selectedInstalledId,
    setSelectedInstalledId: setSelectedInstalledIdForReplacement,
    selectedInstalledOption,
    deleteSourceRound,
    setDeleteSourceRound,
    chooseLocalVideo,
    chooseLocalFunscript,

    // Hero
    heroOptions,
    selectedHeroId,
    setSelectedHeroId,
    selectedHeroOption,
    heroName,
    setHeroName,
    heroAuthor,
    setHeroAuthor,
    heroDescription,
    setHeroDescription,
    loadSelectedHero,

    // Video / timeline
    durationMs,
    setDurationMs,
    currentTimeMs,
    setCurrentTimeMs,
    syncPreviewTimeMs,
    previewSkipsCuts,
    setPreviewSkipsCuts,
    markInMs,
    setMarkInMs,
    markOutMs,
    setMarkOutMs,
    zoomPxPerSec,
    timelineWidthPx,
    funscriptActions,
    getVideoSrc,
    ensurePlayableVideo,
    handleVideoError,
    togglePlayback,
    seekToMs,
    jumpToRandomPoint,
    setTimelineZoom,
    onTimelineWheel,
    onTimelinePointerDown,

    // Segments
    sortedSegments,
    selectedSegmentId,
    selectedIds,
    toggleRound: (id: string) => setSelectedSegmentId({ toggle: id }),
    setSelectedSegmentId,
    selectedSegment,
    allowOverlappingSegments,
    setAllowOverlappingSegments: (enabled: boolean) => {
      if (!enabled && hasOverlap(sortedSegments)) {
        setError("Separate overlapping rounds before disabling overlap.");
        return;
      }
      setOverlap(enabled);
      setError(null);
    },
    addSegmentFromMarks,
    addCutFromMarks,
    extractInvasion,
    segmentCutMarks,
    setSegmentCutMarkIn,
    setSegmentCutMarkOut,
    clearSegmentCutMarks,
    addCutToSegmentFromLocalMarks,
    removeSegment,
    removeCut,
    setSegmentType,
    setSegmentCustomName,
    setSegmentExcludeFromNumbering,
    setSegmentBpm,
    resetSegmentBpm,
    setSegmentDifficulty,
    resetSegmentDifficulty,
    updateSegmentTiming,
    nudgeSelectedSegment,
    moveSelectedSegmentStartToPlayhead,
    moveSelectedSegmentEndToPlayhead,
    selectNextSegment,
    selectPreviousSegment,
    selectSegmentAtPlayhead,
    seekToSelectedSegmentStart,
    seekToSelectedSegmentEnd,
    clearMarks,
    clearSelection,
    clearTransientEditorState,
    mergeSegmentWithNext,
    splitSegmentAtPlayhead,

    // Detection
    detectedSegments,
    pauseGapDraft,
    setPauseGapDraft,
    minRoundDraft,
    setMinRoundDraft,
    autoTrimRounds,
    setAutoTrimRounds,
    trimAllowanceDraft,
    setTrimAllowanceDraft,
    commitPauseGapDraft,
    commitMinRoundDraft,
    commitTrimAllowanceDraft,
    isDetecting,
    runAutoDetect,
    runAdaptiveAutoDetectAndApply,
    runTargetCountAutoDetect,
    runThreeMinutePauseDetectAndApply,
    targetSegmentCountDraft,
    setTargetSegmentCountDraft,
    targetDetectionResultSummary,
    applyDetectedSuggestions,
    trimExistingSegmentsToActions,

    // Save
    canSave,
    isSaving,
    saveConvertedRounds,

    // UI
    sourceSummary,
    message,
    error,
    resetSourceSelection,
    showHotkeys,
    toggleHotkeys,
    showHotkeysOverlay,
    hideHotkeysOverlay,
    canLoadPreviousUnconverted,
    canLoadNextUnconverted,
    unconvertedPositionLabel,
    loadNextUnconvertedRound,
    loadPreviousUnconvertedRound,
    focusTargetSegmentCountInput,

    // Undo/Redo
    canUndo: canUndoState,
    canRedo: canRedoState,
    undo: handleUndo,
    redo: handleRedo,
  };
}
