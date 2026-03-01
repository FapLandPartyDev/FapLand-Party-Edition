import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { loadFunscriptTimeline } from "@/game/media/playback";
import { trpc } from "@/services/trpc";
import {
  chooseSync,
  retime,
  type Anchor,
  type BeatTarget,
  type BeatWindow,
  type Detector,
} from "@/utils/beatSync";
import { Modal } from "../ui/Modal";

const center = { x: 0.5, y: 0.5, size: 0.05 };
const button =
  "rounded-lg border border-violet-300/30 bg-violet-400/10 px-3 py-2 text-sm text-violet-100 hover:bg-violet-400/25 disabled:opacity-50";
const signed = (n: number) => `${n > 0 ? "+" : ""}${n} ms`;
type Result = NonNullable<ReturnType<typeof chooseSync>> & {
  variable: boolean;
  total: number;
  windows: BeatWindow[];
};

export function BeatSyncDialog({
  videoUri,
  uri,
  inverted,
  offset,
  onClose,
  onApply,
  onOffset,
}: {
  videoUri: string;
  uri: string;
  inverted: boolean;
  offset: string;
  onClose: () => void;
  onOffset?: (offset: number) => void;
  onApply?: (anchors: Anchor[], clearOffset: boolean) => void;
}) {
  const { t } = useLingui();
  const video = useRef<HTMLVideoElement>(null);
  const scanId = useRef("");
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      if (scanId.current) void trpc.db.cancelBeatScan.mutate(scanId.current);
    },
    []
  );
  const [box, setBox] = useState<Detector>(center);
  const [target, setTarget] = useState<BeatTarget>("auto");
  const [aspect, setAspect] = useState(0);
  const [progress, setProgress] = useState("");

  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const previewEnd = useRef(0);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result || error) feedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [result, error]);
  const aligned = result && !result.drift && Math.abs(result.shift) < 10;
  function seek(seconds: number) {
    previewEnd.current = 0;
    video.current!.currentTime = seconds;
  }
  function preview(start: number, end: number) {
    const v = video.current!;
    seek(start / 1000);
    previewEnd.current = end / 1000;
    v.scrollIntoView?.({ block: "center" });
    void v.play().catch(() => setError(t`Could not play the preview. Try pressing Play.`));
  }
  const [clearOffset, setClearOffset] = useState(false);
  const busy = !!progress;
  function reset() {
    previewEnd.current = 0;
    setError("");
    setResult(null);
  }
  function move(x: number, y: number, size = box.size) {
    reset();
    const dx = (size / 2) * Math.min(1, 1 / aspect),
      dy = (size / 2) * Math.min(1, aspect);
    setBox({ x: Math.min(1 - dx, Math.max(dx, x)), y: Math.min(1 - dy, Math.max(dy, y)), size });
  }
  async function scan() {
    const id = ++generation.current;
    scanId.current = crypto.randomUUID();
    reset();
    video.current?.pause();
    setProgress(t`Reading script…`);
    try {
      const timeline = await loadFunscriptTimeline(uri);
      if (id !== generation.current) return;
      if (!timeline?.actions.length) {
        setError(t`Could not read the script. Check the attachment and try again.`);
        return;
      }
      const actions = timeline.actions;
      const start = Math.max(0, actions[0].at - 500);
      const span =
        Math.min(Math.floor(video.current!.duration * 1000), actions.at(-1)!.at + 500) - start;
      if (span < 4000) {
        setError(t`Too little overlapping video and script to measure timing.`);
        return;
      }
      const total = Math.min(9, Math.ceil(span / 12000));
      const duration = Math.min(12000, Math.floor(span / total));
      const windows: BeatWindow[] = [];
      let variable = false;
      for (let i = 0; i < total; i++) {
        setProgress(t`Checking section ${i + 1} of ${total}…`);
        const sample = await trpc.db.scanBeatWindow.query({
          scanId: scanId.current,
          videoUri,
          box,
          start: Math.round(start + (i * (span - duration)) / Math.max(1, total - 1)),
          duration,
        });
        if (id !== generation.current) return;
        windows.push(sample);
        variable ||= sample.variable;
      }
      const estimate = chooseSync(windows, actions, target, inverted);
      if (!estimate) {
        setError(
          t`No reliable match. Tighten the box around the hit point or switch the script beat. A static marker alone won’t work.`
        );
        return;
      }
      setResult({ ...estimate, variable, total, windows });
    } catch {
      if (id === generation.current)
        setError(
          t`Video analysis failed. Check that FFmpeg is available and the local video plays.`
        );
    } finally {
      if (id === generation.current) {
        scanId.current = "";
        setProgress("");
      }
    }
  }
  return (
    <Modal
      title={t`Sync to beat indicator`}
      size="lg"
      onClose={onClose}
      onSubmit={
        result && onOffset
          ? result.drift
            ? undefined
            : () => onOffset(-result.shift)
          : result && !aligned && onApply
            ? () =>
                onApply(
                  result.drift ? result.anchors : [{ at: 0, shift: result.shift }],
                  clearOffset
                )
            : undefined
      }
      submitLabel={
        onOffset && result ? `Use offset ${signed(-result.shift)}` : t`Use correction in draft`
      }
    >
      <div className="space-y-3 text-sm text-zinc-300">
        <p>
          {onOffset
            ? "Place the box where the beat indicator flashes. Analyze timing to replace the source offset."
            : t`Scrub to a beat. Click or drag the box to where dots hit or the indicator flashes. Use arrows to fine-tune or Shift + arrows for larger steps. Nothing changes until Save Round.`}
        </p>
        <div
          className="mx-auto overflow-hidden rounded-xl bg-black"
          style={{ width: aspect ? `min(100%, ${aspect * (aspect < 1 ? 58 : 38)}vh)` : "100%" }}
        >
          <div className="relative">
            <video
              ref={video}
              className="block w-full"
              src={videoUri}
              muted
              playsInline
              preload="auto"
              onTimeUpdate={(e) => {
                if (previewEnd.current && e.currentTarget.currentTime >= previewEnd.current) {
                  previewEnd.current = 0;
                  e.currentTarget.pause();
                }
              }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                setAspect(v.videoWidth / v.videoHeight);
              }}
              onError={() => {
                setAspect(0);
                setError(t`Cannot preview this video. Check the local file.`);
              }}
            />
            {result && <BeatFlash video={video} result={result} />}
            {!!aspect && (
              <button
                type="button"
                aria-label={result ? t`Play or pause preview` : t`Beat detector position`}
                onClick={() => {
                  if (!result) return;
                  const v = video.current!;
                  if (v.paused)
                    void v
                      .play()
                      .catch(() => setError(t`Could not play the preview. Try pressing Play.`));
                  else v.pause();
                }}
                disabled={busy}
                style={{ cursor: result ? "pointer" : "crosshair" }}
                className="absolute inset-0 w-full touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-300"
                onPointerDown={(e) => {
                  if (result) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const r = e.currentTarget.getBoundingClientRect();
                  move((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
                }}
                onPointerMove={(e) => {
                  if (result || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  move((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
                }}
                onKeyDown={(e) => {
                  if (result || !e.key.startsWith("Arrow")) return;
                  e.preventDefault();
                  const step = e.shiftKey ? 0.02 : 0.002;
                  move(
                    box.x + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0),
                    box.y + (e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0)
                  );
                }}
              >
                <span
                  className="absolute aspect-square -translate-x-1/2 -translate-y-1/2 border-2 border-emerald-300 shadow-[0_0_0_1px_black,0_0_0_9999px_#0003]"
                  style={{
                    left: box.x * 100 + "%",
                    top: box.y * 100 + "%",
                    width: box.size * Math.min(1, 1 / aspect) * 100 + "%",
                  }}
                />
              </button>
            )}
          </div>
        </div>
        <Detail video={video} box={box} aspect={aspect} />
        <Transport seek={seek} video={video} disabled={!aspect || busy} />
        <fieldset
          disabled={busy || !aspect || !!result}
          className="flex flex-wrap items-center gap-3"
        >
          <label className="flex flex-1 items-center gap-2 whitespace-nowrap">
            {t`Box size`}
            <input
              className="w-full min-w-20 accent-violet-400"
              type="range"
              min="1"
              max="20"
              value={Math.round(box.size * 100)}
              onChange={(e) => move(box.x, box.y, +e.target.value / 100)}
            />
            {Math.round(box.size * 100)}%
          </label>
          <button
            type="button"
            className={button}
            onClick={() => {
              reset();
              setBox(center);
            }}
          >{t`Recenter`}</button>
          <label>
            {t`Script beat`}{" "}
            <select
              className="rounded-lg bg-zinc-800 p-2"
              value={target}
              onChange={(e) => {
                reset();
                setTarget(e.target.value as BeatTarget);
              }}
            >
              <option value="auto">{t`Auto · best match`}</option>
              <option value="all">{t`Every action`}</option>
              <option value="low">{t`Low point`}</option>
              <option value="high">{t`High point`}</option>
            </select>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-3">
          {progress ? (
            <button
              type="button"
              className={button}
              onClick={() => {
                generation.current++;
                void trpc.db.cancelBeatScan.mutate(scanId.current);
                scanId.current = "";
                setProgress("");
              }}
            >{t`Stop scan`}</button>
          ) : (
            <button type="button" disabled={!aspect} className={button} onClick={() => void scan()}>
              {result ? t`Scan again` : t`Analyze timing`}
            </button>
          )}
          {result && (
            <button
              type="button"
              className={button}
              onClick={() => {
                video.current?.pause();
                reset();
              }}
            >{t`Adjust detector`}</button>
          )}
          <span role="status">{progress || t`Checks up to ±200 ms across the video.`}</span>
        </div>
        <div ref={feedback}>
          {error && (
            <p role="alert" className="text-amber-200">
              {error}
            </p>
          )}
          {result && (
            <div
              role="status"
              className="space-y-1 rounded-xl border border-emerald-300/25 bg-emerald-400/10 p-3"
            >
              <strong className="text-emerald-200">
                {result.drift
                  ? t`Timing drift detected`
                  : aligned
                    ? t`Already aligned · within 10 ms`
                    : result.shift > 0
                      ? t`Move script ${result.shift} ms later`
                      : t`Move script ${-result.shift} ms earlier`}
              </strong>
              <p>
                {result.quality >= 0.75 ? t`High confidence` : t`Moderate confidence`} ·{" "}
                {result.target === "low"
                  ? t`Low points`
                  : result.target === "high"
                    ? t`High points`
                    : t`Every action`}{" "}
                ·{" "}
                {t`${result.count} beats matched in ${result.anchors.length} of ${result.total} sections.`}{" "}
                {result.variable && t`Variable frame timing detected.`}
              </p>
              {result.drift && (
                <p>{t`Script shifts by section: ${result.anchors.map((a) => signed(a.shift)).join(" → ")}`}</p>
              )}
              {result.quality < 0.75 && (
                <p>{t`Use Play section to check the flashes. Tighten the detector if they miss the hit point.`}</p>
              )}
              <p>
                {t`Preview shows script timing before latency compensation.`}{" "}
                {offset.trim()
                  ? t`Funscript Offset: ${offset} ms.`
                  : t`Playback uses your global offset.`}
              </p>
              {!onOffset && !aligned && !!Number(offset) && (
                <label className="flex items-center gap-2 rounded-lg bg-amber-400/10 p-2 text-amber-100">
                  <input
                    type="checkbox"
                    checked={clearOffset}
                    onChange={(e) => setClearOffset(e.target.checked)}
                  />
                  {t`Reset Funscript Offset to 0 ms if it already compensates for this mismatch. Keep it for device latency.`}
                </label>
              )}
              <Comparison result={result} preview={preview} />
              {onOffset && result.drift && (
                <p>Timing varies across the video. A single offset cannot correct it.</p>
              )}
              {!onOffset && !aligned && (
                <p>{t`Save Round to attach a new copy. Earlier files are kept.`}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Transport({
  seek,
  video,
  disabled,
}: {
  video: React.RefObject<HTMLVideoElement | null>;
  disabled: boolean;
  seek: (seconds: number) => void;
}) {
  const { t } = useLingui();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const v = video.current!;
    const update = () => {
      setTime(v.currentTime);
      setPlaying(!v.paused);
    };
    const events = ["play", "pause", "timeupdate", "seeked"];
    events.forEach((e) => v.addEventListener(e, update));
    return () => events.forEach((e) => v.removeEventListener(e, update));
  }, [video]);
  const length = video.current?.duration || 0;
  const stamp = (s: number) =>
    Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  return (
    <fieldset disabled={disabled} className="flex items-center gap-3">
      <button
        className={button}
        type="button"
        onClick={() => {
          const v = video.current!;
          if (v.paused) void v.play();
          else v.pause();
        }}
      >
        {playing ? t`Pause` : t`Play`}
      </button>
      <input
        aria-label={t`Preview position`}
        className="min-w-0 flex-1 accent-violet-400"
        type="range"
        min={0}
        max={length}
        step={0.02}
        value={time}
        onChange={(e) => {
          seek(+e.target.value);
          setTime(+e.target.value);
        }}
      />
      <span className="font-mono text-xs">
        {stamp(time)} / {stamp(length)}
      </span>
    </fieldset>
  );
}

function Comparison({
  result,
  preview,
}: {
  result: Result;
  preview: (start: number, end: number) => void;
}) {
  const { t } = useLingui();
  const [index, setIndex] = useState(0);
  const sections = result.windows.filter((w) =>
    result.anchors.some((a) => a.at >= w.start && a.at < w.end)
  );
  const section = sections[index];
  const start = Math.max(section.start, (section.hits[0] ?? section.start) - 250);
  const span = Math.min(4000, section.end - start);
  const rows = [
    { label: t`Video hits`, times: section.hits, color: "bg-white" },
    { label: t`Original`, times: result.beats, color: "bg-amber-300" },
    {
      label: t`Corrected`,
      times: result.beats.map((at) =>
        result.drift ? retime(at, result.anchors) : at + result.shift
      ),
      color: "bg-emerald-300",
    },
  ];
  return (
    <div className="my-2 rounded-lg bg-black/40 p-2 text-xs">
      <div className="mb-2 flex items-center justify-between">
        <span>{t`Compare beat timing`}</span>
        <select
          aria-label={t`Compare section`}
          className="rounded bg-zinc-800 p-1"
          value={index}
          onChange={(e) => setIndex(+e.target.value)}
        >
          {sections.map((w, i) => (
            <option key={w.start} value={i}>
              {Math.floor(w.start / 60000)}:
              {String(Math.floor(w.start / 1000) % 60).padStart(2, "0")}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className={button}
        onClick={() => preview(start, start + span)}
      >{t`Play section with corrected beats`}</button>
      <p className="my-1">{t`Check that the green pulse matches the indicator in the video.`}</p>
      {rows.map((row) => (
        <div key={row.label} className="flex items-center gap-2">
          <span className="w-24">{row.label}</span>
          <div className="relative h-4 flex-1 border-b border-white/10">
            {row.times
              .filter((at) => at >= start && at < start + span)
              .map((at, i) => (
                <span
                  key={i}
                  style={{ left: ((at - start) * 100) / span + "%" }}
                  className={`absolute inset-y-px w-[3px] ${row.color}`}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Detail({
  video,
  box,
  aspect,
}: {
  video: React.RefObject<HTMLVideoElement | null>;
  box: Detector;
  aspect: number;
}) {
  const { t } = useLingui();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!aspect) return;
    const v = video.current!,
      ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const draw = () => {
      if (v.readyState < 2) return;
      const side = Math.min(v.videoWidth, v.videoHeight) * box.size * 3;
      ctx.clearRect(0, 0, 90, 90);
      ctx.drawImage(
        v,
        v.videoWidth * box.x - side / 2,
        v.videoHeight * box.y - side / 2,
        side,
        side,
        0,
        0,
        90,
        90
      );
    };
    draw();
    const timer = window.setInterval(() => {
      if (!v.paused) draw();
    }, 50);
    v.addEventListener("seeked", draw);
    v.addEventListener("loadeddata", draw);
    return () => {
      clearInterval(timer);
      v.removeEventListener("seeked", draw);
      v.removeEventListener("loadeddata", draw);
    };
  }, [video, box, aspect]);
  if (!aspect) return null;
  return (
    <div className="flex items-center gap-3 text-xs">
      <div className="relative shrink-0 overflow-hidden rounded-lg bg-black">
        <canvas className="block" width="90" height="90" ref={canvas} />
        <span className="absolute inset-[30px] border border-emerald-300" />
      </div>
      <div>
        <strong>{t`Detector detail`}</strong>
        <p>{t`Keep the hit point inside the green square. Exclude nearby movement.`}</p>
        <p aria-live="polite">
          X {Math.round(box.x * 1000) / 10}% · Y {Math.round(box.y * 1000) / 10}%
        </p>
      </div>
    </div>
  );
}

function BeatFlash({
  video,
  result,
}: {
  video: React.RefObject<HTMLVideoElement | null>;
  result: Result;
}) {
  const { t } = useLingui();
  const pulse = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = video.current!;
    if (!v.requestVideoFrameCallback) return;
    const times = result.beats.map((at) =>
      result.drift ? retime(at, result.anchors) : at + result.shift
    );
    let frame: number;
    const update: VideoFrameRequestCallback = (_now, { mediaTime }) => {
      const ms = mediaTime * 1000;
      let lo = 0,
        hi = times.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (times[mid] <= ms) lo = mid + 1;
        else hi = mid;
      }
      if (pulse.current) pulse.current.hidden = lo === 0 || ms - times[lo - 1] > 90;
      frame = v.requestVideoFrameCallback(update);
    };
    frame = v.requestVideoFrameCallback(update);
    return () => v.cancelVideoFrameCallback(frame);
  }, [video, result]);
  return (
    <div
      hidden
      ref={pulse}
      className="pointer-events-none absolute inset-0 z-10 border-4 border-emerald-300"
    >
      <span className="absolute left-2 top-2 rounded bg-emerald-300 px-2 py-1 text-xs font-bold text-black">{t`Corrected beat`}</span>
    </div>
  );
}
