import { useSyncExternalStore, useEffect, useMemo, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useControllerSurface } from "../../controller";
import { RoundCardPreviewVideo } from "../../features/rounds/library/components/RoundCardPreviewVideo";
import { useVisibleRoundAssets } from "../../features/rounds/useVisibleRoundAssets";
import { useSfwModeState } from "../../hooks/useSfwMode";
import type { InstalledRound, InstalledRoundCardAssets } from "../../services/db";
import { formatKnownDurationLabel, getRoundDurationSec } from "../../utils/duration";
import { abbreviateNsfwText } from "../../utils/sfwText";

import { FINAL_CHOICE_SECONDS, type AnimPhase } from "../../game/useGameAnimation";

type ChoiceClock = {
  getAnimPhase: () => AnimPhase;
  subscribeAnimPhase: (listener: () => void) => () => void;
};

function ChoiceTimer({ getAnimPhase, subscribeAnimPhase }: ChoiceClock) {
  const { t } = useLingui();
  const tenths = useSyncExternalStore(subscribeAnimPhase, () => {
    const phase = getAnimPhase();
    return phase.kind === "finalRoundChoice" ? Math.ceil(phase.remaining * 10) : 0;
  });
  return (
    <>
      <div
        role="timer"
        className={`shrink-0 rounded-full border px-4 py-2 font-mono text-sm font-bold tabular-nums sm:text-lg ${tenths <= 30 ? "border-amber-300 bg-amber-300 text-slate-950" : "border-amber-300/40 bg-amber-300/10 text-amber-100"}`}
      >
        {t`Auto-pick in`} {(tenths / 10).toFixed(1)}s
      </div>
      <div aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-white/15">
        <div
          style={{ transform: `scaleX(${tenths / (FINAL_CHOICE_SECONDS * 10)})` }}
          className="h-full origin-left bg-gradient-to-r from-cyan-400 to-amber-200 motion-safe:transition-transform motion-safe:duration-100 motion-safe:ease-linear"
        />
      </div>
    </>
  );
}

const consumeAction = () => true;

function ChoiceMedia({
  round,
  assets,
  active,
  hidden,
}: {
  round: InstalledRound;
  assets?: InstalledRoundCardAssets;
  active: boolean;
  hidden: boolean;
}) {
  const { t } = useLingui();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const poster = assets?.previewImage;
  return (
    <span className="relative grid aspect-video w-[36%] shrink-0 place-items-center overflow-hidden bg-gradient-to-br from-slate-800 to-slate-950 text-sm font-medium text-slate-300 sm:w-full">
      {hidden ? (
        t`Preview hidden`
      ) : (
        <>
          {!poster || failed ? (
            assets ? (
              t`No thumbnail`
            ) : (
              t`Loading…`
            )
          ) : (
            <img
              src={poster}
              alt=""
              onError={() => setFailed(true)}
              className="absolute inset-0 size-full object-cover"
            />
          )}
          {active && assets?.previewVideoUri && (
            <span className="absolute inset-0">
              <RoundCardPreviewVideo
                videoRef={videoRef}
                previewUri={assets.previewVideoUri}
                previewImage={failed ? null : (poster ?? null)}
                startTime={round.startTime}
                endTime={round.endTime}
                active
                sfwHandledByParent
              />
            </span>
          )}
        </>
      )}
    </span>
  );
}

export function FinalRoundChoice({
  rounds,
  onChoose,
  controller,
  ...clock
}: ChoiceClock & {
  controller?: boolean;
  rounds: InstalledRound[];
  onChoose: (index: number) => void;
}) {
  const { t } = useLingui();
  const { enabled, resolved } = useSfwModeState();
  const hidden = enabled || !resolved;
  const scopeRef = useRef<HTMLDivElement>(null);
  const ids = useMemo(() => rounds.map((round) => round.id), [rounds]);
  const { cardAssetsByRoundId } = useVisibleRoundAssets({
    visibleRoundIds: ids,
    selectedRoundId: null,
    includeDisabled: false,
    isScrolling: false,
  });
  const [focused, setFocused] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const preview = hovered ?? focused;
  useControllerSurface({
    id: "final-round-choice",
    scopeRef,
    priority: 190,
    initialFocusId: "final-round-0",
    onBack: consumeAction,
    onUnhandledAction: consumeAction,
  });
  useEffect(() => {
    scopeRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented)
        return;
      if (event.key === "Tab") {
        const cards = scopeRef.current?.querySelectorAll("button");
        if (!cards?.length) return;
        event.preventDefault();
        const current = Array.from(cards).findIndex((card) => card === document.activeElement);
        cards[(current + (event.shiftKey ? -1 : 1) + cards.length) % cards.length]?.focus();
        return;
      }
      if (/^[123]$/.test(event.key)) {
        event.preventDefault();
        onChoose(Number(event.key) - 1);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("keydown", keydown);
    };
  }, [onChoose]);

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="final-choice-title"
      aria-describedby="final-choice-hint"
      className="fixed inset-0 z-[100] flex overflow-auto bg-slate-950/85 p-5 text-white backdrop-blur-md sm:p-[5vw]"
    >
      <div className="m-auto w-full max-w-6xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 sm:mb-8">
          <div>
            <p className="mb-1 font-mono text-xs uppercase tracking-[0.22em] text-amber-200">{t`Final round`}</p>
            <h2
              id="final-choice-title"
              className="text-2xl font-black tracking-tight sm:text-4xl lg:text-5xl"
            >{t`Choose a round`}</h2>
            <p id="final-choice-hint" className="mt-2 text-sm text-slate-200 sm:text-base">
              {controller
                ? hidden
                  ? t`Move between cards and confirm your choice.`
                  : t`Move between cards to preview. Confirm to choose.`
                : hidden
                  ? t`Select a card or press 1, 2 or 3.`
                  : t`Hover or focus to preview. Click or press 1, 2 or 3 to choose.`}
            </p>
          </div>
          <ChoiceTimer {...clock} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3 lg:gap-6">
          {rounds.map((round, index) => {
            const assets = cardAssetsByRoundId.get(round.id);
            const title = abbreviateNsfwText(round.name, hidden);
            const duration = formatKnownDurationLabel(getRoundDurationSec(round));
            return (
              <button
                key={round.id}
                type="button"
                title={title}
                data-controller-focus-id={`final-round-${index}`}
                data-controller-initial={index === 0 || undefined}
                className={`group/video flex min-w-0 items-center overflow-hidden rounded-[24px] border text-left shadow-2xl transition-colors active:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 sm:flex-col sm:items-stretch ${preview === index ? "border-cyan-200 bg-cyan-900/45 ring-2 ring-cyan-200/50" : index === 0 ? "border-amber-200/60 bg-amber-300/10" : "border-slate-300/20 bg-slate-900"}`}
                onMouseEnter={() => setHovered(index)}
                onFocus={() => {
                  setFocused(index);
                  setHovered(null);
                }}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onChoose(index)}
              >
                <ChoiceMedia
                  round={round}
                  assets={assets}
                  hidden={hidden}
                  active={preview === index}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-2 p-3 sm:p-4 lg:p-5">
                  <span className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <kbd className="grid size-7 place-items-center rounded-md border border-white/20 bg-white/10 font-mono text-sm">
                      {index + 1}
                    </kbd>
                    {index === 0 && (
                      <span className="rounded-full bg-amber-300 px-2.5 py-1 text-slate-950">{t`Auto-pick on timeout`}</span>
                    )}
                    {duration && (
                      <span className="ml-auto font-mono text-slate-300">{duration}</span>
                    )}
                  </span>
                  <span className="line-clamp-2 text-base font-bold break-words lg:text-xl">
                    {title}
                  </span>
                  {round.author && (
                    <span className="truncate text-sm text-slate-300">
                      {abbreviateNsfwText(round.author, hidden)}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
