import { PrimeBadges } from "../../../prime-tags/PrimeTags";
import { memo, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useLingui } from "@lingui/react/macro";
import type { InstalledRoundCardAssets, VideoDownloadProgress } from "@/services/db";
import { DeferredImage } from "@/features/library/components/DeferredImage";
import { SfwInlineReveal } from "@/components/SfwGuard";
import { useSfwMode } from "@/hooks/useSfwMode";
import { formatKnownDurationLabel, getRoundDurationSec } from "@/utils/duration";
import { abbreviateNsfwText } from "@/utils/sfwText";
import {
  formatRoundTypeLabel,
  getRoundInstallSourceLabel,
  splitRoundTitle,
  formatRoundTitleLabel,
  isJsdomRuntime,
  isTemplateRound,
  roundHasFunscript,
} from "../helpers";
import { ROUND_CARD_PREVIEW_HOVER_DELAY_MS } from "../constants";
import type { RoundLibraryEntry } from "../types";
import { RoundCardPreviewVideo } from "./RoundCardPreviewVideo";

export type RoundCardProps = {
  round: RoundLibraryEntry;
  cardAssets?: InstalledRoundCardAssets;
  index: number;
  onHoverSfx: () => void;
  onPlay: (round: RoundLibraryEntry) => void;
  showDisabledBadge: boolean;
  isWebsiteVideoCaching?: boolean;
  downloadProgress?: VideoDownloadProgress | null;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelection?: (round: RoundLibraryEntry, modifiers: { shiftKey: boolean }) => void;
  mediaEnabled?: boolean;
  /**
   * Set by the grid when another card in the same group has a thumbnail: a
   * thumbnail-less card then keeps the full 16:9 area (calm placeholder) so the
   * row stays even. Ignored while Safe Mode hides the media.
   */
  posterLayout?: boolean;
  /** The card sits under its hero's group header, so the hero name is redundant. */
  hideHeroName?: boolean;
  inspected?: boolean;
  onInspect: (roundId: string) => void;
};

export const RoundCard = memo(function RoundCard({
  round,
  cardAssets,
  index,
  onHoverSfx,
  onPlay,
  showDisabledBadge,
  isWebsiteVideoCaching = false,
  downloadProgress = null,
  selectionMode = false,
  selected = false,
  onToggleSelection,
  mediaEnabled = true,
  posterLayout = false,
  hideHeroName = false,
  inspected = false,
  onInspect,
}: RoundCardProps) {
  const { t } = useLingui();
  const sfwMode = useSfwMode();
  const [hasActivatedPreview, setHasActivatedPreview] = useState(false);
  const [isPreviewActive, setIsPreviewActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const previewImage = cardAssets?.previewImage ?? null;
  const previewUri = cardAssets?.previewVideoUri ?? null;
  const isWebsiteRound = round.installSourceKey?.startsWith("website:") ?? false;
  const cachePending = isWebsiteRound && cardAssets?.websiteVideoCacheStatus === "pending";
  const previewGenerating =
    isWebsiteVideoCaching && isWebsiteRound && cardAssets != null && !previewImage;
  const displayName = abbreviateNsfwText(round.name, sfwMode);
  const titleParts = splitRoundTitle(displayName);
  const roundLabel = formatRoundTitleLabel(titleParts.tail);
  const displayAuthor = abbreviateNsfwText(
    round.author ?? round.hero?.name ?? t`Unknown creator`,
    sfwMode
  );
  // Under a hero header, a byline that only repeats the hero name is dropped.
  const byline = hideHeroName && !round.author ? null : displayAuthor;
  // Only non-default types (Finale, Interjection, …) get a chip.
  const isDefaultType = !round.type || round.type.trim().toLowerCase() === "normal";
  const typeLabel = formatRoundTypeLabel(round.type, sfwMode, {
    normal: t`Normal`,
    finale: t`Finale`,
  });
  // Poster src that has finished loading; the placeholder stays until then.
  const [loadedPosterSrc, setLoadedPosterSrc] = useState<string | null>(null);
  // Safe Mode is handled here (not with a full-bleed SfwGuard) so the card can
  // collapse to a slim strip while hidden and expand once the user reveals it.
  const [revealedOnce, setRevealedOnce] = useState(false);
  const mediaHidden = sfwMode && !revealedOnce;
  const hasMedia = Boolean(previewImage || previewUri);
  // Without a visible poster the card collapses to a slim, title-first strip.
  const compactMedia = mediaHidden || (!previewImage && !posterLayout);
  const durationLabel = formatKnownDurationLabel(getRoundDurationSec(round));
  // Only transient states get a status label.
  const statusLabel = cachePending ? t`Caching` : previewGenerating ? t`Generating preview` : null;
  const revealMedia = () => {
    setRevealedOnce(true);
    // Show something right away: the poster (card expands) or, for video-only
    // rounds, start the muted preview without waiting for another hover.
    if (!previewImage && previewUri && mediaEnabled && !cachePending) {
      setHasActivatedPreview(true);
      setIsPreviewActive(true);
    }
  };
  const showInlineReveal = mediaHidden && hasMedia && !cachePending;
  // Templates have no script by definition; the Template chip says enough.
  const scriptBadge = isTemplateRound(round) ? null : (
    <span className={`round-poster-badge ${roundHasFunscript(round) ? "is-ready" : ""}`}>
      {roundHasFunscript(round) ? t`Script` : t`No script`}
    </span>
  );
  const playButton = (
    <button
      type="button"
      aria-label={t`Play ${displayName}`}
      disabled={cachePending || cardAssets == null}
      onClick={(event) => {
        event.stopPropagation();
        stopPreview();
        onPlay(round);
      }}
      className="round-poster-play pointer-events-auto z-30"
      style={
        compactMedia
          ? {
              // Overlays the right end of the strip on hover; reserves no space.
              left: "auto",
              right: "0.5rem",
              top: "50%",
              transform: "translateY(-50%)",
              width: "2rem",
              height: "2rem",
            }
          : undefined
      }
    >
      ▶
    </button>
  );
  const sourceLabel = abbreviateNsfwText(
    getRoundInstallSourceLabel(round.installSourceKey, {
      stash: t`Stash`,
      web: t`Web`,
      local: t`Local`,
    }),
    sfwMode
  );

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current === null) return;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  }, []);

  const stopPreview = useCallback(() => {
    clearHoverTimer();
    setIsPreviewActive(false);
    setHasActivatedPreview(false);
    const video = videoRef.current;
    if (!video) return;
    if (!isJsdomRuntime()) video.pause();
    video.removeAttribute("src");
    if (!isJsdomRuntime()) video.load();
  }, [clearHoverTimer]);

  const startPreview = useCallback(() => {
    if (!mediaEnabled || !previewUri || cachePending || mediaHidden) return;
    onHoverSfx();
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHasActivatedPreview(true);
      setIsPreviewActive(true);
    }, ROUND_CARD_PREVIEW_HOVER_DELAY_MS);
  }, [cachePending, clearHoverTimer, mediaEnabled, mediaHidden, onHoverSfx, previewUri]);

  useEffect(() => () => clearHoverTimer(), [clearHoverTimer]);
  useEffect(() => {
    if (!mediaEnabled) stopPreview();
  }, [mediaEnabled, stopPreview]);

  const toggleOrInspect = (event: MouseEvent<HTMLButtonElement>) => {
    if (selectionMode) {
      onToggleSelection?.(round, { shiftKey: event.shiftKey });
      return;
    }
    onInspect(round.id);
  };

  return (
    <article
      className={`round-poster-card group ${inspected ? "is-inspected" : ""} ${
        selected ? "is-selected" : ""
      }`}
      onMouseEnter={startPreview}
      onMouseLeave={stopPreview}
      onFocus={startPreview}
      onBlur={stopPreview}
    >
      <button
        type="button"
        aria-label={selectionMode ? t`Select ${displayName}` : t`Inspect ${displayName}`}
        onClick={toggleOrInspect}
        className="round-library-card-focus absolute inset-0 z-10 rounded-[18px] focus-visible:outline-none"
      />

      <div
        className={`round-poster-media relative overflow-hidden rounded-t-[17px] bg-[#101218] ${
          compactMedia ? "h-12" : "aspect-video"
        }`}
        data-compact-media={compactMedia ? "true" : undefined}
      >
        {previewImage && !mediaHidden && (
          <DeferredImage
            src={previewImage}
            alt={t`${displayName} preview`}
            loading="lazy"
            decoding="async"
            activationPriority={Math.min(index, 5)}
            suspended={!mediaEnabled}
            onLoad={() => setLoadedPosterSrc(previewImage)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        {mediaEnabled && hasActivatedPreview && previewUri && !cachePending && !mediaHidden && (
          <RoundCardPreviewVideo
            videoRef={videoRef}
            previewUri={previewUri}
            previewImage={previewImage}
            startTime={round.startTime}
            endTime={round.endTime}
            active={isPreviewActive}
            sfwHandledByParent
          />
        )}

        {compactMedia ? (
          // One normal-flow row: badges → status → duration → play. Nothing overlaps.
          <div className="pointer-events-none relative z-20 flex h-full items-center gap-2 overflow-hidden bg-[radial-gradient(circle_at_30%_20%,rgba(34,211,238,0.06),transparent_38%)] px-2">
            <div className="flex min-w-0 flex-[0_1_auto] flex-wrap items-center gap-1 overflow-hidden">
              {selectionMode && (
                <span className={`round-poster-check ${selected ? "is-selected" : ""}`}>
                  {selected ? "✓" : ""}
                </span>
              )}
              {!isDefaultType && <span className="round-poster-badge">{typeLabel}</span>}
              {showDisabledBadge && (
                <span className="round-poster-badge is-danger">{t`Disabled`}</span>
              )}
              {scriptBadge}
              {isTemplateRound(round) && <span className="round-poster-badge">{t`Template`}</span>}
            </div>
            {showInlineReveal ? (
              <SfwInlineReveal
                className="ml-auto flex-[1_1_0] justify-end"
                onConfirm={revealMedia}
              />
            ) : (
              <span className="ml-auto min-w-0 flex-[1_1_0] truncate text-right font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.14em] text-zinc-600">
                {statusLabel}
              </span>
            )}
            {durationLabel && (
              <span className="round-poster-duration shrink-0">{durationLabel}</span>
            )}
            {/* Grows to the Play button's width whenever Play is shown (hover or focus),
                pushing duration/status left so both stay visible; collapses (and cancels the
                row gap) at rest so the duration sits flush right. */}
            <span
              aria-hidden="true"
              className="-ml-2 w-0 shrink-0 transition-[width,margin] duration-150 group-focus-within:ml-0 group-focus-within:w-8 group-hover:ml-0 group-hover:w-8"
            />
            {playButton}
          </div>
        ) : (
          <>
            {(!previewImage || loadedPosterSrc !== previewImage) && !hasActivatedPreview && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.05),transparent_45%),linear-gradient(160deg,#14161d,#0b0c10)]">
                <div className="flex flex-col items-center gap-1.5 text-zinc-600">
                  <svg
                    aria-hidden="true"
                    className="h-6 w-6 opacity-70"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.5}
                    viewBox="0 0 24 24"
                  >
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" />
                  </svg>
                  <span className="font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.16em]">
                    {statusLabel ?? t`No preview yet`}
                  </span>
                </div>
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/15" />
            <div className="absolute left-2 top-2 z-20 flex gap-1.5">
              {selectionMode && (
                <span className={`round-poster-check ${selected ? "is-selected" : ""}`}>
                  {selected ? "✓" : ""}
                </span>
              )}
              {!isDefaultType && <span className="round-poster-badge">{typeLabel}</span>}
              {showDisabledBadge && (
                <span className="round-poster-badge is-danger">{t`Disabled`}</span>
              )}
            </div>
            {playButton}
            <div className="absolute bottom-2 left-2 right-2 z-20 flex items-end justify-between gap-2">
              <div className="flex min-w-0 gap-1.5">
                {scriptBadge}
                {isTemplateRound(round) && (
                  <span className="round-poster-badge">{t`Template`}</span>
                )}
              </div>
              {durationLabel && <span className="round-poster-duration">{durationLabel}</span>}
            </div>
          </>
        )}
        {downloadProgress && (
          <div className="absolute inset-x-0 bottom-0 z-30 h-0.5 bg-black/50">
            <div
              className="round-library-progress h-full"
              style={{ width: `${downloadProgress.percent}%` }}
            />
          </div>
        )}
      </div>

      <div className="min-w-0 px-3 py-2.5">
        {/* Two lines reserved so rows stay even. The round label ("Round 7") moves to the
            subtitle so it never gets truncated away; the tooltip keeps the full name. */}
        <div className="min-h-10">
          <h2
            title={displayName}
            className="line-clamp-2 break-words text-sm font-bold leading-5 tracking-tight text-zinc-100"
          >
            {roundLabel ? titleParts.head : displayName}
          </h2>
        </div>
        <PrimeBadges rounds={[round]} />
        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span className="min-w-0 truncate">
            {roundLabel && (
              <span className="font-semibold text-zinc-300" data-testid="round-title-label">
                {roundLabel}
              </span>
            )}
            {roundLabel && byline && <span aria-hidden="true"> · </span>}
            {byline}
          </span>
          <span className="shrink-0 font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.12em]">
            {sourceLabel}
          </span>
        </div>
      </div>
    </article>
  );
});
