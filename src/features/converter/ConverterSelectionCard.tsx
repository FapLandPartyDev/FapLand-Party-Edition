import React, { useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { SfwGuard, SfwInlineReveal } from "../../components/SfwGuard";
import { usePlayableVideoFallback } from "../../hooks/usePlayableVideoFallback";
import { useSfwMode } from "../../hooks/useSfwMode";
import { abbreviateNsfwText } from "../../utils/sfwText";
import { playHoverSound, playSelectSound } from "../../utils/audio";

type ConverterSelectionCardProps = {
  kind: "round" | "hero";
  name: string;
  author?: string | null;
  description?: string | null;
  type?: "Normal" | "Interjection" | "Cum" | null;
  bpm?: number | null;
  durationMs?: number | null;
  roundCount?: number;
  hasFunscript?: boolean;
  previewImage?: string | null;
  /** Another card in the same grid row has a thumbnail: use a 16:9 placeholder to keep the row even. */
  posterLayout?: boolean;
  previewVideoUri?: string | null;
  previewStartTimeMs?: number | null;
  previewEndTimeMs?: number | null;
  onClick: () => void;
};

function formatDuration(ms: number | null | undefined): string {
  if (ms == null || ms <= 0) return "";
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export const ConverterSelectionCard: React.FC<ConverterSelectionCardProps> = React.memo(
  ({
    kind,
    name,
    author,
    description,
    type,
    bpm,
    durationMs,
    roundCount,
    hasFunscript,
    previewImage,
    posterLayout = false,
    previewVideoUri,
    previewStartTimeMs,
    previewEndTimeMs,
    onClick,
  }) => {
    const { t } = useLingui();
    const sfwMode = useSfwMode();
    // Safe Mode is handled per card: hidden media collapses to a slim strip with
    // an explicit one-time reveal; a revealed poster expands to the 16:9 area.
    const [revealedOnce, setRevealedOnce] = useState(false);
    const mediaHidden = sfwMode && !revealedOnce;
    const hasMedia = Boolean(previewImage || previewVideoUri);
    // Only a visible poster earns the full 16:9 media area; otherwise use a slim strip.
    const hasPoster = Boolean(previewImage) && !mediaHidden;
    const displayName = abbreviateNsfwText(name, sfwMode);
    const displayAuthor = author ? abbreviateNsfwText(author, sfwMode) : author;
    const displayDescription = description ? abbreviateNsfwText(description, sfwMode) : description;
    const displayType = type
      ? sfwMode && type === "Cum"
        ? t`Finale`
        : abbreviateNsfwText(type, sfwMode)
      : type;
    // Like the library cards: only non-default types get a chip.
    const showTypeChip = Boolean(type) && type !== "Normal";
    // Slim strip: hidden media (Safe Mode) or a video without a poster.
    const showStrip = !hasPoster && ((mediaHidden && hasMedia) || Boolean(previewVideoUri));
    // Full-size media area: a real poster, or a calm placeholder when the row has posters.
    const fullMedia = hasPoster || (posterLayout && !mediaHidden);
    const [hasActivatedPreview, setHasActivatedPreview] = useState(false);
    const [isPreviewActive, setIsPreviewActive] = useState(false);

    const revealMedia = () => {
      setRevealedOnce(true);
      // Video-only rounds: start the muted preview immediately after consent.
      if (!previewImage && previewVideoUri) {
        setHasActivatedPreview(true);
        setIsPreviewActive(true);
      }
    };

    const handlePreviewActivate = () => {
      if (!previewVideoUri || mediaHidden) return;
      setHasActivatedPreview(true);
      setIsPreviewActive(true);
    };

    const handlePreviewDeactivate = () => {
      setIsPreviewActive(false);
    };

    const handleActivate = () => {
      playSelectSound();
      onClick();
    };

    return (
      <div
        role="button"
        tabIndex={0}
        onMouseEnter={playHoverSound}
        onMouseMove={handlePreviewActivate}
        onMouseLeave={handlePreviewDeactivate}
        onFocus={handlePreviewActivate}
        onBlur={handlePreviewDeactivate}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          handleActivate();
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          const interactiveTarget = target.closest(
            'button, a, input, select, textarea, [role="button"], [role="link"]'
          );
          if (interactiveTarget && interactiveTarget !== event.currentTarget) {
            return;
          }
          handleActivate();
        }}
        className="group flex flex-col gap-2 overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/60 p-4 text-left backdrop-blur-xl transition-all duration-200 hover:border-white/25 hover:bg-zinc-950/75"
      >
        {kind === "round" && (fullMedia || showStrip) && (
          <div
            className={`group/video relative -m-4 mb-2 overflow-hidden rounded-t-2xl border-b border-white/[0.07] bg-zinc-950 ${
              fullMedia ? "aspect-video" : "h-10"
            }`}
            data-compact-media={fullMedia ? undefined : "true"}
          >
            {previewImage && !mediaHidden && (
              <img
                src={previewImage}
                alt={t`${displayName} preview`}
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover/video:scale-[1.04] group-focus-within/video:scale-[1.04]"
                loading="lazy"
                decoding="async"
              />
            )}
            {mediaHidden && hasMedia ? (
              <div className="relative z-10 flex h-full items-center px-4">
                <SfwInlineReveal onConfirm={revealMedia} />
              </div>
            ) : previewVideoUri && hasActivatedPreview ? (
              <ConverterSelectionPreviewVideo
                previewUri={previewVideoUri}
                previewImage={previewImage ?? null}
                startTimeMs={previewStartTimeMs ?? null}
                endTimeMs={previewEndTimeMs ?? null}
                active={isPreviewActive}
                sfwHandledByParent
              />
            ) : !hasPoster ? (
              <div className="flex h-full items-center justify-center bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.05),transparent_45%),linear-gradient(160deg,#14161d,#0b0c10)]">
                {/* Faint film icon so a missing thumbnail reads as intentional, not broken. */}
                <span
                  className={`flex items-center gap-2 text-zinc-600 ${fullMedia ? "flex-col" : ""}`}
                >
                  <svg
                    aria-hidden="true"
                    className={fullMedia ? "h-6 w-6 opacity-70" : "h-4 w-4 opacity-70"}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.5}
                    viewBox="0 0 24 24"
                  >
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" />
                  </svg>
                  {fullMedia && (
                    <span className="font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.16em]">
                      <Trans>No preview yet</Trans>
                    </span>
                  )}
                </span>
              </div>
            ) : null}
            {hasPoster && (
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-white/5" />
            )}
          </div>
        )}

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 break-words text-base font-bold leading-snug text-zinc-100 group-hover:text-white">
              {displayName}
            </h3>
            {displayAuthor && (
              <p className="mt-0.5 truncate text-xs text-zinc-400">{t`by ${displayAuthor}`}</p>
            )}
          </div>
          {showTypeChip && <span className="round-poster-badge shrink-0">{displayType}</span>}
        </div>

        {displayDescription && (
          <p className="line-clamp-2 text-xs text-zinc-400">{displayDescription}</p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-1.5">
          {durationMs != null && durationMs > 0 && (
            <span className="round-poster-duration">{formatDuration(durationMs)}</span>
          )}
          {bpm != null && bpm > 0 && <span className="round-poster-badge">{t`${bpm} BPM`}</span>}
          {kind === "hero" && roundCount != null && (
            <span className="round-poster-badge">
              {roundCount === 1 ? t`1 round` : t`${roundCount} rounds`}
            </span>
          )}
          {hasFunscript && (
            <span className="round-poster-badge is-ready">
              <Trans>Script</Trans>
            </span>
          )}
        </div>
      </div>
    );
  }
);

ConverterSelectionCard.displayName = "ConverterSelectionCard";

const ConverterSelectionPreviewVideo = React.memo(function ConverterSelectionPreviewVideo({
  previewUri,
  previewImage,
  startTimeMs,
  endTimeMs,
  active,
  sfwHandledByParent = false,
}: {
  sfwHandledByParent?: boolean;
  previewUri: string;
  previewImage: string | null;
  startTimeMs: number | null;
  endTimeMs: number | null;
  active: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { getVideoSrc, ensurePlayableVideo, handleVideoError } = usePlayableVideoFallback();
  const previewVideoSrc = getVideoSrc(previewUri);
  const previewWindowSec = useMemo(() => {
    const startMs =
      typeof startTimeMs === "number" && Number.isFinite(startTimeMs)
        ? Math.max(0, startTimeMs)
        : 0;
    const rawEndMs =
      typeof endTimeMs === "number" && Number.isFinite(endTimeMs) ? Math.max(0, endTimeMs) : null;
    const resolvedEndMs = rawEndMs !== null && rawEndMs > startMs ? rawEndMs : null;
    return {
      startSec: startMs / 1000,
      endSec: resolvedEndMs === null ? null : resolvedEndMs / 1000,
    };
  }, [endTimeMs, startTimeMs]);

  const resolvePreviewWindow = React.useCallback(
    (video: HTMLVideoElement) => {
      const hasFiniteDuration = Number.isFinite(video.duration) && video.duration > 0;
      const startSec = hasFiniteDuration
        ? Math.min(previewWindowSec.startSec, video.duration)
        : previewWindowSec.startSec;
      let resolvedEndSec = previewWindowSec.endSec;
      if (resolvedEndSec !== null && hasFiniteDuration) {
        resolvedEndSec = Math.min(resolvedEndSec, video.duration);
      }
      if (resolvedEndSec !== null && resolvedEndSec <= startSec + 0.001) {
        resolvedEndSec = null;
      }
      return { startSec, endSec: resolvedEndSec };
    },
    [previewWindowSec.endSec, previewWindowSec.startSec]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!active) {
      video.pause();
      const { startSec } = resolvePreviewWindow(video);
      video.currentTime = startSec;
      return;
    }

    if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
      return;
    }

    const { startSec } = resolvePreviewWindow(video);
    video.currentTime = startSec;
    void video.play().catch(() => undefined);
  }, [active, resolvePreviewWindow]);

  const video = (
    <video
      ref={videoRef}
      className={`h-full w-full object-cover transition-transform duration-500 group-hover/video:scale-[1.06] group-focus-within/video:scale-[1.06] ${previewImage ? "opacity-0 group-hover/video:opacity-100 group-focus-within/video:opacity-100" : ""}`}
      src={previewVideoSrc}
      muted
      preload={active ? "metadata" : "none"}
      playsInline
      poster={previewImage ?? undefined}
      onError={() => {
        void handleVideoError(previewUri);
      }}
      onLoadedMetadata={(event) => {
        if (!active) return;
        void ensurePlayableVideo(previewUri, event.currentTarget);
        const video = videoRef.current;
        if (!video) return;
        const { startSec } = resolvePreviewWindow(video);
        video.currentTime = startSec;
      }}
      onLoadedData={() => {
        if (!active) return;
        const video = videoRef.current;
        if (!video) return;
        const { startSec } = resolvePreviewWindow(video);
        video.currentTime = startSec;
        void video.play().catch(() => undefined);
      }}
      onTimeUpdate={() => {
        if (!active) return;
        const video = videoRef.current;
        if (!video) return;
        const { startSec, endSec } = resolvePreviewWindow(video);
        if (video.currentTime < startSec) {
          video.currentTime = startSec;
          return;
        }
        if (endSec !== null && video.currentTime >= endSec - 0.04) {
          video.currentTime = startSec;
          if (video.paused) {
            void video.play().catch(() => undefined);
          }
        }
      }}
      onEnded={() => {
        if (!active) return;
        const video = videoRef.current;
        if (!video) return;
        const { startSec } = resolvePreviewWindow(video);
        video.currentTime = startSec;
        void video.play().catch(() => undefined);
      }}
    />
  );
  return sfwHandledByParent ? video : <SfwGuard>{video}</SfwGuard>;
});
