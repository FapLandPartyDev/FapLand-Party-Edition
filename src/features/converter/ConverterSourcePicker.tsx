import React, { useEffect, useMemo, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { db, type InstalledRound } from "../../services/db";
import { trpc } from "../../services/trpc";
import { playHoverSound, playSelectSound } from "../../utils/audio";
import {
  DEFAULT_INSTALL_WEB_FUNSCRIPT_URL_ENABLED,
  INSTALL_WEB_FUNSCRIPT_URL_ENABLED_KEY,
  normalizeInstallWebFunscriptUrlEnabled,
} from "../../constants/experimentalFeatures";
import { ConverterSelectionCard } from "./ConverterSelectionCard";
import { pickConverterVideoResource } from "./sourceResource";
import { getRoundVideoDurationMs, MAXIMUM_VIDEO_LENGTH_FILTER_MINUTES } from "./sourceFilter";
import { SourceFilterControls } from "./SourceFilters";
import {
  defaultFilters,
  roundIndex,
  searchIndex,
  searchSources,
  type SourceFilters,
  type SearchIndex,
} from "./sourceSearch";
import { MassTrimHeroesDialog } from "./MassTrimHeroesDialog";

type SourceSection = "round" | "hero" | "file" | "url";

type HeroSummary = {
  index: SearchIndex;
  id: string;
  name: string;
  author: string | null;
  description: string | null;
  roundCount: number;
  totalDurationMs: number;
};

type ConverterSourcePickerProps = {
  filters?: SourceFilters;
  onFiltersChange?: (filters: SourceFilters) => void;
  heroQuery?: string;
  onHeroQueryChange?: (value: string) => void;
  section: SourceSection;
  localFunscriptUri: string | null;
  onSelectRound: (roundId: string) => void;
  onSelectHero: (heroId: string) => void;
  onSelectLocalVideo: () => void;
  onSelectLocalFunscript: () => void;
  onSelectWebsiteSource: (videoUri: string, funscriptUri: string | null) => void;
  onSearchEroScripts?: () => void;
  minimumVideoLengthMinutes: number;
  onMinimumVideoLengthChange: (minutes: number) => void;
  /** Why the last source selection was rejected; shown inside the sticky search area. */
  selectionError?: string | null;
};

const GRID_COLUMN_QUERIES: Array<[query: string, columns: number]> = [
  ["(min-width: 64rem)", 3], // lg:grid-cols-3
  ["(min-width: 40rem)", 2], // sm:grid-cols-2
];

function readGridColumns(): number {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return 1;
  for (const [query, columns] of GRID_COLUMN_QUERIES) {
    if (window.matchMedia(query).matches) return columns;
  }
  return 1;
}

/** Column count of the responsive card grid (mirrors its Tailwind breakpoints). */
function useGridColumns(): number {
  const [columns, setColumns] = useState(readGridColumns);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const update = () => setColumns(readGridColumns());
    const lists = GRID_COLUMN_QUERIES.map(([query]) => window.matchMedia(query));
    lists.forEach((list) => list.addEventListener?.("change", update));
    return () => lists.forEach((list) => list.removeEventListener?.("change", update));
  }, []);
  return columns;
}

function ConverterSourcePickerSkeleton({
  section,
}: {
  section: Extract<SourceSection, "round" | "hero">;
}) {
  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      aria-label={section === "round" ? "Loading rounds" : "Loading heroes"}
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={`converter-source-skeleton:${section}:${index}`}
          className="rounded-2xl border border-purple-400/25 bg-zinc-950/55 p-4 backdrop-blur-xl"
          aria-hidden="true"
        >
          {section === "round" ? (
            <div className="-m-4 mb-4 aspect-video animate-pulse rounded-t-2xl border-b border-purple-400/20 bg-zinc-800/70" />
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-5 w-3/4 animate-pulse rounded bg-violet-300/15" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-zinc-300/10" />
            </div>
            {section === "round" ? (
              <div className="h-5 w-16 animate-pulse rounded-full bg-violet-300/15" />
            ) : null}
          </div>
          <div className="mt-4 space-y-2">
            <div className="h-3 w-full animate-pulse rounded bg-zinc-300/10" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-zinc-300/10" />
          </div>
          <div className="mt-5 flex gap-2">
            <div className="h-5 w-16 animate-pulse rounded-md bg-zinc-300/10" />
            <div className="h-5 w-20 animate-pulse rounded-md bg-zinc-300/10" />
          </div>
        </div>
      ))}
    </div>
  );
}

function normalizeHttpUrl(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (!(parsed.protocol === "http:" || parsed.protocol === "https:")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getUriFilename(uri: string): string {
  try {
    const parsed = new URL(uri);
    const decodedPath = decodeURIComponent(parsed.pathname);
    const filename = decodedPath.split(/[/\\]/).filter(Boolean).pop();
    return filename ?? uri;
  } catch {
    return uri.split(/[/\\]/).pop() ?? uri;
  }
}

export const ConverterSourcePicker: React.FC<ConverterSourcePickerProps> = React.memo(
  ({
    section,
    localFunscriptUri,
    onSelectRound,
    onSelectHero,
    onSelectLocalVideo,
    onSelectLocalFunscript,
    onSelectWebsiteSource,
    onSearchEroScripts,
    minimumVideoLengthMinutes,
    onMinimumVideoLengthChange,
    filters: externalFilters,
    onFiltersChange,
    heroQuery,
    onHeroQueryChange,
    selectionError = null,
  }) => {
    const { t } = useLingui();
    const [rounds, setRounds] = useState<InstalledRound[]>([]);
    const [heroes, setHeroes] = useState<HeroSummary[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [localFilters, setLocalFilters] = useState(defaultFilters);
    const [localHero, setLocalHero] = useState("");
    const filters = externalFilters ?? localFilters;
    const setFilters = onFiltersChange ?? setLocalFilters;
    const heroSearch = heroQuery ?? localHero;
    const searchQuery = section === "round" ? filters.query : heroSearch;
    const setSearchQuery = (query: string) =>
      section === "round"
        ? setFilters({ ...filters, query })
        : (onHeroQueryChange ?? setLocalHero)(query);
    const input = React.useRef<HTMLInputElement>(null);
    const results = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
      const scroller = input.current?.closest("[data-source-scroll]");
      if (scroller) scroller.scrollTop = 0;
    }, [searchQuery, filters, minimumVideoLengthMinutes, section]);
    const [limit, setLimit] = useState(60);
    useEffect(() => {
      function focus(e: KeyboardEvent) {
        if (
          !input.current ||
          e.defaultPrevented ||
          e.isComposing ||
          e.altKey ||
          e.shiftKey ||
          !(e.ctrlKey || e.metaKey) ||
          e.key.toLowerCase() !== "f" ||
          document.querySelector('dialog[open],[aria-modal="true"]')
        )
          return;
        e.preventDefault();
        input.current.focus();
        input.current.select();
      }
      window.addEventListener("keydown", focus);
      return () => window.removeEventListener("keydown", focus);
    }, []);
    const [websiteVideoUrl, setWebsiteVideoUrl] = useState("");
    const [websiteFunscriptUrl, setWebsiteFunscriptUrl] = useState("");
    const [websiteFunscriptFileUri, setWebsiteFunscriptFileUri] = useState<string | null>(null);
    const [websiteFunscriptFileLabel, setWebsiteFunscriptFileLabel] = useState<string | null>(null);
    const [websitePickerError, setWebsitePickerError] = useState<string | null>(null);
    const [installWebFunscriptUrlEnabled, setInstallWebFunscriptUrlEnabled] = useState(
      DEFAULT_INSTALL_WEB_FUNSCRIPT_URL_ENABLED
    );
    const [massTrimOpen, setMassTrimOpen] = useState(false);
    const [dataVersion, setDataVersion] = useState(0);

    useEffect(() => {
      let mounted = true;

      const loadData = async () => {
        setIsLoading(true);
        try {
          const [allRounds, allHeroes, rawInstallWebFunscriptUrlEnabled] = await Promise.all([
            db.round.findInstalled(true),
            db.hero.findMany(),
            trpc.store.get.query({ key: INSTALL_WEB_FUNSCRIPT_URL_ENABLED_KEY }),
          ]);

          if (!mounted) return;

          setInstallWebFunscriptUrlEnabled(
            normalizeInstallWebFunscriptUrlEnabled(rawInstallWebFunscriptUrlEnabled)
          );

          const standaloneRounds = allRounds.filter(
            (round) => !round.heroId && pickConverterVideoResource(round.resources) !== null
          );
          setRounds(standaloneRounds);

          const groups = new Map<string, InstalledRound[]>();
          for (const row of allRounds) {
            if (!row.heroId || !pickConverterVideoResource(row.resources)) continue;
            const group = groups.get(row.heroId) ?? [];
            group.push(row);
            groups.set(row.heroId, group);
          }
          const heroSummaries: HeroSummary[] = allHeroes
            .map((hero) => {
              const heroRounds = groups.get(hero.id) ?? [];
              const totalDurationMs = heroRounds.reduce(
                (sum, round) => sum + (round.endTime ?? 0) - (round.startTime ?? 0),
                0
              );
              return {
                id: hero.id,
                name: hero.name,
                author: hero.author ?? null,
                description: hero.description ?? null,
                index: searchIndex(
                  hero.name,
                  hero.author,
                  hero.description,
                  heroRounds.map((row) => row.name).join(" ")
                ),
                roundCount: heroRounds.length,
                totalDurationMs,
              };
            })
            .filter((hero) => hero.roundCount > 0)
            .sort((a, b) => a.name.localeCompare(b.name));

          setHeroes(heroSummaries);
        } catch (error) {
          console.error("Failed to load converter source data", error);
        } finally {
          if (mounted) setIsLoading(false);
        }
      };

      void loadData();

      return () => {
        mounted = false;
      };
    }, [dataVersion]);

    const indexedRounds = useMemo(
      () =>
        rounds.map((row) => {
          const resource = pickConverterVideoResource(row.resources);
          return {
            id: row.id,
            row,
            createdAt: row.createdAt,
            videoDurationMs: getRoundVideoDurationMs(row),
            funscriptUri: resource?.funscriptUri,
            index: roundIndex(
              row.name,
              row.author,
              row.description,
              resource?.videoUri,
              resource?.funscriptUri,
              row.type
            ),
          };
        }),
      [rounds]
    );
    const filteredRounds = useMemo(
      () =>
        searchSources(indexedRounds, filters, minimumVideoLengthMinutes).map((item) => item.row),
      [indexedRounds, filters, minimumVideoLengthMinutes]
    );

    // Keep each grid row uniform: if any card in a row has a thumbnail, the
    // thumbnail-less cards in that row get a 16:9 placeholder instead of a strip.
    const gridColumns = useGridColumns();
    const posterRows = useMemo(() => {
      const rows = new Set<number>();
      filteredRounds.forEach((round, index) => {
        if (round.previewImage) rows.add(Math.floor(index / gridColumns));
      });
      return rows;
    }, [filteredRounds, gridColumns]);

    const filteredHeroes = useMemo(
      () => searchSources(heroes, { ...defaultFilters, query: heroSearch }),
      [heroes, heroSearch]
    );
    const resultCount = section === "round" ? filteredRounds.length : filteredHeroes.length;

    const selectionErrorAlert = selectionError ? (
      <div
        role="alert"
        className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100 sm:col-span-full"
      >
        {selectionError}
      </div>
    ) : null;

    if (section === "file") {
      return (
        <div className="space-y-4">
          {selectionErrorAlert}
          <div className="rounded-2xl border border-purple-400/25 bg-zinc-950/55 p-5 backdrop-blur-xl">
            <h3 className="text-lg font-bold text-violet-100">
              <Trans>Local Video File</Trans>
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              <Trans>Select a video file from your computer to convert into rounds.</Trans>
            </p>
            <button
              type="button"
              onMouseEnter={playHoverSound}
              onClick={() => {
                playSelectSound();
                onSelectLocalVideo();
              }}
              className="mt-4 rounded-xl border border-violet-300/60 bg-violet-500/30 px-5 py-3 text-sm font-semibold text-violet-100 transition-all duration-200 hover:border-violet-200/80 hover:bg-violet-500/45"
            >
              <Trans>Select Video File</Trans>
            </button>
          </div>

          <div className="rounded-2xl border border-cyan-400/25 bg-zinc-950/55 p-5 backdrop-blur-xl">
            <h3 className="text-lg font-bold text-cyan-100">
              <Trans>Attach Funscript (Optional)</Trans>
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              <Trans>Attach a funscript file for auto-detection of round boundaries.</Trans>
            </p>
            <button
              type="button"
              onMouseEnter={playHoverSound}
              onClick={() => {
                playSelectSound();
                onSelectLocalFunscript();
              }}
              className="mt-4 rounded-xl border border-cyan-300/60 bg-cyan-500/30 px-5 py-3 text-sm font-semibold text-cyan-100 transition-all duration-200 hover:border-cyan-200/80 hover:bg-cyan-500/45"
            >
              {localFunscriptUri ? (
                <Trans>Replace Funscript</Trans>
              ) : (
                <Trans>Select Funscript File</Trans>
              )}
            </button>
            {localFunscriptUri ? (
              <div className="mt-3 rounded-xl border border-cyan-300/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
                {t`Local funscript attached: ${getUriFilename(localFunscriptUri)}`}
              </div>
            ) : null}
          </div>
        </div>
      );
    }

    if (section === "url") {
      return (
        <div className="space-y-4">
          {selectionErrorAlert}
          <div className="rounded-2xl border border-violet-400/25 bg-zinc-950/55 p-5 backdrop-blur-xl">
            <h3 className="text-lg font-bold text-violet-100">
              <Trans>Website Video URL</Trans>
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              <Trans>
                Paste a supported website video URL and jump straight into the converter. The app
                will cache the video first, then you can start editing.
              </Trans>
            </p>

            <div className="mt-4 space-y-3">
              <label className="block" htmlFor="converter-website-video-url">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">
                  <Trans>Video URL</Trans>
                </span>
                <input
                  id="converter-website-video-url"
                  type="url"
                  aria-label={t`Video URL`}
                  value={websiteVideoUrl}
                  onChange={(event) => {
                    setWebsiteVideoUrl(event.target.value);
                    setWebsitePickerError(null);
                  }}
                  placeholder="https://www.pornhub.com/view_video.php?viewkey=..."
                  className="w-full rounded-xl border border-violet-300/30 bg-black/45 px-4 py-3 text-sm text-zinc-100 outline-none transition-colors focus:border-violet-200/75"
                />
              </label>

              {installWebFunscriptUrlEnabled && (
                <label className="block" htmlFor="converter-website-funscript-url">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">
                    <Trans>Funscript URL</Trans>
                  </span>
                  <input
                    id="converter-website-funscript-url"
                    type="url"
                    aria-label={t`Funscript URL`}
                    value={websiteFunscriptUrl}
                    onChange={(event) => {
                      setWebsiteFunscriptUrl(event.target.value);
                      setWebsiteFunscriptFileUri(null);
                      setWebsiteFunscriptFileLabel(null);
                      setWebsitePickerError(null);
                    }}
                    placeholder={t`Optional: https://example.com/video.funscript`}
                    className="w-full rounded-xl border border-cyan-300/30 bg-black/45 px-4 py-3 text-sm text-zinc-100 outline-none transition-colors focus:border-cyan-200/75"
                  />
                </label>
              )}
            </div>

            {websitePickerError ? (
              <div className="mt-3 rounded-xl border border-rose-300/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
                {websitePickerError}
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  void window.electronAPI.dialog.selectConverterFunscriptFile().then((filePath) => {
                    if (!filePath) return;
                    const converted = window.electronAPI.file.convertFileSrc(filePath);
                    setWebsiteFunscriptFileUri(converted);
                    setWebsiteFunscriptFileLabel(filePath.split(/[/\\]/).pop() ?? filePath);
                    setWebsiteFunscriptUrl("");
                    setWebsitePickerError(null);
                  });
                }}
                className="rounded-xl border border-cyan-300/60 bg-cyan-500/25 px-5 py-3 text-sm font-semibold text-cyan-100 transition-all duration-200 hover:border-cyan-200/80 hover:bg-cyan-500/40"
              >
                <Trans>Select Local Funscript</Trans>
              </button>
              {onSearchEroScripts ? (
                <button
                  type="button"
                  onMouseEnter={playHoverSound}
                  onClick={() => {
                    playSelectSound();
                    onSearchEroScripts();
                  }}
                  className="rounded-xl border border-emerald-300/60 bg-emerald-500/25 px-5 py-3 text-sm font-semibold text-emerald-100 transition-all duration-200 hover:border-emerald-200/80 hover:bg-emerald-500/40"
                >
                  <Trans>Search EroScripts</Trans>
                </button>
              ) : null}
              <button
                type="button"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  const normalizedVideoUrl = normalizeHttpUrl(websiteVideoUrl);
                  if (!normalizedVideoUrl) {
                    setWebsitePickerError(t`Enter a valid http(s) video URL.`);
                    return;
                  }

                  const trimmedFunscriptUrl = websiteFunscriptUrl.trim();
                  const normalizedFunscriptUrl =
                    trimmedFunscriptUrl.length > 0 ? normalizeHttpUrl(trimmedFunscriptUrl) : null;
                  if (trimmedFunscriptUrl.length > 0 && !normalizedFunscriptUrl) {
                    setWebsitePickerError(t`Funscript URL must also be a valid http(s) URL.`);
                    return;
                  }

                  setWebsitePickerError(null);
                  onSelectWebsiteSource(
                    normalizedVideoUrl,
                    websiteFunscriptFileUri ?? normalizedFunscriptUrl
                  );
                }}
                className="rounded-xl border border-violet-300/60 bg-violet-500/30 px-5 py-3 text-sm font-semibold text-violet-100 transition-all duration-200 hover:border-violet-200/80 hover:bg-violet-500/45"
              >
                <Trans>Use Website Source</Trans>
              </button>
            </div>

            {websiteFunscriptFileLabel ? (
              <div className="mt-3 rounded-xl border border-cyan-300/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
                {t`Local funscript attached: ${websiteFunscriptFileLabel}`}
              </div>
            ) : null}

            <div className="mt-4 rounded-xl border border-zinc-700/70 bg-black/30 px-4 py-3 text-xs text-zinc-400">
              <Trans>
                Supported in practice through yt-dlp-backed playback. Paste sites like Pornhub,
                XVideos, or xHamster here, then add segments the same way as any other source.
              </Trans>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {/* Sticky wrapper: on narrow layouts an opaque band with a little padding so
            cards don't show above/beside the pinned bar; on desktop it's transparent. */}
        <div className="sticky -top-6 z-20 -mx-4 bg-zinc-950 px-4 pb-3 pt-3 sm:-mx-8 sm:px-8 lg:-top-8 lg:mx-0 lg:bg-transparent lg:px-0 lg:pb-0 lg:pt-0">
          <div
            className={`grid gap-3 rounded-2xl border border-purple-400/20 bg-zinc-950/85 p-3 shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md ${
              section === "round"
                ? "sm:grid-cols-[minmax(0,1fr)_16rem]"
                : "sm:grid-cols-[minmax(0,1fr)_auto]"
            }`}
          >
            {selectionErrorAlert}
            <input
              ref={input}
              type="search"
              aria-label={section === "round" ? "Find standalone rounds" : "Find heroes"}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "ArrowDown" && resultCount) {
                  e.preventDefault();
                  results.current?.querySelector<HTMLElement>('[role="button"]')?.focus();
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSearchQuery("");
                }
                if (e.key === "Enter" && !e.repeat && !isLoading && resultCount) {
                  e.preventDefault();
                  if (section === "round") onSelectRound(filteredRounds[0].id);
                  else onSelectHero(filteredHeroes[0].id);
                }
              }}
              value={searchQuery}
              onChange={(e) => {
                setLimit(60);
                setSearchQuery(e.target.value);
              }}
              placeholder={
                section === "round"
                  ? "Search rounds, authors or filenames…"
                  : "Search heroes, authors or round names…"
              }
              className="w-full rounded-xl border border-zinc-700/80 bg-black/40 px-4 py-2 text-sm text-zinc-100 outline-none transition-colors focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
            />
            {section === "round" ? (
              <div className="rounded-xl border border-zinc-700/80 bg-black/40 px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <label
                    htmlFor="converter-minimum-video-length"
                    className="font-medium text-zinc-400"
                  >
                    <Trans>Minimum length</Trans>
                  </label>
                  <span className="tabular-nums text-violet-200">
                    {minimumVideoLengthMinutes > 0 ? (
                      t`${minimumVideoLengthMinutes} min`
                    ) : (
                      <Trans>Any length</Trans>
                    )}
                  </span>
                </div>
                <input
                  id="converter-minimum-video-length"
                  aria-label={t`Minimum video length in minutes`}
                  type="range"
                  min="0"
                  max={MAXIMUM_VIDEO_LENGTH_FILTER_MINUTES}
                  step="1"
                  value={minimumVideoLengthMinutes}
                  onChange={(event) =>
                    onMinimumVideoLengthChange(event.currentTarget.valueAsNumber)
                  }
                  className="h-2 w-full cursor-pointer accent-violet-500"
                />
              </div>
            ) : (
              <button
                type="button"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  playSelectSound();
                  setMassTrimOpen(true);
                }}
                disabled={heroes.length === 0}
                className="rounded-xl border border-amber-300/60 bg-amber-500/20 px-4 py-2 text-sm font-semibold text-amber-100 hover:bg-amber-500/35 disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-500"
              >
                <Trans>Mass Trim Heroes</Trans>
              </button>
            )}
            <div className="col-span-full flex items-center justify-between gap-2">
              {section === "round" ? (
                <SourceFilterControls
                  filters={filters}
                  change={setFilters}
                  minimum={minimumVideoLengthMinutes}
                  count={resultCount}
                  total={rounds.length}
                  reset={() => {
                    setFilters(defaultFilters);
                    onMinimumVideoLengthChange(0);
                    input.current?.focus();
                  }}
                />
              ) : (
                <span className="text-xs text-zinc-400" role="status">
                  {resultCount} of {heroes.length} heroes
                </span>
              )}
              <span className="hidden text-xs text-zinc-400 xl:block">
                Ctrl/Cmd + F to find · Enter opens first
              </span>
            </div>
          </div>
        </div>

        {isLoading ? (
          <ConverterSourcePickerSkeleton section={section} />
        ) : section === "round" ? (
          filteredRounds.length === 0 ? (
            <div className="rounded-2xl border border-zinc-700/50 bg-black/20 p-8 text-center">
              <p className="text-sm text-zinc-400">
                {searchQuery.trim() || filters.script !== "all" || minimumVideoLengthMinutes > 0
                  ? t`No rounds match your filters.`
                  : t`No standalone rounds available. Install some rounds first.`}
              </p>
            </div>
          ) : (
            <div ref={results} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRounds.slice(0, limit).map((round, index) => {
                const resource = pickConverterVideoResource(round.resources);
                const durationMs = getRoundVideoDurationMs(round);
                return (
                  <ConverterSelectionCard
                    key={round.id}
                    kind="round"
                    name={round.name}
                    author={round.author}
                    description={round.description}
                    type={round.type}
                    bpm={round.bpm}
                    durationMs={durationMs}
                    hasFunscript={Boolean(resource?.funscriptUri)}
                    previewImage={round.previewImage}
                    posterLayout={posterRows.has(Math.floor(index / gridColumns))}
                    previewVideoUri={resource?.videoUri ?? null}
                    previewStartTimeMs={round.startTime}
                    previewEndTimeMs={round.endTime}
                    onClick={() => onSelectRound(round.id)}
                  />
                );
              })}
            </div>
          )
        ) : filteredHeroes.length === 0 ? (
          <div className="rounded-2xl border border-zinc-700/50 bg-black/20 p-8 text-center">
            <p className="text-sm text-zinc-400">
              {searchQuery.trim()
                ? t`No heroes match your search.`
                : t`No heroes with rounds available. Create a hero first.`}
            </p>
          </div>
        ) : (
          <div ref={results} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredHeroes.slice(0, limit).map((hero) => (
              <ConverterSelectionCard
                key={hero.id}
                kind="hero"
                name={hero.name}
                author={hero.author}
                description={hero.description}
                roundCount={hero.roundCount}
                durationMs={hero.totalDurationMs}
                onClick={() => onSelectHero(hero.id)}
              />
            ))}
          </div>
        )}
        {!isLoading && resultCount > limit && (
          <button
            className="rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm text-white hover:bg-zinc-800"
            onClick={() => setLimit((n) => n + 60)}
          >
            Show more · {resultCount - limit} remaining
          </button>
        )}
        {massTrimOpen ? (
          <MassTrimHeroesDialog
            open
            heroes={heroes}
            onClose={() => setMassTrimOpen(false)}
            onCompleted={() => setDataVersion((version) => version + 1)}
          />
        ) : null}
      </div>
    );
  }
);

ConverterSourcePicker.displayName = "ConverterSourcePicker";
