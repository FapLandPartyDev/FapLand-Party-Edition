import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import { useEffect, useState } from "react";
import { AnimatedBackground } from "../components/AnimatedBackground";
import { MenuButton } from "../components/MenuButton";
import { useControllerSurface } from "../controller";
import { playHoverSound, playSelectSound } from "../utils/audio";
import { useConverterState } from "../features/converter/useConverterState";
import { ConverterCachingOverlay } from "../features/converter/ConverterCachingOverlay";
import { ConverterHeader, pickConverterHeaderProps } from "../features/converter/ConverterHeader";
import { HeroPanel, pickHeroPanelProps } from "../features/converter/HeroPanel";
import { VideoPreview, pickVideoPreviewProps } from "../features/converter/VideoPreview";
import { Timeline, pickTimelineProps } from "../features/converter/Timeline";
import {
  AutoDetectionPanel,
  pickAutoDetectionPanelProps,
} from "../features/converter/AutoDetectionPanel";
import { SegmentList, pickSegmentListProps } from "../features/converter/SegmentList";
import { StatusBar } from "../features/converter/StatusBar";
import { HotkeyOverlay } from "../features/converter/HotkeyOverlay";
import { ConverterSourcePicker } from "../features/converter/ConverterSourcePicker";
import { Trans, useLingui } from "@lingui/react/macro";
import { useIsDesktopLayout } from "../hooks/useIsDesktopLayout";
import { EroScriptsFunscriptSearchDialog } from "../components/EroScriptsFunscriptSearchDialog";
import {
  CONVERTER_MINIMUM_VIDEO_LENGTH_KEY,
  normalizeMinimumVideoLength,
  readMinimumVideoLength,
} from "../features/converter/sourceFilter";

type SourceSection = "round" | "hero" | "file" | "url";
type EroScriptsDialogMode = "source" | "attach" | null;

export const Route = createFileRoute("/converter")({
  validateSearch: (search: Record<string, unknown>) => ({
    sourceRoundId: typeof search.sourceRoundId === "string" ? search.sourceRoundId : "",
    heroName: typeof search.heroName === "string" ? search.heroName : "",
  }),
  component: ConverterPage,
});

function ConverterPage() {
  const navigate = useNavigate();
  const { sourceRoundId, heroName } = Route.useSearch();
  const { t } = useLingui();
  const isDesktopLayout = useIsDesktopLayout();
  const sourceSections: { id: SourceSection; icon: string; title: string; description: string }[] =
    [
      {
        id: "round",
        icon: "🎬",
        title: t`From Round`,
        description: t`Convert a standalone round into a hero with segments.`,
      },
      {
        id: "hero",
        icon: "🦸",
        title: t`From Hero`,
        description: t`Edit an existing hero and add or modify segments.`,
      },
      {
        id: "file",
        icon: "📂",
        title: t`From File`,
        description: t`Load a local video file and convert manually.`,
      },
      {
        id: "url",
        icon: "🌐",
        title: t`From URL`,
        description: t`Use a website video URL like Pornhub, XVideos, or rule34video as the source.`,
      },
    ];
  const [minimumVideoLengthMinutes, setMinimumVideoLengthMinutes] =
    useState(readMinimumVideoLength);
  const state = useConverterState({ sourceRoundId, heroName, minimumVideoLengthMinutes });
  const [activeSectionId, setActiveSectionId] = useState<SourceSection>("round");
  const [eroscriptsDialogMode, setEroScriptsDialogMode] = useState<EroScriptsDialogMode>(null);

  const updateMinimumVideoLength = (minutes: number) => {
    setMinimumVideoLengthMinutes(normalizeMinimumVideoLength(minutes));
  };

  useEffect(() => {
    window.localStorage.setItem(
      CONVERTER_MINIMUM_VIDEO_LENGTH_KEY,
      String(minimumVideoLengthMinutes)
    );
  }, [minimumVideoLengthMinutes]);

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    void navigate({ to: "/" });
  };

  const handleControllerBack = () => {
    playSelectSound();
    goBack();
    return true;
  };

  useControllerSurface({
    id: "converter-page",
    priority: 10,
    enabled:
      typeof window !== "undefined" &&
      localStorage.getItem("experimental.controllerSupportEnabled") === "true",
    onBack: handleControllerBack,
  });

  const activeSection = sourceSections.find((s) => s.id === activeSectionId) ?? sourceSections[0];

  if (state.step === "select" || state.step === "caching") {
    return (
      <div className="relative min-h-screen overflow-hidden">
        <AnimatedBackground />

        <div className="relative z-10 flex h-screen flex-col overflow-hidden lg:flex-row">
          <nav className="animate-entrance flex shrink-0 flex-row overflow-hidden border-b border-purple-400/20 bg-zinc-950/70 backdrop-blur-xl lg:w-60 lg:flex-col lg:gap-0.5 lg:overflow-x-visible lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-3 lg:py-6">
            {/* Narrow layout: Back lives in the top bar so it's always reachable. */}
            {/* The breakpoint utility sits on a wrapper: .settings-sidebar-item sets
                display:flex in unlayered CSS, which beats Tailwind's layered lg:hidden. */}
            {/* Fixed beside the tab scroller (not inside it) so focused tabs can always be revealed. */}
            <div className="flex shrink-0 items-center self-stretch border-r border-zinc-700/60 px-3 py-2 lg:hidden">
              <button
                type="button"
                data-controller-focus-id="converter-back-compact"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  goBack();
                }}
                className="settings-sidebar-item whitespace-nowrap"
              >
                <span aria-hidden="true">←</span>
                <span>
                  <Trans>Back</Trans>
                </span>
              </button>
            </div>
            {/* Section tabs: the only horizontally scrolling part below lg; lg:contents keeps the
                sidebar layout unchanged. */}
            <div className="flex min-w-0 flex-1 flex-row items-center gap-1 overflow-x-auto py-2 pl-2 pr-8 [scroll-padding-inline:0.5rem_2.75rem] [scrollbar-width:thin] [scrollbar-color:rgba(161,161,170,0.35)_transparent] [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] lg:contents">
              <div className="hidden lg:mb-5 lg:block lg:px-3">
                <p className="font-[family-name:var(--font-jetbrains-mono)] text-[0.6rem] uppercase tracking-[0.45em] text-purple-200/70">
                  <Trans>Conversion Lab</Trans>
                </p>
                <h1 className="mt-1.5 text-xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-violet-200 via-purple-100 to-indigo-200 drop-shadow-[0_0_20px_rgba(139,92,246,0.45)]">
                  <Trans>Round Converter</Trans>
                </h1>
              </div>

              {sourceSections.map((section, index) => {
                const active = section.id === activeSectionId;
                return (
                  <button
                    key={section.id}
                    type="button"
                    data-controller-focus-id={`converter-sidebar-${section.id}`}
                    {...(isDesktopLayout
                      ? {
                          "data-controller-down":
                            index < sourceSections.length - 1
                              ? `converter-sidebar-${sourceSections[index + 1].id}`
                              : undefined,
                          "data-controller-up":
                            index > 0
                              ? `converter-sidebar-${sourceSections[index - 1].id}`
                              : undefined,
                        }
                      : {
                          // Horizontal strip below lg: left/right walk the tabs, Down goes to content.
                          "data-controller-left":
                            index > 0
                              ? `converter-sidebar-${sourceSections[index - 1].id}`
                              : "converter-back-compact",
                          "data-controller-right":
                            index < sourceSections.length - 1
                              ? `converter-sidebar-${sourceSections[index + 1].id}`
                              : undefined,
                        })}
                    onMouseEnter={playHoverSound}
                    onFocus={playHoverSound}
                    onClick={() => {
                      playSelectSound();
                      if (section.id !== activeSectionId) state.resetSourceSelection();
                      setActiveSectionId(section.id);
                    }}
                    className={`settings-sidebar-item whitespace-nowrap ${active ? "is-active" : ""}`}
                  >
                    <span className="settings-sidebar-icon">{section.icon}</span>
                    <span>{section.title}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden lg:mt-auto lg:block lg:px-1 lg:pt-4">
              <MenuButton
                label={t`← Back`}
                controllerFocusId="converter-back"
                onHover={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  goBack();
                }}
              />
            </div>
          </nav>

          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 lg:px-10 lg:py-8">
            <main className="parallax-ui-none mx-auto flex w-full max-w-4xl flex-col gap-5">
              <header className="settings-panel-enter mb-1" key={`header-${activeSection.id}`}>
                <h2 className="text-2xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-violet-200 via-purple-100 to-indigo-200 drop-shadow-[0_0_20px_rgba(139,92,246,0.4)] sm:text-3xl">
                  {activeSection.title}
                </h2>
                <p className="mt-1.5 text-sm text-zinc-400">{activeSection.description}</p>
              </header>

              <div className="settings-panel-enter" key={`content-${activeSection.id}`}>
                <ConverterSourcePicker
                  section={activeSectionId}
                  localFunscriptUri={state.funscriptUri}
                  onSelectRound={(roundId) => void state.selectRoundAndEdit(roundId)}
                  onSelectHero={(heroId) => void state.selectHeroAndEdit(heroId)}
                  onSelectLocalVideo={() => void state.selectLocalAndEdit()}
                  onSelectLocalFunscript={() => void state.attachLocalFunscript()}
                  onSelectWebsiteSource={(videoUri, funscriptUri) =>
                    void state.selectWebsiteAndEdit(videoUri, funscriptUri)
                  }
                  onSearchEroScripts={() => setEroScriptsDialogMode("source")}
                  minimumVideoLengthMinutes={minimumVideoLengthMinutes}
                  onMinimumVideoLengthChange={updateMinimumVideoLength}
                  selectionError={state.error}
                />
              </div>
            </main>
          </div>
        </div>
        <AnimatePresence>
          {state.step === "caching" && state.cachingUrl && (
            <ConverterCachingOverlay
              url={state.cachingUrl}
              progress={state.cachingProgress}
              error={state.cachingError}
              onCancel={state.cancelCaching}
              onRetry={state.retryCaching}
            />
          )}
        </AnimatePresence>
        <EroScriptsFunscriptSearchDialog
          open={eroscriptsDialogMode === "source"}
          initialQuery={heroName || ""}
          onClose={() => setEroScriptsDialogMode(null)}
          onInstallRound={async (input) => {
            await state.selectWebsiteAndEdit(input.videoUri, input.funscriptUri);
            setEroScriptsDialogMode(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen overflow-hidden">
      <AnimatedBackground />

      <div className="relative z-10 h-screen overflow-y-auto px-4 py-8 sm:px-8">
        <main className="parallax-ui-none mx-auto flex w-full max-w-7xl flex-col gap-6 pb-6">
          <ConverterHeader
            {...pickConverterHeaderProps(state)}
            onGoToSelect={() => state.goToSelectStep()}
            onAttachFunscript={() => void state.attachLocalFunscript()}
            onSearchEroScripts={() => setEroScriptsDialogMode("attach")}
            onConvertFunscriptToHardMode={() => void state.convertAttachedFunscriptToHardMode()}
            onLoadPreviousUnconverted={() =>
              void state.loadPreviousUnconvertedRound({ focusTargetInput: true })
            }
            onLoadNextUnconverted={() =>
              void state.loadNextUnconvertedRound({ focusTargetInput: true })
            }
            onShowHotkeys={state.showHotkeysOverlay}
            onHideHotkeys={state.hideHotkeysOverlay}
          />

          <section className="animate-entrance">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
              <div className="lg:col-span-3 space-y-4">
                <VideoPreview {...pickVideoPreviewProps(state)} />
                <Timeline {...pickTimelineProps(state)} />
              </div>

              <div className="lg:col-span-2">
                <div className="rounded-2xl border border-purple-400/25 bg-zinc-950/55 backdrop-blur-xl overflow-hidden">
                  <div className="flex border-b border-zinc-700/50">
                    <button
                      type="button"
                      onClick={() => {}}
                      className="flex-1 px-4 py-2.5 text-sm font-medium border-b-2 border-violet-400 text-violet-100"
                    >
                      <Trans>Segments</Trans>{" "}
                      {state.sortedSegments.length > 0 && (
                        <span className="ml-1 text-xs text-violet-300">
                          ({state.sortedSegments.length})
                        </span>
                      )}
                    </button>
                  </div>
                  <div className="p-4 space-y-4">
                    <SegmentList {...pickSegmentListProps(state)} />
                    <div className="border-t border-zinc-700/50 pt-4">
                      <HeroPanel {...pickHeroPanelProps(state)} />
                    </div>
                    <div className="border-t border-zinc-700/50 pt-4">
                      <AutoDetectionPanel {...pickAutoDetectionPanelProps(state)} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <StatusBar message={state.message} error={state.error} />
          <HotkeyOverlay visible={state.showHotkeys} />

          <EroScriptsFunscriptSearchDialog
            open={eroscriptsDialogMode === "attach"}
            initialQuery={state.heroName.trim() || state.selectedSourceInfo?.name || heroName || ""}
            currentFunscriptUri={state.funscriptUri}
            onClose={() => setEroScriptsDialogMode(null)}
            onAttachFunscript={(result) => {
              state.attachEroScriptsFunscript(result.funscriptUri);
            }}
          />

          <div className="mx-auto grid w-full max-w-md grid-cols-1 gap-2 pb-6">
            <MenuButton
              label={t`Back to Main Menu`}
              onHover={playHoverSound}
              onClick={() => {
                playSelectSound();
                navigate({ to: "/" });
              }}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
