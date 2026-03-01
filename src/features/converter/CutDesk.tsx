import { createPortal } from "react-dom";
import { defaultFilters } from "./sourceSearch";
import { SourceFinder, type FinderScope } from "./SourceFinder";
import { TimeField } from "./TimeField";
import { reducedMotion, revealRound, standardEasing } from "./cutMotion";
import { useCallback, useLayoutEffect, useEffect, useRef, useState } from "react";
import {
  Search,
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CheckCheck,
  Columns2,
  FolderOpen,
  History,
  Layers,
  Keyboard,
  Merge,
  Plus,
  Redo2,
  Scissors,
  Split,
  Trash2,
  Undo2,
  WandSparkles,
  X,
  Film,
  RotateCcw,
} from "lucide-react";
import type { ConverterState } from "./useConverterState";
import { HotkeyOverlay } from "./HotkeyOverlay";
import { HeroPanel, pickHeroPanelProps } from "./HeroPanel";
import { AutoDetectionPanel, pickAutoDetectionPanelProps } from "./AutoDetectionPanel";
import { CutTimeline, type TimelineControls } from "./CutTimeline";
import { lowerBound, timecode } from "./cutTiming";
import { useFilm } from "./useFilm";
import { CutViewer, type ViewerControls } from "./CutViewer";
import { DEFAULT_ZOOM_PX_PER_SEC, type SegmentDraft, type SegmentType } from "./types";
import { BeatSyncDialog } from "../rounds/library/dialogs/BeatSyncDialog";
import { useSfwModeState } from "../../hooks/useSfwMode";
import { abbreviateNsfwText } from "../../utils/sfwText";
import "./cut.css";

type Mode = "Cut" | "Trim" | "Script";
type Tab = "Round" | "Hero" | "Detect" | "Source" | "History";
function kept(v: SegmentDraft) {
  return (
    v.endTimeMs - v.startTimeMs - v.cutRanges.reduce((t, c) => t + c.endTimeMs - c.startTimeMs, 0)
  );
}

export function CutDesk({
  s,
  search,
  playlist,
  changeMinimum,
}: {
  changeMinimum: (value: number) => void;
  s: ConverterState;
  search: () => void;
  playlist: () => void;
}) {
  const [finder, setFinder] = useState<FinderScope | null>(null);
  const [mode, setMode] = useState<Mode>("Cut");
  const [tab, setTab] = useState<Tab>(s.heroName ? "Round" : "Hero");
  const [focusRound, setFocusRound] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [loopId, setLoopId] = useState<string>();
  const [fps, setFps] = useState(30);
  const [pending, setPending] = useState<SegmentDraft[] | null>(null);
  const [filter, setFilter] = useState("");
  const help = useRef<HTMLDialogElement>(null);
  const { enabled: sfw, resolved } = useSfwModeState();
  const [syncing, setSyncing] = useState(false);
  const safe = (text: string) => abbreviateNsfwText(text, sfw);
  const v = s.selectedSegment,
    rounds = s.sortedSegments;
  const src = s.getVideoSrc(s.videoUri);
  const filmSrc =
    resolved &&
    !sfw &&
    src &&
    /^(app:\/\/media\/|file:|blob:)/.test(src) &&
    !src.includes("transcode=")
      ? src
      : undefined;
  const queue = useFilm(rounds.length ? filmSrc : undefined);
  const cut = v?.cutRanges.find((c) => c.id === s.selectedCutId) ?? v?.cutRanges[0];
  const join = mode === "Trim" ? cut : undefined;
  const focused = focusRound && !join && s.selectedIds.size === 1 ? v : null;
  const loop = !!join && loopId === join.id;
  const setLoop = (on: boolean) => setLoopId(on ? join?.id : undefined);
  const confirm = pending === rounds && tab === "Hero" && s.deleteSourceRound;
  const busy = s.isDetecting || s.isSaving || s.isConvertingHardMode;
  const blocked = busy || s.draft.status !== "saved";
  useEffect(() => {
    if (s.showHotkeys) {
      help.current?.showModal?.();
      help.current?.querySelector("input")?.focus();
    } else help.current?.close?.();
  }, [s.showHotkeys]);
  const [previousJoin, setPreviousJoin] = useState(join?.id);
  if (previousJoin !== join?.id) {
    setPreviousJoin(join?.id);
    setLoopId(undefined);
  }
  const [previousDetection, setPreviousDetection] = useState(s.detectedSegments);
  if (previousDetection !== s.detectedSegments) {
    setPreviousDetection(s.detectedSegments);
    if (s.detectedSegments.length) setTab("Detect");
  }
  const pendingFocus = useRef<Tab | null>(null);
  const targetInput = s.targetSegmentCountInputRef;
  const focusField = useCallback(
    (tab: Tab) => {
      const field =
        tab === "Detect"
          ? targetInput.current
          : desk.current?.querySelector<HTMLInputElement>(".cut-body input");
      field?.focus();
      field?.select();
    },
    [targetInput]
  );
  const editField = useCallback(
    (next: Tab) => {
      if (tab === next) {
        focusField(next);
        return;
      }
      pendingFocus.current = next;
      setTab(next);
    },
    [tab, focusField]
  );
  useLayoutEffect(() => {
    if (pendingFocus.current === tab) focusField(tab);
    pendingFocus.current = null;
  }, [tab, focusField]);
  useEffect(() => {
    const open = () => editField("Detect");
    window.addEventListener("converter:detect", open);
    return () => window.removeEventListener("converter:detect", open);
  }, [editField]);
  function find(scope: FinderScope) {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    s.videoRef.current?.pause();
    setLoop(false);
    setPending(null);
    setFinder(scope);
  }
  function selectRound(id: string) {
    const row = rounds.find((r) => r.id === id);
    if (!row) return;
    s.setSelectedSegmentId(id);
    s.seekToMs(row.startTimeMs);
    setTab("Round");
  }
  function extractInvasion() {
    if (s.markInMs === null || s.markOutMs === null) {
      s.extractInvasion();
      return;
    }
    if (!s.extractInvasion()) return;
    setLoop(false);
    s.videoRef.current?.pause();
    s.seekToMs(Math.min(s.markInMs, s.markOutMs));
    if (mode === "Trim") setMode("Cut");
    setTab("Round");
  }
  function openJoin(id: string, round = v) {
    s.setSelectedCutId(id);
    setMode("Trim");
    s.videoRef.current?.pause();
    const c = round?.cutRanges.find((c) => c.id === id);
    if (c) s.seekToMs(c.startTimeMs);
  }
  function trim(a: number, b: number) {
    if (!v || !cut) return;
    const applied = s.applySegments(
      rounds.map((r) =>
        r.id !== v.id
          ? r
          : {
              ...r,
              cutRanges: r.cutRanges.map((c) =>
                c.id === cut.id ? { ...c, startTimeMs: a, endTimeMs: b } : c
              ),
            }
      )
    );
    if (applied && !loop) {
      s.videoRef.current?.pause();
      s.seekToMs(a);
    }
  }
  function save() {
    if (blocked) return;
    if (!s.canSave) {
      setTab("Hero");
      void s.saveConvertedRounds();
      return;
    }
    if (s.sourceMode === "installed" && s.deleteSourceRound && !confirm) {
      setTab("Hero");
      setPending(rounds);
      return;
    }
    setPending(null);
    void s.saveConvertedRounds();
  }
  const viewer = useRef<ViewerControls>(null);
  const timeline = useRef<TimelineControls>(null);
  function go(time: number | null | undefined) {
    if (time == null) return;
    setLoop(false);
    s.videoRef.current?.pause();
    s.seekToMs(time);
  }
  function visitCut(dir: number) {
    if (!v || !cut) return;
    const ranges = v.cutRanges;
    const index = join ? ranges.indexOf(join) : dir > 0 ? -1 : 0;
    setLoop(false);
    openJoin(ranges[(index + dir + ranges.length) % ranges.length].id);
  }
  function focusRegion(dir: number) {
    const regions = Array.from(
      desk.current?.querySelectorAll<HTMLElement>(
        "header,.cut-bin,.cut-viewer,.cut-inspector,.cut-tools,.cut-timeline,footer"
      ) ?? []
    ).filter((region) => region.offsetHeight);
    const index = regions.findIndex((region) => region.contains(document.activeElement));
    for (let i = 1; i <= regions.length; i++) {
      const region =
        regions[((index < 0 && dir < 0 ? 0 : index) + dir * i + regions.length) % regions.length];
      const button = region.querySelector<HTMLElement>('button:enabled:not([tabindex="-1"])');
      if (button) {
        button.focus();
        break;
      }
    }
  }
  function nudge(start: boolean, dir: number) {
    if (!v || (mode === "Trim" && !join)) return;
    if (join) {
      const delta = Math.round((dir * 1000) / fps);
      trim(join.startTimeMs + (start ? delta : 0), join.endTimeMs + (start ? 0 : delta));
    } else if (start) s.updateSegmentTiming(v.id, v.startTimeMs + dir * 100, v.endTimeMs);
    else s.nudgeSelectedSegment(dir * 100);
  }
  useLayoutEffect(() => {
    s.registerDeskCommands({
      "extract-invasion": extractInvasion,
      findSources: () => find("Unconverted"),
      findRounds: () => find("This edit"),
      cut: () => setMode("Cut"),
      trim: () => setMode("Trim"),
      script: () => setMode("Script"),
      tabRound: () => setTab("Round"),
      tabHero: () => setTab("Hero"),
      tabDetect: () => setTab("Detect"),
      tabSource: () => setTab("Source"),
      tabHistory: () => setTab("History"),
      name: () => (v ? editField("Round") : setTab("Round")),
      hero: () => editField("Hero"),
      jump: () => viewer.current?.jump(),
      backFrame: () => viewer.current?.step(-1),
      nextFrame: () => viewer.current?.step(1),
      slower: () => viewer.current?.speed(-1),
      faster: () => viewer.current?.speed(1),
      fullscreen: () => viewer.current?.fullscreen(),
      ...(expanded ? { "clear-transient-state": () => viewer.current?.fullscreen() } : {}),
      "play-pause": () => viewer.current?.playPause(),
      mute: () => viewer.current?.mute(),
      skip: () => {
        if (!join) s.setPreviewSkipsCuts(!s.previewSkipsCuts);
      },
      loop: () => viewer.current?.loop(),
      compare: () => viewer.current?.compare(),
      start: () => go(0),
      end: () => go(s.durationMs),
      in: () => go(s.markInMs),
      out: () => go(s.markOutMs),
      prevPoint: () => go(s.funscriptActions[lowerBound(s.funscriptActions, s.readTime()) - 1]?.at),
      nextPoint: () => go(s.funscriptActions[lowerBound(s.funscriptActions, s.readTime() + 1)]?.at),
      snap: () => timeline.current?.snap(),
      fit: () => timeline.current?.fit(),
      "zoom-in": () => timeline.current?.zoom(1.5),
      "zoom-out": () => timeline.current?.zoom(1 / 1.5),
      "zoom-reset": () => {
        timeline.current?.reset();
        s.setTimelineZoom(DEFAULT_ZOOM_PX_PER_SEC);
      },
      overlap: () => s.setAllowOverlappingSegments(!s.allowOverlappingSegments),
      cycle: () => {
        const time = s.readTime(),
          active = rounds.filter((r) => r.startTimeMs <= time && time < r.endTimeMs);
        if (active.length)
          s.setSelectedSegmentId(
            active[(active.findIndex((r) => r.id === v?.id) + 1) % active.length].id
          );
      },
      prevCut: () => visitCut(-1),
      nextCut: () => visitCut(1),
      earlier: () => nudge(true, -1),
      later: () => nudge(true, 1),
      "nudge-end-backward": () => nudge(false, -1),
      "nudge-end-forward": () => nudge(false, 1),
      "delete-segment": () => {
        if (v && mode !== "Trim") s.removeSegment(v.id);
      },
      restore: () => {
        if (v && join) s.removeCut(v.id, join.id);
      },
      nextRegion: () => focusRegion(1),
      previousRegion: () => focusRegion(-1),
      adaptive: () => {
        if (!busy && s.funscriptUri && s.durationMs > 0) void s.runAdaptiveAutoDetectAndApply();
      },
      pauses: () => {
        if (!busy && s.funscriptUri) void s.runThreeMinutePauseDetectAndApply();
      },
      trimExisting: () => {
        if (!busy && s.funscriptUri && s.durationMs > 0 && rounds.length)
          void s.trimExistingSegmentsToActions();
      },
      search: () => {
        if (!busy) search();
      },
      playlist: () => {
        if (!blocked) playlist();
      },
      sources: () => {
        if (!blocked) s.goToSelectStep();
      },
      backup: s.draft.exportDraft,
      attach: () => {
        if (!busy) void s.attachLocalFunscript();
      },
    });
    s.registerSave(save);
    return () => {
      s.registerDeskCommands(null);
      s.registerSave(null);
    };
  });
  const desk = useRef<HTMLElement>(null);
  const previousMode = useRef(mode);
  useLayoutEffect(() => {
    const before = previousMode.current;
    previousMode.current = mode;
    const root = desk.current;
    if (!root || before === mode || reducedMotion()) return;
    // Keep the new layout interactive from the first frame. Limit travel even when
    // the timeline moves from the bottom of the window to the top.
    const vertical = mode === "Script" || before === "Script";
    const direction = mode === "Script" ? 1 : -1;
    const moves = Array.from(
      root.querySelectorAll<HTMLElement>(
        vertical ? ".cut-stage,.cut-timeline" : ".cut-viewer,.cut-bin"
      ),
      (el) => {
        const offset = vertical
          ? "translateY(" + direction * (el.classList.contains("cut-stage") ? -10 : 10) + "px)"
          : "translateX(" + (mode === "Trim" ? 10 : -10) + "px)";
        return el.animate?.(
          [
            { opacity: 0.76, transform: offset },
            { opacity: 1, transform: "none" },
          ],
          { duration: 200, easing: standardEasing }
        );
      }
    );
    const cancel = () => moves.forEach((m) => m?.cancel());
    root.addEventListener("pointerdown", cancel, true);
    root.addEventListener("wheel", cancel, true);
    return () => {
      cancel();
      root.removeEventListener("pointerdown", cancel, true);
      root.removeEventListener("wheel", cancel, true);
    };
  }, [mode]);
  useLayoutEffect(() => {
    if (queue.current) return revealRound(queue.current);
  }, [v?.id, mode, filmSrc, queue]);
  const count = s.selectedIds.size;
  const marks = s.markInMs !== null && s.markOutMs !== null;
  return (
    <main
      ref={desk}
      className={"cut-desk mode-" + mode}
      data-controller-skip="true"
      onMouseDownCapture={(e) => {
        if ((e.target as HTMLElement).closest("button")) {
          e.preventDefault();
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }
      }}
    >
      <header className="cut-bar">
        <button disabled={blocked} onClick={s.goToSelectStep}>
          <ArrowLeft /> Sources
        </button>
        <div className="source-nav">
          <button
            title="Previous unconverted round · Alt+Left"
            aria-label="Previous unconverted round"
            disabled={blocked || !s.canLoadPreviousUnconverted}
            onClick={() => void s.loadPreviousUnconvertedRound()}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label="Find rounds"
            title={(s.unconvertedPositionLabel ?? "No unconverted rounds") + " · Ctrl/Cmd+F"}
            aria-haspopup="dialog"
            onClick={() => find("Unconverted")}
          >
            <Search />
            <span>Find rounds</span>
            <code>
              {s.currentUnconvertedIndex >= 0 ? s.currentUnconvertedIndex + 1 + "/" : ""}
              {s.unconvertedSourceOptions.length}
            </code>
          </button>
          {(s.sourceFilters.query ||
            s.sourceFilters.script !== "all" ||
            s.minimumVideoLengthMinutes > 0) && (
            <button
              aria-label="Clear round filters"
              title="Show all unconverted rounds"
              onClick={() => {
                s.setSourceFilters(defaultFilters);
                changeMinimum(0);
              }}
            >
              <X />
            </button>
          )}
          <button
            title="Next unconverted round · Alt+Right"
            aria-label="Next unconverted round"
            disabled={blocked || !s.canLoadNextUnconverted}
            onClick={() => void s.loadNextUnconvertedRound()}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="cut-modes">
          {(
            [
              ["Cut", Scissors],
              ["Trim", Columns2],
              ["Script", Activity],
            ] as const
          ).map(([m, Icon]) => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                if (m === "Trim" && cut) openJoin(cut.id);
              }}
            >
              <Icon />
              {m}
            </button>
          ))}
        </div>
        <b
          className="cut-title"
          title={safe(s.heroName || s.selectedSourceInfo?.name || "Untitled")}
        >
          {safe(s.heroName || s.selectedSourceInfo?.name || "Untitled")}
        </b>
        {s.draft.status === "saved" ? (
          <button className="cut-good" onClick={() => setTab("History")}>
            <CheckCheck /> Draft saved
          </button>
        ) : (
          <>
            <button className="cut-error" onClick={s.draft.retry}>
              {s.draft.status === "unreadable"
                ? "Unreadable draft · Retry with backup"
                : "Draft failed · Retry"}
            </button>
            <button onClick={s.draft.exportDraft}>Export backup</button>
          </>
        )}
        <button title="Draft history" onClick={() => setTab("History")}>
          <History />
        </button>
        <button title="Guide and shortcuts · ?" onClick={s.showHotkeysOverlay}>
          <Keyboard /> Guide
        </button>
        <button className="cut-primary" disabled={blocked} onClick={save}>
          {s.published && !s.isSaving && !confirm && (
            <CheckCheck className="cut-published" aria-label="Rounds saved" />
          )}
          {s.isSaving
            ? "Saving…"
            : !s.heroName.trim()
              ? "Name hero"
              : confirm
                ? "Confirm replacement"
                : "Save " + rounds.length + " rounds"}
        </button>
      </header>
      <div className="cut-stage">
        <aside className="cut-bin">
          <div className="cut-bar">
            <b>{count > 1 ? count + " selected" : "Rounds · " + rounds.length}</b>
            <button
              title="Find in this edit · Ctrl/Cmd+Shift+F"
              aria-label="Find in this edit"
              onClick={() => find("This edit")}
            >
              <Search />
            </button>
            <span className="cut-space" />
            <button
              title="Previous round"
              disabled={!rounds.length}
              onClick={s.selectPreviousSegment}
            >
              <ChevronLeft />
            </button>
            <button title="Next round" disabled={!rounds.length} onClick={s.selectNextSegment}>
              <ChevronRight />
            </button>
          </div>
          <div ref={queue} className="cut-queue">
            {rounds.map((r, i) => (
              <button
                key={r.id}
                tabIndex={r.id === v?.id || (!v && i === 0) ? 0 : -1}
                title={safe(r.customName || r.type) + " · " + timecode(kept(r))}
                aria-pressed={s.selectedIds.has(r.id)}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    s.toggleRound(r.id);
                    setTab("Round");
                  } else selectRound(r.id);
                }}
              >
                {filmSrc ? (
                  <canvas
                    key={filmSrc + ":" + r.startTimeMs}
                    data-at={r.startTimeMs}
                    aria-hidden
                    width={160}
                    height={90}
                  />
                ) : (
                  <Film />
                )}
                <span>
                  <b>
                    {String(i + 1).padStart(2, "0")}
                    {"  "}
                    {safe(r.customName || r.type)}
                  </b>
                  <code>
                    {timecode(kept(r))}
                    {r.cutRanges.length ? " · " + r.cutRanges.length + " cut" : ""}
                  </code>
                </span>
              </button>
            ))}
          </div>
          {!rounds.length && (
            <div className="cut-empty">
              <Film />
              <b>Create your first round</b>
              <p>Set In and Out with I and O, then press Enter.</p>
              <button onClick={() => setTab("Detect")}>
                <WandSparkles /> Auto-detect
              </button>
            </div>
          )}
        </aside>
        <CutViewer
          ref={viewer}
          expanded={expanded}
          setExpanded={setExpanded}
          focusRound={focusRound}
          focused={focused}
          setFocusRound={setFocusRound}
          s={s}
          join={join}
          loop={loop}
          setLoop={setLoop}
          fps={fps}
          setFps={setFps}
        />
        <aside className="cut-inspector">
          <div className="cut-bar">
            {(["Round", "Hero", "Detect", "Source"] as const).map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <div className="cut-body" key={tab}>
            {tab === "Round" &&
              (v && count > 1 ? (
                <div className="cut-form">
                  <b>{count} rounds selected</b>
                  <button onClick={() => s.mergeSegmentWithNext(v.id)}>
                    <Merge /> Merge selected
                  </button>
                  <small>
                    Keep the earliest round’s details and all cut outs. Include the footage between
                    rounds.
                  </small>
                  <label>
                    Set type
                    <select
                      value=""
                      onChange={(e) => s.setSegmentType(v.id, e.target.value as SegmentType)}
                    >
                      <option disabled value="">
                        Choose type
                      </option>
                      {["Normal", "Interjection", "Cum"].map((type) => (
                        <option value={type} key={type}>
                          {safe(type)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button onClick={() => s.removeSegment(v.id)}>
                    <Trash2 /> Delete selected
                  </button>
                  <button onClick={() => s.setSelectedSegmentId(v.id)}>Keep one selected</button>
                </div>
              ) : v ? (
                <div className="cut-form" key={v.id}>
                  <div>
                    <input
                      aria-label="Round name"
                      placeholder="Auto round name"
                      value={v.customName ?? ""}
                      onChange={(e) => s.setSegmentCustomName(v.id, e.target.value)}
                    />
                    <button title="Delete round · Delete" onClick={() => s.removeSegment(v.id)}>
                      <Trash2 />
                    </button>
                  </div>
                  <label>
                    Type
                    <select
                      value={v.type}
                      onChange={(e) => s.setSegmentType(v.id, e.target.value as SegmentType)}
                    >
                      {["Normal", "Interjection", "Cum"].map((t) => (
                        <option key={t} value={t}>
                          {safe(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div>
                    Start
                    <TimeField
                      label="Round start"
                      value={v.startTimeMs}
                      change={(n) => s.updateSegmentTiming(v.id, n, v.endTimeMs)}
                    />
                    <button
                      title="Start at playhead"
                      onClick={s.moveSelectedSegmentStartToPlayhead}
                    >
                      S
                    </button>
                  </div>
                  <div>
                    End
                    <TimeField
                      label="Round end"
                      value={v.endTimeMs}
                      change={(n) => s.updateSegmentTiming(v.id, v.startTimeMs, n)}
                    />
                    <button title="End at playhead" onClick={s.moveSelectedSegmentEndToPlayhead}>
                      E
                    </button>
                  </div>
                  <div>
                    Kept <code className="cut-good">{timecode(kept(v))}</code>
                  </div>
                  <b>Cut outs · {v.cutRanges.length}</b>
                  {v.cutRanges.map((c) => (
                    <div key={c.id}>
                      <button aria-pressed={join?.id === c.id} onClick={() => openJoin(c.id)}>
                        <Scissors />
                        <code>
                          {timecode(c.startTimeMs)} → {timecode(c.endTimeMs)}
                        </code>
                      </button>
                      <button
                        title="Restore excluded range"
                        onClick={() => s.removeCut(v.id, c.id)}
                      >
                        <RotateCcw />
                      </button>
                    </div>
                  ))}
                  {!v.cutRanges.length && (
                    <small>Mark a range inside this round and press C to exclude it.</small>
                  )}
                  <label>
                    BPM
                    <input
                      type="number"
                      min="1"
                      max="400"
                      value={v.bpm ?? ""}
                      onChange={(e) => s.setSegmentBpm(v.id, e.target.value)}
                    />
                    <button onClick={() => s.resetSegmentBpm(v.id)}>Auto</button>
                  </label>
                  <label>
                    Difficulty
                    <input
                      type="number"
                      min="1"
                      max="5"
                      value={v.difficulty ?? ""}
                      onChange={(e) => s.setSegmentDifficulty(v.id, e.target.value)}
                    />
                    <button onClick={() => s.resetSegmentDifficulty(v.id)}>Auto</button>
                  </label>
                  <label>
                    Exclude from numbering
                    <input
                      type="checkbox"
                      checked={v.excludeFromNumbering}
                      onChange={(e) => s.setSegmentExcludeFromNumbering(v.id, e.target.checked)}
                    />
                  </label>
                </div>
              ) : (
                <p>Select a round to inspect its timing, cut outs and metadata.</p>
              ))}
            {tab === "Hero" && (
              <>
                {confirm && (
                  <p className="cut-error">
                    Saving replaces the installed source. Review the option below.
                  </p>
                )}
                <HeroPanel
                  {...pickHeroPanelProps(s)}
                  canSave={s.canSave && !blocked}
                  onSave={save}
                />
                <label className="cut-option">
                  <input
                    type="checkbox"
                    checked={s.allowOverlappingSegments}
                    onChange={(e) => s.setAllowOverlappingSegments(e.target.checked)}
                  />{" "}
                  Allow overlapping rounds
                </label>
              </>
            )}
            {tab === "Detect" && (
              <>
                {!s.funscriptUri && (
                  <button onClick={() => void s.attachLocalFunscript()}>Attach funscript</button>
                )}
                {s.detectedSegments.length > 0 && (
                  <div className="cut-proposals" key={s.detectedSegments[0].id}>
                    <b>Preview · {s.detectedSegments.length} proposed rounds</b>
                    <div>
                      {s.detectedSegments.map((r, i) => (
                        <button
                          key={r.id}
                          onClick={() => s.seekToMs(r.startTimeMs)}
                          title="Seek to proposed round"
                        >
                          <span>{i + 1}</span>
                          <code>
                            {timecode(r.startTimeMs)} – {timecode(r.endTimeMs)}
                          </code>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <AutoDetectionPanel {...pickAutoDetectionPanelProps(s)} />
                <button
                  disabled={busy || !s.funscriptUri}
                  onClick={() => void s.runThreeMinutePauseDetectAndApply()}
                >
                  Detect 3-minute pauses
                </button>
              </>
            )}
            {tab === "Source" && (
              <div className="cut-form">
                <b>{safe(s.selectedSourceInfo?.name ?? s.sourceSummary)}</b>
                <small>{safe(s.funscriptUri?.split("/").pop() || "No funscript attached")}</small>
                <button onClick={() => void s.attachLocalFunscript()}>
                  <FolderOpen /> Attach funscript
                </button>
                <button onClick={search}>Search EroScripts</button>
                {s.funscriptUri && (
                  <>
                    <label>
                      Script offset (ms)
                      <input
                        type="number"
                        disabled={busy}
                        min={-2000}
                        max={2000}
                        placeholder="Global"
                        value={s.funscriptOffsetMs ?? ""}
                        onChange={(e) =>
                          s.editScript(
                            e.target.value === ""
                              ? null
                              : Math.max(-2000, Math.min(2000, Math.round(e.target.valueAsNumber))),
                            s.invertFunscript
                          )
                        }
                      />
                    </label>
                    <small>Positive plays earlier. Leave blank for global timing.</small>
                    <button
                      disabled={busy || !/^(app:\/\/media\/|file:)/.test(s.videoUri)}
                      title="Match a visible beat indicator in a local video"
                      onClick={() => {
                        s.videoRef.current?.pause();
                        setSyncing(true);
                      }}
                    >
                      Detect offset
                    </button>
                    <button
                      disabled={busy}
                      aria-pressed={s.invertFunscript}
                      onClick={() => s.editScript(s.funscriptOffsetMs, !s.invertFunscript)}
                    >
                      Invert script
                    </button>
                  </>
                )}
                <button
                  disabled={!s.funscriptUri || busy}
                  onClick={() => void s.convertAttachedFunscriptToHardMode()}
                >
                  Convert to hard mode
                </button>
                <small>{s.unconvertedPositionLabel}</small>
                <div>
                  <button
                    disabled={blocked || !s.canLoadPreviousUnconverted}
                    onClick={() => void s.loadPreviousUnconvertedRound()}
                  >
                    Previous source
                  </button>
                  <button
                    disabled={blocked || !s.canLoadNextUnconverted}
                    onClick={() => void s.loadNextUnconvertedRound()}
                  >
                    Next source
                  </button>
                </div>
              </div>
            )}
            {tab === "History" && (
              <div className="cut-form">
                <b>Previous drafts · {s.draft.history.length}</b>
                <small>Choose a version to restore it. Your current edit stays in history.</small>
                <button onClick={s.draft.exportDraft}>Export backup</button>
                {s.draft.history.map((rev, i) => (
                  <button key={i} onClick={() => s.restoreRevision(rev.draft)}>
                    <History />
                    {new Date(rev.at).toLocaleTimeString()} · {rev.draft.segments.length} rounds ·{" "}
                    {rev.draft.segments.reduce((n, r) => n + r.cutRanges.length, 0)} cuts
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
      <div className="cut-bar cut-tools">
        <button title="Undo" disabled={!s.canUndo} onClick={s.undo}>
          <Undo2 />
        </button>
        <button title="Redo" disabled={!s.canRedo} onClick={s.redo}>
          <Redo2 />
        </button>
        {join && v ? (
          <>
            <b>Trim</b>
            {(["In", "Out"] as const).map((label, i) => {
              const time = i ? join.endTimeMs : join.startTimeMs;
              const change = (n: number) =>
                i ? trim(join.startTimeMs, n) : trim(n, join.endTimeMs);
              return (
                <span className="cut-control" key={join.id + label}>
                  {label}
                  <button onClick={() => change(Math.round(time - 1000 / fps))}>−1f</button>
                  <TimeField label={"Cut " + label} value={time} change={change} />
                  <button onClick={() => change(Math.round(time + 1000 / fps))}>+1f</button>
                </span>
              );
            })}
            <button onClick={() => s.removeCut(v.id, join.id)}>Restore range</button>
            <span className="cut-space" />
            <button className="cut-primary" onClick={() => setMode("Cut")}>
              Done
            </button>
          </>
        ) : (
          <>
            <button onClick={() => s.setMarkInMs(s.readTime())}>
              <kbd>I</kbd> In {s.markInMs !== null && <code>{timecode(s.markInMs)}</code>}
            </button>
            <button onClick={() => s.setMarkOutMs(s.readTime())}>
              <kbd>O</kbd> Out {s.markOutMs !== null && <code>{timecode(s.markOutMs)}</code>}
            </button>
            <button title="Clear marks" onClick={s.clearMarks}>
              <X />
            </button>
            <button disabled={!marks} onClick={s.addSegmentFromMarks}>
              <Plus /> Round <kbd>↵</kbd>
            </button>
            <button disabled={!marks} onClick={s.addCutFromMarks}>
              <Scissors /> Cut out <kbd>C</kbd>
            </button>
            <button
              className="cut-invasion"
              title="Cut out and add as an Interjection on the next lane · Shift+C"
              aria-keyshortcuts="Shift+C"
              disabled={!marks || s.isSaving}
              onClick={extractInvasion}
            >
              <Layers /> Invasion <kbd>⇧C</kbd>
            </button>
            <button onClick={s.splitSegmentAtPlayhead}>
              <Split /> Split <kbd>K</kbd>
            </button>
            <button disabled={!v} onClick={() => v && s.mergeSegmentWithNext(v.id)}>
              <Merge /> Merge {count > 1 ? count : ""} <kbd>M</kbd>
            </button>
            <span className="cut-space" />
            <button
              aria-pressed={s.allowOverlappingSegments}
              title="Allow overlapping rounds"
              onClick={() => s.setAllowOverlappingSegments(!s.allowOverlappingSegments)}
            >
              <Layers /> Overlap
            </button>
            <button onClick={() => setTab("Detect")}>
              <WandSparkles /> Detect
            </button>
          </>
        )}
      </div>
      <CutTimeline
        ref={timeline}
        focused={focused}
        onScrub={() => setLoop(false)}
        onToggleRound={(id) => {
          s.toggleRound(id);
          setTab("Round");
        }}
        onRound={(round, gap) => {
          s.setSelectedSegmentId(round.id);
          setTab("Round");
          if (gap) openJoin(gap, round);
        }}
        onRange={() => {
          if (mode === "Trim") setMode("Cut");
        }}
        previewDetection={tab === "Detect"}
        sfw={sfw}
        s={s}
        filmSrc={mode === "Cut" && s.durationMs ? filmSrc : undefined}
      />
      {syncing &&
        s.funscriptUri &&
        createPortal(
          <div role="dialog" aria-modal="true">
            <BeatSyncDialog
              videoUri={s.videoUri}
              uri={s.funscriptUri}
              inverted={s.invertFunscript}
              offset={String(s.funscriptOffsetMs ?? "")}
              onClose={() => setSyncing(false)}
              onOffset={(offset) => {
                s.editScript(offset, s.invertFunscript);
                setSyncing(false);
              }}
            />
          </div>,
          document.body
        )}
      <footer className="cut-bar">
        <span className="cut-sub">
          {s.sourceSummary} · {fps} fps
        </span>
        <span
          className={"cut-title " + (s.error ? "cut-error" : "")}
          role="status"
          title={s.error || s.message || ""}
        >
          {s.error ||
            (mode === "Trim" && !cut
              ? "Select an existing cut or mark In and Out, then press C."
              : s.message)}
        </span>
        <kbd>Space</kbd> Play <kbd>Shift + ← / →</kbd> 5s{" "}
        <button disabled={blocked} onClick={playlist}>
          Playlist workshop →
        </button>
      </footer>
      {finder && (
        <SourceFinder
          initial={finder}
          close={() => setFinder(null)}
          selectRound={selectRound}
          changeMinimum={changeMinimum}
          s={s}
          blocked={blocked}
        />
      )}
      <dialog
        onKeyDown={(e) => {
          if (e.key === "?" && !e.nativeEvent.isComposing && !e.repeat) {
            e.preventDefault();
            s.hideHotkeysOverlay();
          }
        }}
        ref={help}
        onClose={() => {
          setFilter("");
          s.hideHotkeysOverlay();
        }}
      >
        <div className="cut-bar">
          <b>Cut guide</b>
          <input
            aria-label="Find shortcut"
            placeholder="Find a key or action…"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              if (help.current) help.current.scrollTop = 0;
            }}
          />
          <span className="cut-space" />
          <button onClick={s.hideHotkeysOverlay}>
            <X /> Close
          </button>
        </div>
        {!filter && (
          <>
            {" "}
            <p>
              Name your hero, mark In and Out, then press Enter to create a round. Mark a smaller
              range and press C to skip it. Select a cut in Round to compare both sides and loop the
              join. Shift+C cuts out the marks and places an invasion (Interjection) on the next
              lane. Trim edits apply immediately. Undo with Ctrl/Cmd + Z.
            </p>
            <p>
              Select one round and turn on Pause at end beside Skip cuts. At the end, press Space to
              replay the round. Use J and L to check nearby frames. F expands the viewer. Esc
              returns to the timeline.
            </p>
            <p>
              Drag the ruler to mark a range and adjust its gold flags. Click a red gap to trim it.
              Ctrl/Cmd-click rounds to merge, change type or delete together. Right-click for marks
              and overlapping rounds. Wheel to zoom, middle-drag or Shift + wheel to pan. Snap
              aligns seeks and boundaries with nearby script points. Hold Alt to bypass it. The
              script is read-only. Frame timing starts at 30 fps and adjusts during playback.
            </p>
            <p>
              Drafts stay on this device. Save rounds to publish them to the playlist library. In a
              workshop test, K skips the round and Back to Editor returns to the workshop.
            </p>
          </>
        )}{" "}
        <HotkeyOverlay visible={s.showHotkeys} filter={filter} />
      </dialog>
    </main>
  );
}
