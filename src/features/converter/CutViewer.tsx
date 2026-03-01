import { TimeField } from "./TimeField";
import { useImperativeHandle, useLayoutEffect, useEffect, useRef, useState } from "react";
import {
  StepBack,
  StepForward,
  Pause,
  Play,
  Repeat2,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Shuffle,
} from "lucide-react";
import { SfwGuard } from "../../components/SfwGuard";
import { useForegroundVideoRegistration } from "../../hooks/useForegroundVideoRegistration";

import { getFunscriptPositionAtMs } from "../../game/media/playback";
import { timecode, acceptsDuration } from "./cutTiming";
import type { ConverterState } from "./useConverterState";
import type { RoundCutRangeDraft, SegmentDraft } from "./types";

function Still({ src, ms, label }: { src?: string; ms: number; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v && v.readyState) v.currentTime = ms / 1000;
  }, [ms]);
  return (
    <div className="cut-still">
      <video
        ref={ref}
        muted
        preload="auto"
        src={src || undefined}
        onLoadedMetadata={(e) => (e.currentTarget.currentTime = ms / 1000)}
      />
      <code>
        {label}
        {"  "}
        {timecode(ms)}
      </code>
    </div>
  );
}

export type ViewerControls = {
  step: (dir: number) => void;
  speed: (dir: number) => void;
  mute: () => void;
  fullscreen: () => void;
  playPause: () => void;
  loop: () => void;
  compare: () => void;
  jump: () => void;
};
const rates = [0.25, 0.5, 1, 1.5, 2];
export function CutViewer({
  ref,
  expanded,
  setExpanded,
  focusRound,
  focused,
  setFocusRound,
  s,
  join,
  loop,
  setLoop,
  fps,
  setFps,
}: {
  ref?: React.Ref<ViewerControls>;
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  focusRound: boolean;
  focused: SegmentDraft | null;
  setFocusRound: (value: boolean) => void;
  s: ConverterState;
  join?: RoundCutRangeDraft;
  loop: boolean;
  setLoop: (x: boolean) => void;
  fps: number;
  setFps: (n: number) => void;
}) {
  const foreground = useForegroundVideoRegistration("cut-monitor");
  const [playing, setPlaying] = useState(false),
    [muted, setMuted] = useState(false);
  const [waiting, setWaiting] = useState(false),
    [failure, setFailure] = useState("");
  const src = s.getVideoSrc(s.videoUri);
  const frame = 1000 / fps;
  const viewer = useRef<HTMLDivElement>(null);
  const comparing = join && !playing && Math.abs(s.currentTimeMs - join.startTimeMs) <= 1;
  function compare() {
    s.videoRef.current?.pause();
    setLoop(false);
    if (join) s.seekToMs(join.startTimeMs);
  }
  const raf = useRef(0),
    orb = useRef<HTMLSpanElement>(null);
  const latest = useRef({ s, join, loop, focused });
  useLayoutEffect(() => {
    latest.current = { s, join, loop, focused };
  });
  const valid = useRef(false);
  const resume = useRef(0);
  const prev = useRef(0);
  const samples = useRef<number[]>([]);
  function playPause() {
    const video = s.videoRef.current;
    if (video?.paused && focused) {
      const t = s.readTime();
      if (t < focused.startTimeMs || t >= focused.endTimeMs) s.seekToMs(focused.startTimeMs);
    }
    void s.togglePlayback();
  }
  // Check both the animation clock and media events, including after a seek.
  // Leave paused seeks and frame steps free to inspect either side of the edit.
  function enforceRange(video: HTMLVideoElement) {
    const { s, focused } = latest.current;
    if (!focused || video.paused || video.seeking || !valid.current) return false;
    const t = Math.round(video.currentTime * 1000);
    if (t >= focused.endTimeMs) {
      video.pause();
      s.seekToMs(focused.endTimeMs);
      return true;
    }
    if (t < focused.startTimeMs) {
      s.seekToMs(focused.startTimeMs);
      return true;
    }
    return false;
  }
  function tick() {
    const { s, join, loop } = latest.current;
    const video = s.videoRef.current;
    if (!video || video.paused) return;
    const t = video.currentTime * 1000;
    if (valid.current && !video.seeking && !enforceRange(video)) {
      if (loop && join && t >= Math.min(s.durationMs - 20, join.endTimeMs + 1400))
        s.seekToMs(join.startTimeMs - 1400);
      else if (loop && join && t >= join.startTimeMs && t < join.endTimeMs)
        s.seekToMs(join.endTimeMs);
      else if (
        !loop &&
        s.previewSkipsCuts &&
        s.sortedSegments.some((v) => v.cutRanges.some((c) => t >= c.startTimeMs && t < c.endTimeMs))
      )
        s.syncPreviewTimeMs(Math.floor(t));
      const p = getFunscriptPositionAtMs({ actions: s.funscriptActions }, t);
      if (orb.current && p != null) orb.current.style.top = 100 - p + "%";
    }
    if (!video.paused) raf.current = requestAnimationFrame(tick);
  }
  function sample(_: number, m: VideoFrameCallbackMetadata) {
    const video = latest.current.s.videoRef.current;
    if (!video) return;
    const delta = m.mediaTime - prev.current;
    prev.current = m.mediaTime;
    if (delta > 0.008 && delta < 0.1) samples.current.push(delta);
    if (samples.current.length >= 8) {
      setFps(Math.round(1000 / samples.current.sort((a, b) => a - b)[4]) / 1000);
      return;
    }
    video.requestVideoFrameCallback(sample);
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const [rate, setRate] = useState(1);
  function changeRate(value: number) {
    setRate(value);
    if (s.videoRef.current) s.videoRef.current.playbackRate = value;
  }
  useEffect(() => {
    const sync = () => setExpanded(document.fullscreenElement === viewer.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [setExpanded]);
  function fullscreen() {
    const el = viewer.current;
    if (!el) return;
    if (expanded || document.fullscreenElement === el) {
      setExpanded(false);
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
      return;
    }
    // Keep a window-sized viewer when the host declines native fullscreen.
    setExpanded(true);
    if (!document.fullscreenElement && el.requestFullscreen)
      void el.requestFullscreen().catch(() => {});
  }
  function toggleLoop() {
    if (!join) return;
    setLoop(!loop);
    if (loop) {
      compare();
      return;
    }
    s.seekToMs(join.startTimeMs - 1400);
    if (s.videoRef.current?.paused) void s.togglePlayback();
  }
  useImperativeHandle(ref, () => ({
    step,
    speed: (dir) =>
      changeRate(rates[Math.max(0, Math.min(rates.length - 1, rates.indexOf(rate) + dir))]),
    mute: () => setMuted((x) => !x),
    fullscreen,
    playPause,
    loop: toggleLoop,
    compare: () => {
      if (join) compare();
    },
    jump: () => {
      s.videoRef.current?.pause();
      setLoop(false);
      const input = viewer.current?.querySelector<HTMLInputElement>(".cut-time");
      input?.focus();
      input?.select();
    },
  }));
  function step(dir: number) {
    s.videoRef.current?.pause();
    setLoop(false);
    s.seekToMs(Math.round(s.readTime() + frame * dir));
  }
  return (
    <div ref={viewer} className={"cut-viewer" + (expanded ? " cut-expanded" : "")}>
      <div className="cut-bar">
        {join && !comparing && !playing ? (
          <button title="Compare both sides of the cut" onClick={compare}>
            Compare
          </button>
        ) : (
          <b>{join ? "Join preview" : "Source"}</b>
        )}
        <span className="cut-space" />
        <code>
          <TimeField label="Go to time" value={s.currentTimeMs} change={s.seekToMs} />{" "}
          <span className="cut-sub">/ {timecode(s.durationMs)}</span>
        </code>
        <span className="cut-space" />
        <button
          title={expanded ? "Exit fullscreen" : "Fullscreen"}
          aria-keyshortcuts="F"
          onClick={fullscreen}
        >
          {expanded ? <Minimize /> : <Maximize />}
        </button>
      </div>
      <div className="cut-screen">
        <SfwGuard>
          {/* User-supplied media has no separate caption track. */}
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video
            ref={s.videoRef}
            src={src || undefined}
            preload="auto"
            playsInline
            muted={muted}
            style={{ display: comparing ? "none" : "block" }}
            onClick={playPause}
            onLoadStart={() => {
              valid.current = false;
              setWaiting(true);
            }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget,
                d = Math.round(v.duration * 1000);
              if (
                !acceptsDuration(
                  Math.max(
                    s.durationMs,
                    s.sortedSegments.reduce((max, v) => Math.max(max, v.endTimeMs), 0)
                  ),
                  d
                )
              ) {
                valid.current = false;
                v.pause();
                setFailure("Incomplete media · retry full source");
                setWaiting(false);
                return;
              }
              valid.current = true;
              setFailure("");
              s.setDurationMs(d);
              v.currentTime = Math.min(d, resume.current || s.currentTimeMs) / 1000;
              resume.current = 0;
              if (!v.videoWidth) void s.ensurePlayableVideo(s.videoUri, v);
              if (!samples.current.length) v.requestVideoFrameCallback?.(sample);
            }}
            onError={() => {
              valid.current = false;
              resume.current = s.currentTimeMs;
              setWaiting(false);
              setFailure("Media unavailable · retry");
              void s.handleVideoError(s.videoUri);
            }}
            onWaiting={() => setWaiting(true)}
            onCanPlay={() => setWaiting(false)}
            onPlay={() => {
              foreground.handlePlay();
              setPlaying(true);
              cancelAnimationFrame(raf.current);
              tick();
            }}
            onPlaying={() => setWaiting(false)}
            onPause={(e) => {
              foreground.handlePause();
              setPlaying(false);
              cancelAnimationFrame(raf.current);
              if (valid.current && !e.currentTarget.seeking)
                s.syncPreviewTimeMs(Math.round(e.currentTarget.currentTime * 1000));
            }}
            onEnded={() => {
              foreground.handleEnded();
              if (loop && join) {
                s.seekToMs(join.startTimeMs - 1400);
                void s.videoRef.current?.play();
              } else setLoop(false);
            }}
            onSeeked={(e) => enforceRange(e.currentTarget)}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (valid.current && v.readyState >= 2 && !v.seeking && !enforceRange(v))
                (loop ? s.setCurrentTimeMs : s.syncPreviewTimeMs)(Math.round(v.currentTime * 1000));
            }}
          />
          {join && comparing && (
            <>
              <Still src={src} ms={Math.max(0, join.startTimeMs - frame)} label="Last kept" />
              <Still src={src} ms={join.endTimeMs} label="First kept" />
            </>
          )}
          {s.funscriptActions.length > 0 && (
            <div className="cut-orb">
              <span
                ref={orb}
                style={{
                  top:
                    100 -
                    (getFunscriptPositionAtMs({ actions: s.funscriptActions }, s.currentTimeMs) ??
                      0) +
                    "%",
                }}
              />
            </div>
          )}
          {waiting && !failure && <small>Buffering…</small>}
          {failure && (
            <button
              className="cut-retry"
              onClick={() => {
                resume.current = s.currentTimeMs;
                s.videoRef.current?.load();
              }}
            >
              {failure}
            </button>
          )}
        </SfwGuard>
      </div>
      <div className="cut-transport">
        {join ? (
          <button aria-pressed={loop} onClick={toggleLoop}>
            <Repeat2 /> Loop join
          </button>
        ) : (
          <div className="cut-preview-options">
            <button
              aria-pressed={s.previewSkipsCuts}
              onClick={() => s.setPreviewSkipsCuts(!s.previewSkipsCuts)}
            >
              Skip cuts
            </button>
            <button
              aria-pressed={focusRound}
              disabled={!focusRound && s.selectedIds.size !== 1}
              title={
                s.selectedIds.size === 1
                  ? "Focus on this round · Stop playback at its end"
                  : "Select one round to focus playback"
              }
              onClick={() => {
                if (!focusRound && s.selectedSegment) {
                  const t = s.readTime();
                  if (t < s.selectedSegment.startTimeMs || t >= s.selectedSegment.endTimeMs)
                    s.seekToMs(s.selectedSegment.startTimeMs);
                }
                setFocusRound(!focusRound);
              }}
            >
              Pause at end
            </button>
          </div>
        )}
        <span className="cut-space" />
        <button title="Random jump · R" onClick={s.jumpToRandomPoint}>
          <Shuffle />
        </button>
        <button title="Previous frame" onClick={() => step(-1)}>
          <StepBack />
        </button>
        <button title="Play / pause · Space" onClick={playPause}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button title="Next frame" onClick={() => step(1)}>
          <StepForward />
        </button>
        <button title={muted ? "Unmute" : "Mute"} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
        <span className="cut-space" />
        <select
          aria-label="Playback speed"
          value={rate}
          onChange={(e) => changeRate(Number(e.target.value))}
        >
          {rates.map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
