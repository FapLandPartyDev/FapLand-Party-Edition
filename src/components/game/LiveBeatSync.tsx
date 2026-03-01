import { createPortal } from "react-dom";
import { useId, useLayoutEffect, useEffect, useRef, useState, type RefObject } from "react";
import { useLingui } from "@lingui/react/macro";
import { playHoverSound, playSelectSound } from "../../utils/audio";
import { trpc } from "../../services/trpc";
import { observeStreamBeats } from "../../utils/streamBeatSync";
import { maxSearchMs, scanLiveSection } from "../../utils/liveBeatSync";
import type { BeatTarget, BeatWindow, Detector } from "../../utils/beatSync";
import type { FunscriptAction } from "../../game/media/playback";

const defaultSearchMs = 1000;
const center: Detector = { x: 0.5, y: 0.5, size: 0.05 };
const button =
  "rounded-md border border-white/25 bg-white/5 px-2.5 py-1.5 font-semibold hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-cyan-200";
type Props = {
  registerBack?: (handler: (() => void) | null) => void;
  moreButton?: RefObject<HTMLButtonElement | null>;
  onOpen?: () => void;
  toolbarSlot: HTMLSpanElement | null;
  video: RefObject<HTMLVideoElement | null>;
  videoUri: string;
  actions: FunscriptAction[];
  visible: boolean;
  roundOffsetMs?: number;
  onCorrection: (ms: number) => void;
};

export function LiveBeatSync({
  toolbarSlot,
  moreButton,
  registerBack,
  onOpen,
  video,
  videoUri,
  actions,
  visible,
  roundOffsetMs = 0,
  onCorrection,
}: Props) {
  const { t } = useLingui();
  const panelId = useId();
  const streaming = !/^(app:\/\/media\/|file:\/\/)/i.test(videoUri);
  const [enabled, setEnabled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [box, setBox] = useState(center);
  const [draft, setDraft] = useState(center);
  const [target, setTarget] = useState<BeatTarget>("auto");
  const [rangeMs, setRangeMs] = useState(defaultSearchMs);
  const [draftRange, setDraftRange] = useState(defaultSearchMs);
  const activeRange = useRef(defaultSearchMs);
  const rematch = useRef<(() => void) | null>(null);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<
    "searching" | "matched" | "empty" | "ambiguous" | "weak" | "error"
  >("searching");
  const [shift, setShift] = useState<number | null>(null);
  const [geometry, setGeometry] = useState({ width: 0, height: 0 });
  useEffect(() => () => onCorrection(0), [onCorrection]);
  const applied = useRef(0);
  // Limit each clock adjustment so local devices don't jump across a stroke.
  useEffect(() => {
    if (shift === null) {
      if (applied.current !== 0) onCorrection(0);
      applied.current = 0;
      return;
    }
    let timer: number | undefined;
    const step = () => {
      // A saved round offset already corrects content timing. Ramp only the difference.
      const delta = shift + roundOffsetMs;
      const remaining = delta - applied.current;
      applied.current += Math.sign(remaining) * Math.min(40, Math.abs(remaining));
      onCorrection(-applied.current);
      if (applied.current !== delta) timer = window.setTimeout(step, 200);
    };
    step();
    return () => window.clearTimeout(timer);
  }, [shift, roundOffsetMs, onCorrection]);
  useLayoutEffect(() => {
    if (!expanded) return;
    function back() {
      setEditing(false);
      if (!editing || !enabled) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        document.body.dataset.hapticsControlsOpen === "true" ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      back();
    }
    registerBack?.(back);
    window.addEventListener("keydown", escape, true);
    return () => {
      registerBack?.(null);
      window.removeEventListener("keydown", escape, true);
    };
  }, [registerBack, expanded, editing, enabled]);
  const phase = useRef<BeatTarget>("auto");
  const lastShift = useRef<number | null>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const hide = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (editing) {
      wasOpen.current = true;
      return;
    }
    if (expanded) hide.current?.focus({ preventScroll: true });
    else if (wasOpen.current) (moreButton?.current ?? pill.current)?.focus({ preventScroll: true });
    wasOpen.current = expanded;
  }, [expanded, editing, moreButton]);
  const detector = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editing && geometry.width > 0) detector.current?.focus({ preventScroll: true });
  }, [editing, geometry.width]);
  const [top, setTop] = useState(true);
  useEffect(() => {
    if (!editing) return;
    const v = video.current;
    if (!v) return;
    function measure() {
      if (!v?.videoWidth || !v.videoHeight) return;
      const scale = Math.min(v.clientWidth / v.videoWidth, v.clientHeight / v.videoHeight);
      setGeometry({ width: v.videoWidth * scale, height: v.videoHeight * scale });
    }
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(v);
    v.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      v.removeEventListener("resize", measure);
    };
  }, [editing, video]);
  useEffect(() => {
    if (!enabled || editing) return;
    const v = video.current;
    if (!v) return;
    let disposed = false;
    let pending = "";
    let lastTime = -Infinity;
    let intervalMs = 8000;
    let evidence: BeatWindow | null = null;
    function cancel() {
      rematch.current = null;
      if (pending) void trpc.db.cancelBeatScan.mutate(pending).catch(() => {});
      pending = "";
    }
    function match(previous: BeatWindow | null, sample: BeatWindow) {
      // Playback has already applied inversion. Keep the chosen phase across
      // windows so a drifting beat cannot flip to the opposite stroke.
      const scan = scanLiveSection(previous, sample, actions, phase.current, activeRange.current);
      evidence = scan.evidence;
      const result = scan.match;
      if (!result) {
        intervalMs = 8000;
        setStatus(!sample.hits.length ? "empty" : scan.ambiguous ? "ambiguous" : "weak");
        return;
      }
      phase.current = result.target;
      const next = Math.abs(result.shift) < 10 ? 0 : result.shift;
      // Absolute correction from the original timeline, never cumulative.
      if (lastShift.current === null || Math.abs(next - lastShift.current) >= 20) {
        lastShift.current = next;
        setShift(next);
        intervalMs = 8000;
      } else intervalMs = 24000;
      setStatus("matched");
    }
    async function check() {
      if (!v || disposed || pending || v.seeking || v.ended || !Number.isFinite(v.duration)) return;
      const now = Math.round(v.currentTime * 1000);
      if (Math.abs(now - lastTime) < intervalMs) return;
      const length = Math.floor(v.duration * 1000);
      const duration = Math.min(12000, length);
      if (duration < 1) return;
      const start = Math.max(0, Math.min(length - duration, now - 6000));
      lastTime = now;
      const scanId = crypto.randomUUID();
      rematch.current = null;
      pending = scanId;
      try {
        const sample = await trpc.db.scanBeatWindow.query({
          scanId,
          videoUri,
          start,
          duration,
          box,
        });
        if (disposed || pending !== scanId || v.seeking) return;
        if (v.currentTime * 1000 > sample.end + 1000) {
          lastTime = -Infinity;
          return;
        }
        const previous = evidence;
        rematch.current = () => {
          if (v.currentTime * 1000 > sample.end + 1000) {
            lastTime = -Infinity;
            void check();
            return;
          }
          match(previous, sample);
        };
        match(previous, sample);
      } catch {
        if (!disposed && pending === scanId) setStatus("error");
      } finally {
        if (pending === scanId) pending = "";
      }
    }
    function seek() {
      cancel();
      evidence = null;
      lastTime = -Infinity;
      phase.current = target;
      setStatus("searching");
    }
    if (streaming) {
      const stopObserving = observeStreamBeats(
        v,
        box,
        (sample) => {
          const previous = evidence;
          rematch.current = () => match(previous, sample);
          match(previous, sample);
        },
        () => setStatus("error")
      );
      v.addEventListener("seeking", seek);
      return () => {
        stopObserving();
        cancel();
        v.removeEventListener("seeking", seek);
      };
    }
    void check();
    v.addEventListener("timeupdate", check);
    v.addEventListener("seeking", seek);
    v.addEventListener("seeked", check);
    return () => {
      disposed = true;
      cancel();
      v.removeEventListener("timeupdate", check);
      v.removeEventListener("seeking", seek);
      v.removeEventListener("seeked", check);
    };
  }, [enabled, editing, video, videoUri, streaming, actions, box, target, revision]);
  // Re-score the latest video samples after dragging, without decoding them again.
  useEffect(() => {
    if (editing || !enabled || rangeMs === activeRange.current) return;
    const timer = window.setTimeout(() => {
      activeRange.current = rangeMs;
      phase.current = target;
      if (lastShift.current !== null && Math.abs(lastShift.current) > rangeMs) {
        lastShift.current = null;
        setShift(null);
      }
      rematch.current?.();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [rangeMs, enabled, editing, target]);
  function start() {
    setStatus("searching");
    setEnabled(true);
    setExpanded(true);
    setRevision((n) => n + 1);
  }
  function stop() {
    setEnabled(false);
    setExpanded(false);
    setEditing(false);
    setShift(null);
    lastShift.current = null;
    phase.current = "auto";
    setTarget("auto");
  }
  const side = Math.min(geometry.width, geometry.height) * draft.size;
  function move(x: number, y: number, size = draft.size) {
    if (!geometry.width || !geometry.height) return;
    const half = (Math.min(geometry.width, geometry.height) * size) / 2;
    const dx = half / geometry.width,
      dy = half / geometry.height;
    setDraft({ x: Math.min(1 - dx, Math.max(dx, x)), y: Math.min(1 - dy, Math.max(dy, y)), size });
  }
  function position(e: React.PointerEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    move((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  }
  const shownRange = editing ? draftRange : rangeMs;
  const label =
    shift === null
      ? status === "empty" || status === "weak" || status === "ambiguous"
        ? t`Waiting for beats`
        : status === "error"
          ? t`Scan failed`
          : t`Scanning…`
      : shift === 0
        ? t`Aligned`
        : shift > 0
          ? t`${shift} ms later`
          : t`${-shift} ms earlier`;
  // Keep the detector and panel outside the fading, inert toolbar.
  const trigger = (
    <button
      type="button"
      data-live-sync-control
      ref={pill}
      data-controller-focus-id="round-live-beat-sync"
      aria-expanded={expanded}
      aria-controls={expanded ? panelId : undefined}
      title={enabled ? t`Live sync · ${label}` : t`Live beat sync`}
      onMouseEnter={() => playHoverSound()}
      className={`pointer-events-auto rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${enabled || expanded ? "border-emerald-300/60 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/35" : "border-cyan-300/45 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/30"}`}
      onClick={() => {
        playSelectSound();
        if (expanded) {
          setEditing(false);
          setExpanded(false);
          return;
        }
        onOpen?.();
        setExpanded(true);
        if (!enabled) {
          setDraftRange(rangeMs);
          setDraft(box);
          setEditing(true);
        }
      }}
    >
      {t`Sync to beat indicator`}
    </button>
  );
  return (
    <>
      {visible && toolbarSlot && createPortal(trigger, toolbarSlot)}
      {enabled && !editing && (!visible || !expanded) && (
        <span
          className={`pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 rounded-lg bg-black/70 px-3 py-1 text-xs text-cyan-100 ${visible ? "bottom-20" : "top-3"}`}
        >{t`Live sync · ${label}`}</span>
      )}
      {editing && geometry.width > 0 && (
        <button
          type="button"
          data-live-sync-control
          ref={detector}
          aria-label={t`Beat detector position`}
          className="absolute left-1/2 top-1/2 z-[25] -translate-x-1/2 -translate-y-1/2 touch-none cursor-crosshair overflow-hidden"
          style={geometry}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            position(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) position(e);
          }}
          onKeyDown={(e) => {
            if (!e.key.startsWith("Arrow")) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.shiftKey ? 0.02 : 0.002;
            move(
              draft.x + (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
              draft.y + (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0)
            );
          }}
        >
          <span
            className="absolute -translate-x-1/2 -translate-y-1/2 border-2 border-emerald-300 shadow-[0_0_0_1px_black,0_0_0_9999px_#0003]"
            style={{
              left: draft.x * 100 + "%",
              top: draft.y * 100 + "%",
              width: side,
              height: side,
            }}
          />
        </button>
      )}
      {expanded && (visible || editing) ? (
        <section
          id={panelId}
          data-live-sync-control
          aria-label={t`Live beat sync`}
          className={`absolute z-[45] max-h-[min(60%,calc(100%-10rem))] w-80 max-w-[calc(100%-2rem)] cursor-auto space-y-2 overflow-auto rounded-xl border border-cyan-200/30 bg-zinc-950/95 p-3 text-xs text-zinc-100 shadow-xl ${editing && !top ? "bottom-28 left-4" : "top-20 right-4"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm text-cyan-100">{t`Live beat sync`}</strong>
            {editing && (
              <button
                type="button"
                data-controller-focus-id="beat-move"
                className={button}
                onClick={() => setTop(!top)}
              >
                {top ? t`Move down` : t`Move up`}
              </button>
            )}
            {enabled && (
              <button
                type="button"
                className={button}
                ref={hide}
                data-controller-focus-id="beat-hide"
                onClick={() => {
                  setEditing(false);
                  setExpanded(false);
                }}
              >{t`Hide`}</button>
            )}
          </div>
          <label className="block space-y-1">
            <span className="flex items-center justify-between gap-2">
              {t`Search range`}
              <span className="font-semibold tabular-nums text-cyan-100">±{shownRange} ms</span>
            </span>
            <input
              type="range"
              min={50}
              max={maxSearchMs}
              step={50}
              aria-label={t`Search range`}
              aria-valuetext={`±${shownRange} ms`}
              data-controller-focus-id="beat-range"
              className="block w-full accent-cyan-300"
              value={shownRange}
              onChange={(e) =>
                (editing ? setDraftRange : setRangeMs)(e.currentTarget.valueAsNumber)
              }
            />
          </label>
          {editing ? (
            <>
              <p>{t`Drag the square to the hit point. Use arrows to fine-tune.`}</p>
              <label className="flex items-center gap-2">
                {t`Box size`}
                <input
                  className="min-w-0 flex-1 accent-cyan-300"
                  data-controller-focus-id="beat-size"
                  type="range"
                  min="1"
                  max="20"
                  value={Math.round(draft.size * 100)}
                  onChange={(e) => move(draft.x, draft.y, +e.target.value / 100)}
                />
                {Math.round(draft.size * 100)}%
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={button}
                  data-controller-focus-id="beat-center"
                  onClick={() => setDraft(center)}
                >{t`Recenter`}</button>
                <button
                  type="button"
                  className={button}
                  data-controller-focus-id="beat-cancel"
                  onClick={() => {
                    setEditing(false);
                    if (!enabled) setExpanded(false);
                  }}
                >{t`Cancel`}</button>
                <button
                  type="button"
                  className={button}
                  data-controller-focus-id="beat-start"
                  onClick={() => {
                    setBox(draft);
                    setRangeMs(draftRange);
                    activeRange.current = draftRange;
                    if (lastShift.current !== null && Math.abs(lastShift.current) > draftRange) {
                      lastShift.current = null;
                      setShift(null);
                    }
                    phase.current = target;
                    setEditing(false);
                    start();
                  }}
                >
                  {enabled ? t`Use detector` : t`Start live sync`}
                </button>
              </div>
            </>
          ) : (
            <>
              <div role="status" className="space-y-1">
                <strong className="text-emerald-200">{label}</strong>
                <p>
                  {status === "searching"
                    ? streaming
                      ? t`Keep playing while live sync collects beats…`
                      : t`Checking beats near the playhead…`
                    : status === "matched"
                      ? t`Tracking drift during playback. Only this video is affected.`
                      : status === "error"
                        ? streaming
                          ? t`Cannot read frames from this stream. Try a local copy.`
                          : t`Scan failed. Check FFmpeg and the video file.`
                        : status === "empty" && shift === null
                          ? t`No flashes detected. Check the detector position.`
                          : status === "ambiguous"
                            ? t`Several timings fit. Collecting more beats automatically…`
                            : shift === null
                              ? t`No clear match yet. Adjust the detector or wait for more beats.`
                              : t`No clear match. Keeping the last correction.`}
                </p>
              </div>
              <label className="flex items-center justify-between">
                {t`Script beat`}
                <select
                  className="rounded bg-zinc-800 p-1.5"
                  data-controller-focus-id="beat-phase"
                  value={target}
                  onChange={(e) => {
                    const value = e.target.value as BeatTarget;
                    setTarget(value);
                    phase.current = value;
                    start();
                  }}
                >
                  <option value="auto">{t`Auto · best match`}</option>
                  <option value="low">{t`Low point`}</option>
                  <option value="high">{t`High point`}</option>
                  <option value="all">{t`Every action`}</option>
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={button}
                  data-controller-focus-id="beat-adjust"
                  onClick={() => {
                    setDraftRange(rangeMs);
                    setDraft(box);
                    setEditing(true);
                  }}
                >{t`Adjust detector`}</button>
                <button
                  type="button"
                  className={button}
                  data-controller-focus-id="beat-scan"
                  onClick={start}
                >{t`Scan again`}</button>
              </div>
            </>
          )}
          {enabled && (
            <button
              type="button"
              className={button + " w-full text-rose-200"}
              data-controller-focus-id="beat-stop"
              onClick={stop}
            >{t`Stop and undo live sync`}</button>
          )}
        </section>
      ) : null}
    </>
  );
}
