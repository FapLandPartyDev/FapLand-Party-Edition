import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePlayableVideoFallback } from "../hooks/usePlayableVideoFallback";
import { useSfwMode } from "../hooks/useSfwMode";
import { trpc } from "../services/trpc";
import {
  BACKGROUND_VIDEO_ENABLED_EVENT,
  BACKGROUND_VIDEO_ENABLED_KEY,
  DEFAULT_BACKGROUND_VIDEO_ENABLED,
} from "../constants/backgroundSettings";

function convertFileSrc(filePath: string): string {
  if (window.electronAPI?.file?.convertFileSrc) {
    return window.electronAPI.file.convertFileSrc(filePath);
  }
  return filePath;
}

interface Particle {
  id: number;
  x: number;
  size: number;
  duration: number;
  delay: number;
  tx: number;
  color: string;
}

const PARTICLE_COLORS = [
  "var(--main-menu-particle-1, rgba(139,92,246,0.7))",
  "var(--main-menu-particle-2, rgba(99,102,241,0.6))",
  "var(--main-menu-particle-3, rgba(167,139,250,0.5))",
  "var(--main-menu-particle-4, rgba(236,72,153,0.4))",
  "var(--main-menu-particle-5, rgba(255,255,255,0.3))",
];

const LIGHT_BACKGROUND_VIDEO_LIMIT = 6;
const LIGHT_PARTICLE_COUNT = 6;
const FULL_PARTICLE_COUNT = 18;
const MINIMAL_PARTICLE_COUNT = 0;

function generateParticles(count: number): Particle[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    x: Math.random() * 100,
    size: 2 + Math.random() * 4,
    duration: 8 + Math.random() * 14,
    delay: Math.random() * 12,
    tx: (Math.random() - 0.5) * 120,
    color: PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)],
  }));
}

/**
 * Blur used for "full" quality orbs. Their old `pulse-glow` animation swept the blur between
 * 40px and 60px every 4s, which made the compositor re-blur a viewport-sized layer each frame;
 * the pulse is now opacity-only (`orb-pulse`) around the midpoint blur.
 */
const FULL_PULSE_BLUR_PX = 50;

/**
 * The background video used to carry `filter: saturate() brightness()`, which forces an extra
 * full-screen render pass for every video frame. Brightness is a plain multiply, so over the
 * near-black menu background it is folded into the opacity instead (difference < 1/255); the
 * mild saturation boost is dropped because at this opacity it is not visible.
 */
const LIGHT_VIDEO_OPACITY = 0.18 * 0.82;
const MINIMAL_VIDEO_OPACITY = 0.1 * 0.82;
const FULL_VIDEO_OPACITY = 0.22 * 0.85;

interface BackgroundOrbProps {
  position: Pick<React.CSSProperties, "top" | "left" | "right" | "bottom">;
  size: string;
  background: string;
  blurPx: number;
  animation?: string;
  animationDelay?: string;
  className?: string;
}

/**
 * Animated wrapper (transform/opacity keyframes only) around a static, blurred disc. The inner
 * blur has no compositing reason, so Chromium paints it into the wrapper's layer once; the
 * animation then only transforms/fades the cached texture.
 */
function BackgroundOrb({
  position,
  size,
  background,
  blurPx,
  animation,
  animationDelay,
  className,
}: BackgroundOrbProps) {
  return (
    <div
      className={className ? `absolute ${className}` : "absolute"}
      data-testid="animated-background-orb"
      style={{ ...position, width: size, height: size, animation, animationDelay }}
    >
      <div
        className="absolute inset-0"
        style={{ borderRadius: "50%", background, filter: `blur(${blurPx}px)` }}
      />
    </div>
  );
}

interface AnimatedBackgroundProps {
  videoUris?: string[];
  quality?: "light" | "full" | "minimal";
}

function getRandomVideoIndex(videoCount: number): number {
  if (videoCount <= 1) return 0;
  return Math.floor(Math.random() * videoCount);
}

function toOriginalVideoSrc(uri: string): string {
  if (
    uri.startsWith("http://") ||
    uri.startsWith("https://") ||
    uri.startsWith("app://") ||
    uri.startsWith("file://")
  ) {
    return uri;
  }
  return convertFileSrc(uri);
}

export const AnimatedBackground: React.FC<AnimatedBackgroundProps> = React.memo(
  ({ videoUris = [], quality = "light" }) => {
    const effectiveVideoUris = useMemo(
      () =>
        quality === "minimal"
          ? []
          : quality === "light"
            ? videoUris.slice(0, LIGHT_BACKGROUND_VIDEO_LIMIT)
            : videoUris,
      [quality, videoUris]
    );
    const [currentVideoIndex, setCurrentVideoIndex] = useState(() =>
      getRandomVideoIndex(effectiveVideoUris.length)
    );
    const [nextVideoIndex, setNextVideoIndex] = useState<number | null>(null);
    const [backgroundVideoEnabled, setBackgroundVideoEnabled] = useState(
      DEFAULT_BACKGROUND_VIDEO_ENABLED
    );
    const particleCount =
      quality === "minimal"
        ? MINIMAL_PARTICLE_COUNT
        : quality === "light"
          ? LIGHT_PARTICLE_COUNT
          : FULL_PARTICLE_COUNT;
    const particles = useMemo(() => generateParticles(particleCount), [particleCount]);
    const sfwMode = useSfwMode();
    const { getVideoSrc, ensurePlayableVideo, handleVideoError } = usePlayableVideoFallback();
    const rootRef = useRef<HTMLDivElement | null>(null);

    // Stop decoding the background video while the window is hidden/minimised; resume (the
    // elements are autoplay + loop) as soon as it is visible again.
    useEffect(() => {
      if (typeof document === "undefined") return;
      const syncPlayback = () => {
        const videos = rootRef.current?.querySelectorAll("video");
        if (!videos) return;
        for (const video of videos) {
          if (document.hidden) {
            if (!video.paused) video.pause();
          } else if (video.paused) {
            void video.play()?.catch(() => undefined);
          }
        }
      };
      // A video that mounts or rotates in while hidden would autoplay; stop it right away.
      // `play` does not bubble, so listen in the capture phase on the root.
      const pauseIfHidden = (event: Event) => {
        if (document.hidden && event.target instanceof HTMLVideoElement) event.target.pause();
      };
      const root = rootRef.current;
      document.addEventListener("visibilitychange", syncPlayback);
      root?.addEventListener("play", pauseIfHidden, true);
      return () => {
        document.removeEventListener("visibilitychange", syncPlayback);
        root?.removeEventListener("play", pauseIfHidden, true);
      };
    }, []);

    useEffect(() => {
      let mounted = true;

      const loadSetting = async () => {
        try {
          const value = await trpc.store.get.query({ key: BACKGROUND_VIDEO_ENABLED_KEY });
          if (!mounted) return;
          setBackgroundVideoEnabled(
            typeof value === "boolean" ? value : DEFAULT_BACKGROUND_VIDEO_ENABLED
          );
        } catch (error) {
          console.warn("Failed to read background video setting", error);
          if (mounted) {
            setBackgroundVideoEnabled(DEFAULT_BACKGROUND_VIDEO_ENABLED);
          }
        }
      };

      const handleSettingChange = (event: Event) => {
        const nextValue = (event as CustomEvent<boolean>).detail;
        setBackgroundVideoEnabled(
          typeof nextValue === "boolean" ? nextValue : DEFAULT_BACKGROUND_VIDEO_ENABLED
        );
      };

      void loadSetting();
      window.addEventListener(BACKGROUND_VIDEO_ENABLED_EVENT, handleSettingChange);

      return () => {
        mounted = false;
        window.removeEventListener(BACKGROUND_VIDEO_ENABLED_EVENT, handleSettingChange);
      };
    }, []);

    useEffect(() => {
      if (!backgroundVideoEnabled || effectiveVideoUris.length <= 1) return;

      const interval = window.setInterval(() => {
        if (quality === "light" || quality === "minimal") {
          setCurrentVideoIndex((prev) => (prev + 1) % effectiveVideoUris.length);
          return;
        }

        setNextVideoIndex((prev) =>
          prev !== null ? prev : (currentVideoIndex + 1) % effectiveVideoUris.length
        );
      }, 15000);

      return () => window.clearInterval(interval);
    }, [backgroundVideoEnabled, currentVideoIndex, effectiveVideoUris.length, quality]);

    useEffect(() => {
      if (backgroundVideoEnabled) return;
      setCurrentVideoIndex(0);
      setNextVideoIndex(null);
    }, [backgroundVideoEnabled]);

    useEffect(() => {
      if (effectiveVideoUris.length === 0) {
        setCurrentVideoIndex(0);
        setNextVideoIndex(null);
        return;
      }

      setCurrentVideoIndex((prev) =>
        prev < effectiveVideoUris.length ? prev : getRandomVideoIndex(effectiveVideoUris.length)
      );
      setNextVideoIndex((prev) =>
        quality === "full" && prev !== null && prev < effectiveVideoUris.length ? prev : null
      );
    }, [effectiveVideoUris.length, quality]);

    useEffect(() => {
      if (quality === "light" || quality === "minimal") {
        setNextVideoIndex(null);
      }
    }, [quality]);

    useEffect(() => {
      if (quality !== "full" || nextVideoIndex === null) return;
      const timeout = window.setTimeout(() => {
        setCurrentVideoIndex(nextVideoIndex);
        setNextVideoIndex(null);
      }, 2500);
      return () => window.clearTimeout(timeout);
    }, [nextVideoIndex, quality]);

    const renderVideo = (uri: string, options?: { isNext?: boolean; isCurrent?: boolean }) => {
      const originalSrc = toOriginalVideoSrc(uri);
      const src = getVideoSrc(originalSrc);
      if (!src) return null;

      if (quality === "light" || quality === "minimal") {
        return (
          <video
            key={uri}
            src={src}
            autoPlay
            muted
            loop
            playsInline
            onLoadedMetadata={(event) => {
              void ensurePlayableVideo(originalSrc, event.currentTarget);
            }}
            onError={() => {
              void handleVideoError(originalSrc);
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: quality === "minimal" ? MINIMAL_VIDEO_OPACITY : LIGHT_VIDEO_OPACITY,
            }}
          />
        );
      }

      const isVisible = options?.isNext || (options?.isCurrent && nextVideoIndex === null);
      return (
        <video
          key={uri}
          src={src}
          autoPlay
          muted
          loop
          playsInline
          onLoadedMetadata={(event) => {
            void ensurePlayableVideo(originalSrc, event.currentTarget);
          }}
          onError={() => {
            void handleVideoError(originalSrc);
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            opacity: isVisible ? FULL_VIDEO_OPACITY : 0,
            zIndex: options?.isNext ? 10 : 0,
            transition: "opacity 2.5s ease-in-out",
            willChange: "opacity",
          }}
        />
      );
    };

    const currentVideoUri = effectiveVideoUris[currentVideoIndex] ?? null;

    return (
      <div
        ref={rootRef}
        className={`fixed inset-0 overflow-hidden pointer-events-none -z-10 ${quality === "full" ? "parallax-bg" : ""}`}
        style={{ background: "var(--main-menu-bg, #050508)" }}
      >
        {backgroundVideoEnabled && !sfwMode && effectiveVideoUris.length > 0 && (
          <div className="absolute inset-0" data-testid="animated-background-video-layer">
            {quality === "light" || quality === "minimal"
              ? currentVideoUri
                ? renderVideo(currentVideoUri)
                : null
              : effectiveVideoUris.map((uri, idx) => {
                  const isCurrent = idx === currentVideoIndex;
                  const isNext = idx === nextVideoIndex;
                  if (!isCurrent && !isNext) return null;
                  return renderVideo(uri, { isCurrent, isNext });
                })}
          </div>
        )}

        <div className="absolute inset-0" aria-hidden>
          {/* Each orb is an animated (transform/opacity only) wrapper around a static blurred
              disc. The blur is not composited, so it is rasterised once into the wrapper's
              layer and the compositor only moves/fades that texture, instead of re-running a
              large Gaussian blur on the GPU every frame. */}
          <BackgroundOrb
            position={{ top: "-15%", left: "-10%" }}
            size="65vw"
            background="var(--main-menu-orb-a)"
            blurPx={quality === "minimal" ? 34 : quality === "full" ? FULL_PULSE_BLUR_PX : 60}
            animation={
              quality === "minimal"
                ? undefined
                : quality === "light"
                  ? "orb-drift 20s ease-in-out infinite, orb-fade 6s ease-in-out infinite"
                  : "orb-drift 20s ease-in-out infinite, orb-pulse 4s ease-in-out infinite"
            }
          />
          <BackgroundOrb
            position={{ top: "5%", right: "-15%" }}
            size="55vw"
            background="var(--main-menu-orb-b)"
            blurPx={quality === "minimal" ? 38 : quality === "full" ? FULL_PULSE_BLUR_PX : 70}
            animation={
              quality === "minimal"
                ? undefined
                : quality === "light"
                  ? "orb-drift-2 27s ease-in-out -6s infinite, orb-fade 6s ease-in-out -2s infinite"
                  : "orb-drift-2 27s ease-in-out -6s infinite, orb-pulse 4s ease-in-out -3s infinite"
            }
          />
          {quality === "full" && (
            <>
              <BackgroundOrb
                position={{ bottom: "-25%", left: "20%" }}
                size="70vw"
                background="var(--main-menu-orb-c)"
                blurPx={FULL_PULSE_BLUR_PX}
                animation="orb-drift 20s ease-in-out -10s infinite, orb-pulse 4s ease-in-out -5s infinite"
              />
              <BackgroundOrb
                className="animate-orb-drift-2"
                position={{ top: "40%", right: "5%" }}
                size="35vw"
                background="var(--main-menu-orb-d)"
                blurPx={50}
                animationDelay="-14s"
              />
            </>
          )}
        </div>

        <div className="absolute inset-0 overflow-hidden" aria-hidden>
          {particles.map((particle) => (
            <div
              key={particle.id}
              className="particle"
              style={{
                left: `${particle.x}%`,
                bottom: "-6px",
                width: `${particle.size}px`,
                height: `${particle.size}px`,
                background: particle.color,
                boxShadow: `0 0 ${particle.size * 2}px ${particle.color}`,
                animationDuration: `${particle.duration}s`,
                animationDelay: `${particle.delay}s`,
                ["--tx" as string]: `${particle.tx}px`,
              }}
            />
          ))}
        </div>

        {quality === "full" && (
          <>
            <div
              className="absolute inset-0 z-10"
              data-testid="animated-background-grid"
              style={{
                backgroundImage: `
                        linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px),
                        linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)
                    `,
                backgroundSize: "60px 60px",
              }}
              aria-hidden
            />
            <div
              className="absolute inset-0 z-10 scanlines opacity-40"
              data-testid="animated-background-scanlines"
              aria-hidden
            />
          </>
        )}

        <div
          className="absolute inset-0 z-20"
          style={{
            background:
              quality === "minimal"
                ? `
                        radial-gradient(ellipse at 50% 48%, transparent 44%, rgba(0,0,0,0.42) 100%),
                        linear-gradient(to bottom, rgba(0,0,0,0.34) 0%, transparent 26%, transparent 78%, rgba(0,0,0,0.66) 100%)
                    `
                : `
                        radial-gradient(ellipse at 50% 50%, transparent 40%, rgba(0,0,0,0.62) 100%),
                        linear-gradient(to bottom, rgba(0,0,0,0.52) 0%, transparent 20%, transparent 80%, rgba(0,0,0,0.82) 100%)
                    `,
          }}
          aria-hidden
        />
      </div>
    );
  }
);

AnimatedBackground.displayName = "AnimatedBackground";
