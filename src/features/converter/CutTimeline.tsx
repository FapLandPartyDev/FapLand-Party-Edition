import { reducedMotion, showEditCue, standardEasing } from "./cutMotion";
import { abbreviateNsfwText } from "../../utils/sfwText";
import {
  useCallback,
  useImperativeHandle,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Activity, LockKeyhole, Magnet, Minus, Plus, Scan } from "lucide-react";
import type { ConverterState } from "./useConverterState";
import {
  assignSegmentLanes,
  clamp,
  MAX_ZOOM_PX_PER_SEC,
  MIN_ZOOM_PX_PER_SEC,
  type SegmentDraft,
} from "./types";
import { getFunscriptPositionAtMs, type FunscriptAction } from "../../game/media/playback";

import {
  timecode,
  lowerBound,
  snapTime,
  draggedEdge,
  zoomCenter,
  rangeAt,
  markOffsets,
} from "./cutTiming";
import { FilmStrip } from "./FilmStrip";
const palette = ["#437ba1", "#4db9cf", "#48d3ab", "#e6ce61", "#ff9958", "#ff625d"];
function speed(a: FunscriptAction, b: FunscriptAction) {
  return Math.min(5, Math.floor((Math.abs(b.pos - a.pos) * 1000) / Math.max(1, b.at - a.at) / 48));
}
const Plot = memo(function Plot({
  actions,
  start,
  span,
  overview = false,
}: {
  actions: FunscriptAction[];
  start: number;
  span: number;
  overview?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        scale = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * scale)) canvas.width = w * scale;
      if (canvas.height !== Math.floor(h * scale)) canvas.height = h * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx || !w || !h) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const x = (t: number) => ((t - start) / span) * w;
      const y = (p: number) => h - 7 - ((h - 14) * p) / 100;
      if (overview) {
        const bins = new Uint8Array(w);
        for (let i = 1; i < actions.length; i++) {
          const a = actions[i - 1],
            b = actions[i],
            value = speed(a, b) + 1;
          for (
            let j = Math.max(0, Math.floor(x(a.at)));
            j <= Math.min(w - 1, Math.floor(x(b.at)));
            j++
          )
            bins[j] = Math.max(bins[j], value);
        }
        bins.forEach((v, i) => {
          ctx.fillStyle = palette[v - 1] ?? "#30353c";
          ctx.fillRect(i, 0, 1, h);
        });
        return;
      }
      ctx.fillStyle = "#30343b";
      for (let i = 0; i <= 4; i++) ctx.fillRect(0, y(i * 25), w, 1);
      const from = Math.max(0, lowerBound(actions, start) - 1),
        to = Math.min(actions.length, lowerBound(actions, start + span) + 1);
      const dots = to - from < w / 5;
      for (let i = from + 1; i < to; i++) {
        const a = actions[i - 1],
          b = actions[i];
        ctx.beginPath();
        ctx.moveTo(x(a.at), y(a.pos));
        ctx.lineTo(x(b.at), y(b.pos));
        ctx.lineWidth = dots ? 2 : 1;
        ctx.strokeStyle = palette[speed(a, b)];
        ctx.stroke();
      }
      if (dots)
        for (let i = from; i < to; i++) {
          const a = actions[i];
          ctx.beginPath();
          ctx.arc(x(a.at), y(a.pos), 3.3, 0, Math.PI * 2);
          ctx.fillStyle = "#eef5fb";
          ctx.strokeStyle = "#141619";
          ctx.lineWidth = 1.2;
          ctx.fill();
          ctx.stroke();
        }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [actions, start, span, overview]);
  return (
    <canvas
      aria-label={overview ? "Script speed heatmap" : "Read-only script position from 0 to 100"}
      ref={ref}
    />
  );
});
export type TimelineControls = {
  fit: () => void;
  reset: () => void;
  snap: () => void;
  zoom: (factor: number) => void;
};
export function CutTimeline({
  ref,
  s,
  focused,
  filmSrc,
  sfw,
  previewDetection,
  onRound,
  onToggleRound,
  onScrub,
  onRange,
}: {
  ref?: React.Ref<TimelineControls>;
  previewDetection: boolean;
  onToggleRound: (id: string) => void;
  onRound: (round: SegmentDraft, gap?: string) => void;
  onRange: () => void;
  onScrub: () => void;
  sfw: boolean;
  s: ConverterState;
  focused?: SegmentDraft | null;
  filmSrc?: string;
}) {
  const {
    durationMs,
    currentTimeMs: now,
    funscriptActions: actions,
    sortedSegments: segments,
    zoomPxPerSec: zoom,
  } = s;
  const duration = Math.max(durationMs, 1);
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [snap, setSnap] = useState(false);
  const [center, setCenter] = useState(now);
  const [pointerTime, setPointerTime] = useState<{
    clientX: number;
    clientY: number;
    gapId?: string;
    ratio: number;
    align: boolean;
    overview: boolean;
    id?: string;
    handle?: string;
    rule: boolean;
  } | null>(null);
  const [fit, setFit] = useState(false);
  const span = fit ? duration : Math.min(duration, (width * 1000) / zoom);
  const start = clamp(center - span / 2, 0, duration - span);
  const x = (t: number) => ((t - start) * 100) / span;
  const pos = (t: number) => ({ left: x(t) + "%" });
  const global = (t: number) => (100 * t) / duration + "%";
  const drag = useRef<{
    id?: string;
    edge?: "start" | "end";
    pointer: number;
    kind: "scrub" | "range" | "pan" | "handle" | "in" | "out";
    gap?: string;
    clientX: number;
    origin: number;
    start: number;
    span: number;
  } | null>(null);
  const [edge, setEdge] = useState<number | null>(null);
  const [preview, setPreview] = useState<readonly (number | null)[] | null>(null);
  const [menu, setMenu] = useState<{ left: number; top: number; time: number; id?: string } | null>(
    null
  );
  const popup = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = popup.current;
    if (!menu || !el) return;
    el.showModal();
    el.style.left = clamp(menu.left, 6, window.innerWidth - el.offsetWidth - 6) + "px";
    el.style.top = clamp(menu.top, 6, window.innerHeight - el.offsetHeight - 6) + "px";
  }, [menu]);
  const overview = pointerTime?.overview;
  const hover =
    edge ??
    (pointerTime
      ? overview
        ? Math.round(duration * pointerTime.ratio)
        : clamp(
            snapTime(
              actions,
              start + pointerTime.ratio * span,
              pointerTime.align && snap ? (span * 10) / width : 0
            ),
            0,
            duration
          )
      : null);
  const hoveredRound = pointerTime?.id
    ? segments.find((v) => v.id === pointerTime.id)
    : s.selectedSegment;
  const round =
    hover !== null &&
    hoveredRound &&
    (pointerTime?.id || (hoveredRound.startTimeMs <= hover && hover < hoveredRound.endTimeMs))
      ? hoveredRound
      : null;
  const gap = round?.cutRanges.find((c) =>
    pointerTime?.gapId
      ? c.id === pointerTime.gapId
      : hover !== null && hover >= c.startTimeMs && hover < c.endTimeMs
  );
  const position = hover === null ? null : getFunscriptPositionAtMs({ actions }, hover);
  const point = hover === null ? 0 : lowerBound(actions, hover);
  const onPoint = hover !== null && actions[point]?.at === hover;
  const before = actions[point - 1],
    after = actions[point];
  const speedPerSecond =
    before && after && after.at > before.at
      ? Math.round(((after.pos - before.pos) * 1000) / (after.at - before.at))
      : null;
  useLayoutEffect(() => {
    const el = area.current!;
    const resize = () => setWidth(el.clientWidth || 1000);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const revealFrame = useRef(0);
  const previousSelection = useRef(s.selectedSegmentId);
  useLayoutEffect(() => {
    const video = s.videoRef.current;
    const target = s.selectedSegment;
    if (previousSelection.current === s.selectedSegmentId) return;
    previousSelection.current = s.selectedSegmentId;
    cancelAnimationFrame(revealFrame.current);
    if (
      !target ||
      drag.current ||
      !video?.paused ||
      !durationMs ||
      (target.startTimeMs < start + span && target.endTimeMs > start)
    )
      return;

    const goal = clamp(target.startTimeMs + span * 0.2, span / 2, duration - span / 2);
    const origin = start + span / 2;
    const begin = performance.now();
    const instant = reducedMotion() || Math.abs(goal - origin) > span * 2;
    function pan(t: number) {
      const progress = instant || reducedMotion() ? 1 : clamp((t - begin) / 180, 0, 1);
      setCenter(origin + (goal - origin) * (1 - (1 - progress) ** 3));
      if (progress < 1) revealFrame.current = requestAnimationFrame(pan);
    }
    if (instant) pan(begin);
    else revealFrame.current = requestAnimationFrame(pan);
  }, [s.selectedSegmentId, s.selectedSegment, s.videoRef, durationMs, duration, start, span]);
  useLayoutEffect(() => {
    const cancel = () => cancelAnimationFrame(revealFrame.current);
    cancel();
    return cancel;
  }, [now, zoom, fit, width]);
  const lastTime = useRef(-1);
  useLayoutEffect(() => {
    if (lastTime.current === now) return;
    lastTime.current = now;
    if (
      !drag.current &&
      (now < start ||
        now > start + span ||
        (!s.videoRef.current?.paused && reducedMotion() && now > start + span * 0.85))
    )
      setCenter(now);
  }, [now, start, span, s.videoRef]);
  const adjust = (factor: number, ratio?: number) => {
    cancelAnimationFrame(revealFrame.current);
    const raw = ((width * 1000) / span) * factor;
    const next = clamp(
      factor > 1 ? Math.ceil(raw) : Math.floor(raw),
      MIN_ZOOM_PX_PER_SEC,
      MAX_ZOOM_PX_PER_SEC
    );
    if (factor < 1 && raw < MIN_ZOOM_PX_PER_SEC) {
      setFit(true);
      return;
    }
    const nextSpan = Math.min(duration, (width * 1000) / next);
    setCenter(ratio === undefined ? now : zoomCenter(start, span, nextSpan, ratio, duration));
    setFit(false);
    s.setTimelineZoom(next);
  };
  useImperativeHandle(ref, () => ({
    snap: () => setSnap((x) => !x),
    fit: () => setFit(true),
    reset: () => {
      setFit(false);
      setCenter(now);
    },
    zoom: adjust,
  }));
  type Pointer = React.PointerEvent<HTMLDivElement>;
  function pointerAt(e: React.MouseEvent<HTMLDivElement>, overview: boolean) {
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = clamp((e.clientX - box.left) / box.width, 0, 1);
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>("[data-round]")?.dataset.round;
    const time = overview
      ? Math.round(duration * ratio)
      : clamp(
          snapTime(actions, start + ratio * span, snap && !e.altKey ? (span * 10) / width : 0),
          0,
          duration
        );
    return {
      clientX: e.clientX,
      clientY: e.clientY,
      gapId: target.closest<HTMLElement>("[data-gap]")?.dataset.gap,
      ratio,
      id,
      time,
      rule: !!target.closest(".cut-rule"),
      handle: target.dataset.edge,
      overview,
      align: !e.altKey,
    };
  }
  function move(e: Pointer, overview: boolean, finish = false) {
    if (!durationMs) return;
    const d = drag.current;
    if (d && d.pointer !== e.pointerId) return;
    const p = pointerAt(e, overview);
    if (!d) {
      setPointerTime(p);
      return;
    }
    const delta = e.clientX - d.clientX;
    const w = e.currentTarget.getBoundingClientRect().width;
    if (d.kind === "pan") {
      setCenter(
        clamp(d.start + d.span / 2 - (delta * d.span) / w, d.span / 2, duration - d.span / 2)
      );
      setPointerTime(null);
      return;
    }
    setPointerTime({ ...p, id: d.id, handle: d.edge, rule: d.kind === "range" });
    if (d.edge || d.kind === "in" || d.kind === "out") {
      const raw = draggedEdge(d.origin, delta, d.span, w, actions, snap && !e.altKey);
      const next = raw === null ? null : clamp(raw, 0, duration);
      setEdge(next);
      if (next === null) {
        setPreview(null);
        return;
      }
      if (d.edge) {
        const seg = segments.find((v) => v.id === d.id);
        if (finish && seg)
          s.updateSegmentTiming(
            seg.id,
            d.edge === "start" ? next : seg.startTimeMs,
            d.edge === "end" ? next : seg.endTimeMs
          );
      } else {
        setPreview(d.kind === "in" ? [next, s.markOutMs] : [s.markInMs, next]);
        if (finish) (d.kind === "in" ? s.setMarkInMs : s.setMarkOutMs)(next);
      }
      return;
    }
    if (Math.abs(delta) >= 3 && !s.videoRef.current?.paused) s.videoRef.current?.pause();
    if (d.kind === "range") {
      if (Math.abs(delta) < 3) {
        setPreview(null);
        if (finish) s.seekToMs(d.origin);
        return;
      }
      const [a, b] = rangeAt(d.origin, p.time);
      setPreview([a, b]);
      if (finish && a !== b) {
        s.setMarkInMs(a);
        s.setMarkOutMs(b);
        onRange();
      }
      return;
    }
    if (finish && d.gap && Math.abs(delta) < 3) {
      const seg = segments.find((v) => v.id === d.id);
      if (seg) onRound(seg, d.gap);
      return;
    }
    s.seekToMs(p.time);
    if (overview) setCenter(p.time);
  }
  function onPointerDown(e: Pointer, overview: boolean) {
    if ((e.button !== 0 && (e.button !== 1 || overview)) || !durationMs || drag.current) return;
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    cancelAnimationFrame(revealFrame.current);
    setCenter(start + span / 2);
    const p = pointerAt(e, overview);
    if (p.id && e.button === 0 && (e.ctrlKey || e.metaKey)) {
      onToggleRound(p.id);
      return;
    }
    onScrub();
    const target = e.target as HTMLElement;
    const seg = segments.find((v) => v.id === p.id);
    const edge = target.dataset.edge as "start" | "end" | undefined;
    const mark = target.dataset.mark;
    const kind =
      e.button === 1
        ? "pan"
        : edge
          ? "handle"
          : mark === "in" || mark === "out"
            ? mark
            : p.rule
              ? "range"
              : "scrub";
    if (kind !== "scrub" && kind !== "range") s.videoRef.current?.pause();
    const origin =
      kind === "in"
        ? s.markInMs
        : kind === "out"
          ? s.markOutMs
          : edge === "start"
            ? seg?.startTimeMs
            : edge === "end"
              ? seg?.endTimeMs
              : p.time;
    const gap = target.closest<HTMLElement>("[data-gap]")?.dataset.gap;
    drag.current = {
      id: p.id,
      edge,
      kind,
      gap,
      pointer: e.pointerId,
      clientX: e.clientX,
      origin: origin ?? p.time,
      start,
      span,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (seg && kind !== "pan") onRound(seg);
    move(e, overview);
  }
  function cancel() {
    drag.current = null;
    setPreview(null);
    setEdge(null);
    setPointerTime(null);
  }
  const pointer = {
    onPointerLeave: () => {
      if (!drag.current) setPointerTime(null);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: () => {
      if (drag.current) cancel();
    },
    onPointerUp: (e: Pointer) => {
      if (drag.current?.pointer !== e.pointerId) return;
      move(e, e.currentTarget.classList.contains("cut-overview"), true);
      cancel();
    },
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (!durationMs || drag.current) return;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      const p = pointerAt(e, e.currentTarget.classList.contains("cut-overview"));
      s.videoRef.current?.pause();
      onScrub();
      setPointerTime(null);
      setMenu({ time: p.time, left: e.clientX, top: e.clientY, id: p.id });
    },
  };
  function markHere(side: "in" | "out") {
    if (!menu) return;
    const target = segments.find((v) => v.id === menu.id);
    if (target) onRound(target);
    (side === "in" ? s.setMarkInMs : s.setMarkOutMs)(menu.time);
    onRange();
    popup.current?.close();
  }
  const lanes = useMemo(() => assignSegmentLanes(segments), [segments]);
  const track = useRef<HTMLDivElement>(null);
  const hoverX = pointerTime?.clientX,
    hoverY = pointerTime?.clientY;
  const refreshLane = useCallback(() => {
    if (hoverX === undefined || hoverY === undefined || drag.current) return;
    const target = document.elementFromPoint?.(hoverX, hoverY) as HTMLElement | null;
    if (!target || !track.current?.contains(target)) return;
    const id = target.closest<HTMLElement>("[data-round]")?.dataset.round;
    const gapId = target.closest<HTMLElement>("[data-gap]")?.dataset.gap;
    const handle = target.dataset.edge;
    setPointerTime((p) =>
      !p ||
      p.clientX !== hoverX ||
      p.clientY !== hoverY ||
      (p.id === id && p.gapId === gapId && p.handle === handle)
        ? p
        : { ...p, id, gapId, handle }
    );
  }, [hoverX, hoverY]);
  useLayoutEffect(() => {
    if (hoverX === undefined || hoverY === undefined || drag.current) return;
    const frame = requestAnimationFrame(refreshLane);
    return () => cancelAnimationFrame(frame);
  }, [refreshLane, hoverX, hoverY, start, span, lanes]);

  const root = useRef<HTMLDivElement>(null);
  const lastEdit = useRef(s.editCue);
  useLayoutEffect(() => {
    if (lastEdit.current === s.editCue) return;
    lastEdit.current = s.editCue;
    if (s.editCue && root.current) return showEditCue(root.current, s.editCue, duration);
  }, [s.editCue, duration]);
  const activeGap = useRef<HTMLSpanElement>(null);
  const previousCut = useRef(s.selectedCutId);
  useLayoutEffect(() => {
    // A seek or zoom can remount a gap. Only signal a change of cut.
    if (previousCut.current === s.selectedCutId) return;
    previousCut.current = s.selectedCutId;
    if (reducedMotion()) return;
    const cue = activeGap.current?.animate?.(
      [{ boxShadow: "inset 0 0 0 2px #ffcf95" }, { boxShadow: "inset 0 0 0 2px transparent" }],
      { duration: 250, easing: standardEasing }
    );
    return () => cue?.cancel();
  }, [s.selectedCutId]);
  const selectedInView =
    !!s.selectedSegment &&
    s.selectedSegment.endTimeMs >= start &&
    s.selectedSegment.startTimeMs <= start + span;
  useLayoutEffect(() => {
    if (!selectedInView) return;
    const lane = track.current?.querySelector<HTMLElement>(".chosen");
    const el = track.current;
    if (!el || !lane) return;
    const reveal = () => {
      if (lane.offsetTop < el.scrollTop) el.scrollTop = lane.offsetTop;
      else if (lane.offsetTop + lane.offsetHeight > el.scrollTop + el.clientHeight)
        el.scrollTop = lane.offsetTop + lane.offsetHeight - el.clientHeight;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [s.selectedSegmentId, lanes, selectedInView]);
  const rows = lanes.reduce((n, v) => Math.max(n, v.lane + 1), 1);
  const step =
    [
      50, 100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000, 120000, 300000, 600000, 1800000,
      3600000,
    ].find((v) => (v * width) / span >= 92) ?? 3600000;
  const first = Math.ceil(start / step) * step;
  const marks = preview ?? [s.markInMs, s.markOutMs];
  const range = marks[0] != null && marks[1] != null ? rangeAt(marks[0], marks[1]) : null;
  const flagOffset = markOffsets(
    marks[0] === null ? null : (x(marks[0]) * width) / 100,
    marks[1] === null ? null : (x(marks[1]) * width) / 100,
    width
  );
  const marker = useRef<HTMLDivElement>(null);
  const overviewHead = useRef<HTMLDivElement>(null);
  const view = useRef({ start, span, duration });
  useLayoutEffect(() => {
    view.current = { start, span, duration };
    const video = s.videoRef.current;
    const time = video && !video.paused && !video.seeking ? video.currentTime * 1000 : now;
    if (marker.current) marker.current.style.left = x(time) + "%";
    if (overviewHead.current) overviewHead.current.style.left = global(time);
  });
  useEffect(() => {
    const video = s.videoRef.current;
    if (!video) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame = 0;
    function tick() {
      if (!video || video.paused) return;
      const time = video.currentTime * 1000;
      const { start, span, duration } = view.current;
      if (marker.current) marker.current.style.left = ((time - start) * 100) / span + "%";
      if (overviewHead.current) overviewHead.current.style.left = (time * 100) / duration + "%";
      // Keep the playhead in view without repeatedly jumping the ruler back to center.
      if (!drag.current && !video.seeking && span < duration) {
        if (time < start || time > start + span) setCenter(time);
        else if (!preference?.matches && time > start + span * 0.7 && start < duration - span)
          setCenter(Math.min(time - span * 0.2, duration - span / 2));
      }
      frame = requestAnimationFrame(tick);
    }
    const play = () => {
      cancelAnimationFrame(revealFrame.current);
      cancelAnimationFrame(frame);
      tick();
    };
    video.addEventListener("play", play);
    play();
    return () => {
      video.removeEventListener("play", play);
      cancelAnimationFrame(frame);
    };
  }, [s.videoRef]);
  return (
    <div ref={root} className="cut-timeline">
      <div
        className="cut-overview"
        {...pointer}
        onPointerDown={(e) => onPointerDown(e, true)}
        onPointerMove={(e) => move(e, true)}
      >
        <Plot actions={actions} start={0} span={duration} overview />
        {segments.map((v, i) => (
          <div
            key={v.id}
            data-round={v.id}
            className={"cut-mini " + (s.selectedIds.has(v.id) ? "chosen" : "")}
            style={{ left: global(v.startTimeMs), width: global(v.endTimeMs - v.startTimeMs) }}
          >
            {i + 1}
          </div>
        ))}
        {previewDetection && s.detectedSegments.length > 0 && (
          <div className="cut-proposal-track" key={s.detectedSegments[0].id} aria-hidden="true">
            {s.detectedSegments.map((r) => (
              <span
                key={r.id}
                style={{ left: global(r.startTimeMs), width: global(r.endTimeMs - r.startTimeMs) }}
              />
            ))}
          </div>
        )}
        {focused && (
          <div
            className="cut-focus-range"
            style={{
              left: global(focused.startTimeMs),
              width: global(focused.endTimeMs - focused.startTimeMs),
            }}
          />
        )}
        <div className="cut-window" style={{ left: global(start), width: global(span) }} />
        {overview && hover !== null && (
          <div className="cut-probe" style={{ left: global(hover) }} />
        )}
        <div ref={overviewHead} className="cut-head" />
      </div>
      <div className="cut-bar">
        {hover !== null ? (
          <div className="cut-readout">
            <code>{timecode(hover)}</code>
            {preview && range && (
              <code className="cut-duration">Range {timecode(range[1] - range[0])}</code>
            )}
            {round && <b>{abbreviateNsfwText(round.customName || round.type, sfw)}</b>}
            {pointerTime?.handle ? (
              <span>
                {pointerTime.handle === "start" ? "Start" : "End"}{" "}
                {edge !== null && round
                  ? timecode(
                      Math.abs(
                        edge -
                          (pointerTime.handle === "start" ? round.endTimeMs : round.startTimeMs)
                      )
                    ) + " long"
                  : "· Drag to trim"}
              </span>
            ) : gap ? (
              <span className="cut-gap-info">
                Excluded · {timecode(gap.endTimeMs - gap.startTimeMs)} · Click red gap to trim
              </span>
            ) : (
              round && (
                <span>
                  +{timecode(hover - round.startTimeMs)} /{" "}
                  {timecode(round.endTimeMs - round.startTimeMs)}
                </span>
              )
            )}
            {position !== null && (
              <span className="cut-motion-info">
                {onPoint
                  ? (snap && pointerTime?.align && !overview ? "Snapped · " : "") +
                    "Point " +
                    (point + 1) +
                    " · "
                  : ""}
                Pos {Math.round(position)}
                {speedPerSecond !== null &&
                  " · " + (speedPerSecond > 0 ? "+" : "") + speedPerSecond + "/s"}
              </span>
            )}
            <span className="cut-mouse-hint">
              {overview
                ? "Drag to navigate"
                : pointerTime?.rule
                  ? "Drag to mark range"
                  : "Right-click for actions"}
            </span>
          </div>
        ) : (
          <>
            <Activity />
            <b>Funscript</b>
            <LockKeyhole size={13} />
            <span className="cut-sub">{actions.length.toLocaleString()} points</span>
            <span className="cut-legend">
              Slow <i /> Fast
            </span>
            {!range && (
              <span className="cut-mouse-hint">Drag ruler to mark · Right-click for actions</span>
            )}
            {range && <code className="cut-duration">Range {timecode(range[1] - range[0])}</code>}
          </>
        )}
        <span className="cut-space" />
        <button
          title="Snap within 10 px · Alt to bypass"
          aria-pressed={snap}
          onClick={() => setSnap(!snap)}
        >
          <Magnet /> Snap
        </button>
        <button aria-label="Zoom out" onClick={() => adjust(1 / 1.5)}>
          <Minus />
        </button>
        <code>{(span / 1000).toFixed(1)}s</code>
        <button aria-label="Zoom in" onClick={() => adjust(1.5)}>
          <Plus />
        </button>
        <button title="Fit source" onClick={() => setFit(true)}>
          <Scan />
        </button>
      </div>
      <div
        ref={area}
        className="cut-detail"
        {...pointer}
        onPointerDown={(e) => onPointerDown(e, false)}
        onPointerMove={(e) => move(e, false)}
        onWheel={(e) => {
          if (drag.current) return;
          cancelAnimationFrame(revealFrame.current);
          if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
            setCenter(
              clamp(
                start + span / 2 + ((e.deltaX || e.deltaY) * span) / width,
                span / 2,
                duration - span / 2
              )
            );
          else if (e.deltaY) adjust(e.deltaY < 0 ? 1.2 : 1 / 1.2, pointerAt(e, false).ratio);
        }}
      >
        <div className="cut-rule">
          {Array.from(
            { length: Math.max(0, Math.floor((start + span - first) / step) + 1) },
            (_, i) => {
              const t = first + i * step;
              return (
                <span key={t} style={pos(t)}>
                  {timecode(t).slice(0, step < 1000 ? undefined : -4)}
                </span>
              );
            }
          )}
        </div>
        <div
          ref={track}
          onScroll={refreshLane}
          className="cut-lanes"
          style={{ height: rows * 26 }}
          onWheel={(e) => {
            if (!e.shiftKey && e.currentTarget.scrollHeight > e.currentTarget.clientHeight)
              e.stopPropagation();
          }}
        >
          {lanes.map(
            ({ segment: v, lane }, i) =>
              v.endTimeMs >= start &&
              v.startTimeMs <= start + span && (
                <div
                  className={
                    "cut-band " +
                    (v.type === "Interjection" ? "interjection " : "") +
                    (((v.endTimeMs - v.startTimeMs) * width) / span < 32 ? "compact " : "") +
                    (s.selectedIds.has(v.id) ? "chosen" : "")
                  }
                  key={v.id}
                  data-round={v.id}
                  style={{
                    ...pos(v.startTimeMs),
                    top: lane * 26,
                    width: (100 * (v.endTimeMs - v.startTimeMs)) / span + "%",
                  }}
                >
                  {v.cutRanges.map((c) => (
                    <span
                      className="cut-lane-gap"
                      data-gap={c.id}
                      ref={c.id === s.selectedCutId ? activeGap : null}
                      key={c.id}
                      style={{
                        left:
                          (100 * (c.startTimeMs - v.startTimeMs)) / (v.endTimeMs - v.startTimeMs) +
                          "%",
                        width:
                          (100 * (c.endTimeMs - c.startTimeMs)) / (v.endTimeMs - v.startTimeMs) +
                          "%",
                      }}
                    >
                      {((c.endTimeMs - c.startTimeMs) * width) / span > 60 &&
                        "−" + ((c.endTimeMs - c.startTimeMs) / 1000).toFixed(2) + "s"}
                    </span>
                  ))}
                  <i data-edge="start" />
                  <b style={{ marginLeft: (Math.max(0, -x(v.startTimeMs)) * width) / 100 }}>
                    {String(i + 1).padStart(2, "0")}
                    {"  "}
                    {abbreviateNsfwText(v.customName || v.type, sfw)}
                  </b>
                  <i data-edge="end" />
                </div>
              )
          )}
        </div>
        <div className="cut-media-tracks">
          {filmSrc && (
            <FilmStrip
              key={filmSrc}
              src={filmSrc}
              start={start}
              span={span}
              width={width}
              duration={duration}
            />
          )}
          <div className="cut-plot">
            {!overview && hover !== null && position !== null && (
              <i
                className="cut-probe-dot"
                style={{
                  ...pos(hover),
                  top: "calc(7px + (100% - 14px) * " + (1 - position / 100) + ")",
                }}
              />
            )}
            <Plot actions={actions} start={start} span={span} />
            {!actions.length && (
              <span>
                {s.funscriptUri
                  ? "No script points available"
                  : "Attach a funscript to see motion and intensity"}
              </span>
            )}
          </div>
          {s.selectedSegment?.cutRanges.map((c) => (
            <div
              key={c.id}
              className="cut-shade"
              style={{
                ...pos(c.startTimeMs),
                width: ((c.endTimeMs - c.startTimeMs) * 100) / span + "%",
              }}
            />
          ))}
        </div>
        {focused && (
          <div
            className="cut-focus-range"
            style={{
              ...pos(focused.startTimeMs),
              width: ((focused.endTimeMs - focused.startTimeMs) * 100) / span + "%",
            }}
          />
        )}
        {range && (
          <div
            className="cut-selection"
            style={{ ...pos(range[0]), width: (100 * (range[1] - range[0])) / span + "%" }}
          />
        )}
        {marks.map(
          (m, i) =>
            m !== null &&
            m >= start &&
            m <= start + span && (
              <div key={i} className="cut-mark" style={pos(m)}>
                <span style={{ left: flagOffset[i] - 2 }} data-mark={i ? "out" : "in"}>
                  {i ? "OUT" : "IN"}
                </span>
              </div>
            )
        )}
        {edge !== null && <div className="cut-mark" style={pos(edge)} />}
        <div ref={marker} className="cut-head" />
        {!overview && hover !== null && <div className="cut-probe" style={pos(hover)} />}
      </div>
      {menu && (
        <dialog
          className="cut-context"
          aria-label="Timeline actions"
          ref={popup}
          onClose={() => setMenu(null)}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) popup.current?.close();
          }}
        >
          <div>
            <code>{timecode(menu.time)}</code>
            <button
              onClick={() => {
                s.seekToMs(menu.time);
                popup.current?.close();
              }}
            >
              Seek here
            </button>
            <button onClick={() => markHere("in")}>Set In here</button>
            <button onClick={() => markHere("out")}>Set Out here</button>
            {actions.length > 0 && (
              <button
                onClick={() => {
                  s.seekToMs(snapTime(actions, menu.time, Infinity));
                  popup.current?.close();
                }}
              >
                Seek nearest script point
              </button>
            )}
            {segments
              .filter((v) => v.startTimeMs <= menu.time && menu.time < v.endTimeMs)
              .map((v) => {
                const gap = v.cutRanges.find(
                  (c) => c.startTimeMs <= menu.time && menu.time < c.endTimeMs
                );
                return (
                  <button
                    key={v.id}
                    aria-pressed={v.id === (menu.id ?? s.selectedSegmentId)}
                    onClick={() => {
                      onRound(v, gap?.id);
                      popup.current?.close();
                    }}
                  >
                    {gap ? "Trim cut" : "Select"} · {segments.indexOf(v) + 1}{" "}
                    {abbreviateNsfwText(v.customName || v.type, sfw)}
                  </button>
                );
              })}
          </div>
        </dialog>
      )}
    </div>
  );
}
