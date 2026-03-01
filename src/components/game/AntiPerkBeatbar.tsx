import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { FunscriptAction } from "../../game/media/playback";
import { getFunscriptPositionAtMs } from "../../game/media/playback";
import type { BeatbarBeat, BeatbarVisualStyle } from "./antiPerkSequences";

const ANTI_PERK_BEATBAR_LEAD_MS = 1_800;
const ANTI_PERK_BEATBAR_TRAIL_MS = 300;

// Glow radii. The glow used to be an animated `box-shadow` blur (repainted every frame);
// it is now two static shadow layers (min / max blur) whose opacities are cross-faded, so
// a frame only changes compositor properties (opacity / transform / translate).
const LINE_GLOW_MIN_PX = 24;
const LINE_GLOW_MAX_PX = 44;
const NOTE_GLOW_MIN_PX = 12;
const NOTE_GLOW_MAX_PX = 28;
const BALL_GLOW_MIN_PX = 14;
const BALL_GLOW_MAX_PX = 32;
const BALL_MAX_SCALE_BOOST = 0.24;
// The ball's glow layers scale with the ball, so the max layer is pre-divided by the scale
// it is shown at (hitPulse = 1) to keep the visible blur at BALL_GLOW_MAX_PX.
const BALL_GLOW_MAX_LAYER_PX = BALL_GLOW_MAX_PX / (1 + BALL_MAX_SCALE_BOOST);

const DEFAULT_CLASS_NAME =
  "pointer-events-none absolute inset-x-0 bottom-[12%] z-[62] mx-auto w-[min(92vw,960px)] px-4";

function lowerBoundBeatIndex(beats: BeatbarBeat[], at: number): number {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((beats[middle]?.at ?? Number.POSITIVE_INFINITY) < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

type BeatbarFrame = {
  hitPulse: number;
  currentPosition: number;
  visibleStart: number;
  visibleEnd: number;
};

function computeBeatbarFrame(
  actions: FunscriptAction[],
  beatbarBeats: BeatbarBeat[],
  elapsedMs: number
): BeatbarFrame {
  const activeIndex = lowerBoundBeatIndex(beatbarBeats, elapsedMs);
  const hitPulse =
    activeIndex >= 0 && activeIndex < beatbarBeats.length
      ? Math.max(0, 1 - Math.abs(beatbarBeats[activeIndex]!.at - elapsedMs) / 110)
      : 0;
  const currentPosition =
    actions.length > 0 ? (getFunscriptPositionAtMs({ actions }, elapsedMs) ?? 50) : 50;
  return {
    hitPulse,
    currentPosition,
    visibleStart: lowerBoundBeatIndex(beatbarBeats, elapsedMs - ANTI_PERK_BEATBAR_TRAIL_MS),
    visibleEnd: lowerBoundBeatIndex(beatbarBeats, elapsedMs + ANTI_PERK_BEATBAR_LEAD_MS + 1),
  };
}

function computeNoteVisual(beat: BeatbarBeat, elapsedMs: number) {
  const relativeMs = beat.at - elapsedMs;
  const horizontalPercent =
    relativeMs >= 0
      ? 50 + (relativeMs / ANTI_PERK_BEATBAR_LEAD_MS) * 50
      : 50 + (relativeMs / ANTI_PERK_BEATBAR_TRAIL_MS) * 50;
  const proximity =
    1 -
    Math.min(1, Math.abs(relativeMs) / (ANTI_PERK_BEATBAR_LEAD_MS + ANTI_PERK_BEATBAR_TRAIL_MS));
  return {
    translate: `calc(${horizontalPercent - 50}cqw - 50%) 0`,
    opacity: 0.4 + proximity * 0.52,
    glow: proximity,
  };
}

const positionToPercent = (pos: number) => 88 - pos * 0.76;

function lineOpacity(hitPulse: number) {
  return 0.88 + hitPulse * 0.12;
}

function ballTransform(position: number, hitPulse: number) {
  // Same placement as the old `top: <percent>` + translate(-50%, -50%), but as a transform
  // (the container is a size container, so 1cqh = 1% of its height). The ball keeps its
  // Tailwind translate classes, exactly as before.
  return `translate(-50%, calc(${positionToPercent(position)}cqh - 50%)) scale(${1 + hitPulse * BALL_MAX_SCALE_BOOST})`;
}

function getColors(style: BeatbarVisualStyle) {
  return {
    noteColor: style === "jackhammer" ? "rgba(251,113,133,0.98)" : "rgba(34,211,238,0.98)",
    glowColor: style === "jackhammer" ? "rgba(251,113,133,0.52)" : "rgba(34,211,238,0.46)",
  };
}

const glowLayerBaseStyle: CSSProperties = {
  position: "absolute",
  borderRadius: "inherit",
  pointerEvents: "none",
  willChange: "opacity",
};

/** Two static glow layers; the first child is the min-blur glow, the second the max-blur one. */
function GlowLayers({
  glowColor,
  minPx,
  maxPx,
  mix,
  inset = 0,
}: {
  glowColor: string;
  minPx: number;
  maxPx: number;
  mix: number;
  inset?: number;
}) {
  return (
    <>
      <div
        aria-hidden="true"
        style={{
          ...glowLayerBaseStyle,
          inset,
          boxShadow: `0 0 ${minPx}px ${glowColor}`,
          opacity: 1 - mix,
        }}
      />
      <div
        aria-hidden="true"
        style={{
          ...glowLayerBaseStyle,
          inset,
          boxShadow: `0 0 ${maxPx}px ${glowColor}`,
          opacity: mix,
        }}
      />
    </>
  );
}

function setGlowMix(element: HTMLElement | null, mix: number) {
  if (!element) return;
  const minLayer = element.children[0] as HTMLElement | undefined;
  const maxLayer = element.children[1] as HTMLElement | undefined;
  if (minLayer) minLayer.style.opacity = String(1 - mix);
  if (maxLayer) maxLayer.style.opacity = String(mix);
}

type BeatbarElements = {
  line: HTMLDivElement | null;
  ball: HTMLDivElement | null;
  notes: Map<number, HTMLDivElement>;
};

type AntiPerkBeatbarProps = {
  actions: FunscriptAction[];
  beatbarBeats: BeatbarBeat[];
  elapsedMs: number;
  showBeatbar: boolean;
  showBall: boolean;
  style: BeatbarVisualStyle;
  className?: string;
};

function BeatbarMarkup({
  actions,
  beatbarBeats,
  elapsedMs,
  showBeatbar,
  showBall,
  style,
  className = DEFAULT_CLASS_NAME,
  elementsRef,
}: AntiPerkBeatbarProps & { elementsRef?: RefObject<BeatbarElements> }) {
  const { noteColor, glowColor } = getColors(style);
  const { hitPulse, currentPosition, visibleStart, visibleEnd } = computeBeatbarFrame(
    actions,
    beatbarBeats,
    elapsedMs
  );

  return (
    <div aria-hidden="true" className={className} data-testid="anti-perk-beatbar">
      <div className="relative h-24 overflow-hidden [contain:layout_paint] [container-type:size]">
        <div
          ref={
            elementsRef
              ? (element) => {
                  elementsRef.current.line = element;
                }
              : undefined
          }
          className="absolute bottom-[12%] left-1/2 top-[12%] w-[4px] -translate-x-1/2 rounded-full"
          style={{
            background: noteColor,
            opacity: lineOpacity(hitPulse),
            willChange: "opacity",
          }}
        >
          <GlowLayers
            glowColor={glowColor}
            minPx={LINE_GLOW_MIN_PX}
            maxPx={LINE_GLOW_MAX_PX}
            mix={hitPulse}
          />
        </div>
        {showBeatbar &&
          beatbarBeats.slice(visibleStart, visibleEnd).map((beat, offset) => {
            const index = visibleStart + offset;
            const visual = computeNoteVisual(beat, elapsedMs);
            return (
              <div
                key={`${beat.at}-${beat.lowPos}-low-point`}
                ref={
                  elementsRef
                    ? (element) => {
                        const notes = elementsRef.current.notes;
                        if (element) notes.set(index, element);
                        return () => {
                          if (notes.get(index) === element) notes.delete(index);
                        };
                      }
                    : undefined
                }
                className="absolute -translate-x-1/2 rounded-full"
                data-testid="anti-perk-beat-note"
                style={{
                  left: "50%",
                  top: "12%",
                  bottom: "12%",
                  width: `${style === "jackhammer" ? 9 : 11 + beat.strength * 2}px`,
                  background: `linear-gradient(180deg, rgba(255,255,255,0.88), ${noteColor} 28%, rgba(255,255,255,0.28) 100%)`,
                  opacity: visual.opacity,
                  translate: visual.translate,
                  willChange: "translate, opacity",
                }}
              >
                <GlowLayers
                  glowColor={glowColor}
                  minPx={NOTE_GLOW_MIN_PX}
                  maxPx={NOTE_GLOW_MAX_PX}
                  mix={visual.glow}
                />
              </div>
            );
          })}
        {showBall && (
          <div
            ref={
              elementsRef
                ? (element) => {
                    elementsRef.current.ball = element;
                  }
                : undefined
            }
            className="absolute left-1/2 top-0 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/40"
            data-testid="anti-perk-position-ball"
            style={{
              background: noteColor,
              transform: ballTransform(currentPosition, hitPulse),
              willChange: "transform",
            }}
          >
            {/* inset -1px: the glow starts at the border edge, like the old box-shadow. */}
            <GlowLayers
              glowColor={glowColor}
              minPx={BALL_GLOW_MIN_PX}
              maxPx={BALL_GLOW_MAX_LAYER_PX}
              mix={hitPulse}
              inset={-1}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function applyBeatbarFrame(
  elements: BeatbarElements,
  beatbarBeats: BeatbarBeat[],
  frame: BeatbarFrame,
  elapsedMs: number
) {
  const { line, ball, notes } = elements;
  if (line) {
    line.style.opacity = String(lineOpacity(frame.hitPulse));
    setGlowMix(line, frame.hitPulse);
  }
  if (ball) {
    ball.style.transform = ballTransform(frame.currentPosition, frame.hitPulse);
    setGlowMix(ball, frame.hitPulse);
  }
  for (const [index, note] of notes) {
    const beat = beatbarBeats[index];
    if (!beat) continue;
    const visual = computeNoteVisual(beat, elapsedMs);
    note.style.translate = visual.translate;
    note.style.opacity = String(visual.opacity);
    setGlowMix(note, visual.glow);
  }
}

function clampElapsed(startedAtMs: number, durationMs: number) {
  return Math.max(0, Math.min(durationMs, performance.now() - startedAtMs));
}

/**
 * Animated beatbar. Per-frame values are written straight to the DOM (opacity, transform,
 * translate); React only re-renders when the set of visible notes changes.
 */
export function LiveAntiPerkBeatbar({
  actions,
  beatbarBeats,
  startedAtMs,
  durationMs,
  showBeatbar,
  showBall,
  style,
  className,
}: Omit<AntiPerkBeatbarProps, "elapsedMs"> & {
  startedAtMs: number;
  durationMs: number;
}) {
  // Elapsed time used for React renders; refreshed only when the visible note range changes.
  const [renderElapsedMs, setRenderElapsedMs] = useState(() =>
    clampElapsed(startedAtMs, durationMs)
  );
  const elementsRef = useRef<BeatbarElements>({ line: null, ball: null, notes: new Map() });
  const renderedRangeRef = useRef<string | null>(null);

  useEffect(() => {
    if (!showBeatbar && !showBall) return;
    let frameId: number | null = null;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const elapsed = clampElapsed(startedAtMs, durationMs);
      const frame = computeBeatbarFrame(actions, beatbarBeats, elapsed);
      const rangeKey = showBeatbar ? `${frame.visibleStart}:${frame.visibleEnd}` : "";
      if (rangeKey !== renderedRangeRef.current) {
        renderedRangeRef.current = rangeKey;
        setRenderElapsedMs(elapsed);
      }
      applyBeatbarFrame(elementsRef.current, beatbarBeats, frame, elapsed);
      if (elapsed < durationMs) frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      renderedRangeRef.current = null;
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [actions, beatbarBeats, durationMs, showBall, showBeatbar, startedAtMs]);

  return (
    <BeatbarMarkup
      actions={actions}
      beatbarBeats={beatbarBeats}
      elapsedMs={renderElapsedMs}
      showBeatbar={showBeatbar}
      showBall={showBall}
      style={style}
      className={className}
      elementsRef={elementsRef}
    />
  );
}

/** Static beatbar for a given elapsed time (settings preview, tests). */
export function AntiPerkBeatbar(props: AntiPerkBeatbarProps) {
  return <BeatbarMarkup {...props} />;
}
