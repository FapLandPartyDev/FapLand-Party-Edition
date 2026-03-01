import { PrimeTagFilter, PrimeBadges } from "../prime-tags/PrimeTags";
import { matchesPrimeTag } from "../prime-tags/primeTagModel";
import { useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { arrayMove } from "@dnd-kit/sortable";
import {
  drawSourcePlan,
  type getHeroSources,
  type HeroSource,
  type SourcePlan,
} from "../../game/heroSources";
import { toPortableRoundRefFromRound } from "../../game/playlistResolution";

type Props = {
  tags: string[];
  catalog: ReturnType<typeof getHeroSources>;
  plan: SourcePlan;
  sources: HeroSource[];
  capacity: number;
  onChange: (sources: HeroSource[]) => void;
};

const LEVELS = [1, 2, 3, 4, 5] as const;

/** Difficulty palette: calm → intense. */
const LEVEL_TONE: Record<number, { fill: string; text: string; ring: string }> = {
  1: { fill: "bg-emerald-400", text: "text-emerald-300", ring: "ring-emerald-400/40" },
  2: { fill: "bg-lime-400", text: "text-lime-300", ring: "ring-lime-400/40" },
  3: { fill: "bg-amber-400", text: "text-amber-300", ring: "ring-amber-400/40" },
  4: { fill: "bg-orange-400", text: "text-orange-300", ring: "ring-orange-400/40" },
  5: { fill: "bg-rose-400", text: "text-rose-300", ring: "ring-rose-400/40" },
};

/* ------------------------------------------------------------------ icons */

function Icon({ children, className = "h-4 w-4" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}
const GripIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <circle cx="9" cy="6" r="1" />
    <circle cx="15" cy="6" r="1" />
    <circle cx="9" cy="12" r="1" />
    <circle cx="15" cy="12" r="1" />
    <circle cx="9" cy="18" r="1" />
    <circle cx="15" cy="18" r="1" />
  </Icon>
);
const PlusIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
const SearchIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Icon>
);
const ChevronUp = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="m18 15-6-6-6 6" />
  </Icon>
);
const ChevronDown = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);
const CloseIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Icon>
);
const PinIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M12 17v5" />
    <path d="M9 10.76V6h6v4.76a2 2 0 0 0 1.11 1.79l1.78.9A2 2 0 0 1 19 15.24V17H5v-1.76a2 2 0 0 1 1.11-1.79l1.78-.9A2 2 0 0 0 9 10.76Z" />
    <path d="M8 2h8" />
  </Icon>
);
const LayersIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="m12 2 9 5-9 5-9-5 9-5Z" />
    <path d="m3 12 9 5 9-5" />
    <path d="m3 17 9 5 9-5" />
  </Icon>
);
const FilterIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5Z" />
  </Icon>
);
const DiceIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <circle cx="8.5" cy="8.5" r="1" fill="currentColor" />
    <circle cx="15.5" cy="15.5" r="1" fill="currentColor" />
    <circle cx="12" cy="12" r="1" fill="currentColor" />
  </Icon>
);
const AlertIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M12 9v4M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
  </Icon>
);
const DropIcon = (p: { className?: string }) => (
  <Icon {...p}>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </Icon>
);

/* --------------------------------------------------------------- helpers */

const iconButton =
  "inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60 disabled:pointer-events-none disabled:opacity-25";

function DifficultyBadge({ level }: { level: number | null | undefined }) {
  const tone = LEVEL_TONE[level ?? 0];
  return (
    <span
      className={`inline-flex h-5 min-w-[1.75rem] shrink-0 items-center justify-center rounded-md bg-black/40 px-1 text-[10px] font-bold tabular-nums ring-1 ${tone?.text ?? "text-zinc-400"} ${tone?.ring ?? "ring-white/10"}`}
    >
      D{level ?? "?"}
    </span>
  );
}

/** Tiny histogram of how many rounds a hero has at each difficulty. */
function DifficultySpread({ counts }: { counts: number[] }) {
  const max = Math.max(1, ...counts);
  return (
    <span className="flex h-4 items-end gap-[2px]" aria-hidden="true">
      {LEVELS.map((level, i) => (
        <span
          key={level}
          className={`w-1.5 rounded-sm ${counts[i] ? LEVEL_TONE[level].fill : "bg-white/10"}`}
          style={{ height: `${counts[i] ? 30 + (counts[i] / max) * 70 : 18}%` }}
        />
      ))}
    </span>
  );
}

/* ------------------------------------------------------------- component */

export function HeroSourceBuilder({ tags, catalog, plan, sources, capacity, onChange }: Props) {
  const { t } = useLingui();
  const [preview, setPreview] = useState<{
    plan: SourcePlan;
    picks: Array<{ name: string; difficulty: number | null } | null>;
  }>();
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<HeroSource | number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [primeTags, setPrimeTags] = useState<string[]>([]);
  const visible = catalog.groups
    .map((group) => ({
      ...group,
      rounds: primeTags.length
        ? group.rounds.filter((round) => primeTags.some((key) => matchesPrimeTag(round, key)))
        : group.rounds,
      total: group.rounds.length,
    }))
    .filter(
      (group) =>
        group.rounds.length > 0 &&
        (
          group.heroName +
          " " +
          (group.heroAuthor ?? "") +
          " " +
          group.rounds.map((round) => round.name).join(" ")
        )
          .toLowerCase()
          .includes(query.trim().toLowerCase())
    );
  const full = sources.length >= capacity;
  const valid =
    sources.length > 0 &&
    sources.length <= capacity &&
    plan.every((stage) => stage.ids.length) &&
    sources.every((source) => catalog.selected(source).length);
  const dragging = drag !== null;

  const insert = (source: HeroSource, index: number) => {
    if (sources.length >= capacity) return;
    onChange([...sources.slice(0, index), source, ...sources.slice(index)]);
  };
  const update = (index: number, patch: Partial<HeroSource>) =>
    onChange(sources.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const endDrag = () => {
    setDrag(null);
    setTarget(null);
  };

  return (
    <section className="space-y-4 text-sm text-zinc-200" onDragEnd={endDrag}>
      <p className="text-sm leading-relaxed text-zinc-400">
        <Trans>
          Drag heroes or individual rounds into the run order. Each stage uses all matching rounds
          before repeating. Sources outside its difficulty range are skipped.
        </Trans>
      </p>
      {full && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-300/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-100"
        >
          <AlertIcon className="h-4 w-4 text-amber-300" />
          <Trans>Increase Round Count or remove an entry to make room.</Trans>
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* ------------------------------------------------ Library column */}
        <div className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-zinc-950/40">
          <div className="border-b border-white/5 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-violet-200/70">
                <Trans>Hero library</Trans>
              </span>
              <span className="text-[11px] tabular-nums text-zinc-400">
                {visible.length}/{catalog.groups.length}
              </span>
            </div>
            <label className="relative block">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                aria-label={t`Search sources`}
                placeholder={t`Search sources`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/40 py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-violet-400/50 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </label>
            <PrimeTagFilter options={tags} value={primeTags} onChange={setPrimeTags} />
          </div>

          <div className="max-h-[52vh] min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
            {visible.map(({ heroId, heroName, heroAuthor, rounds, total }) => {
              const source = {
                heroId,
                heroName,
                specific: rounds.length !== total,
                roundRefs: rounds.map(toPortableRoundRefFromRound),
              };
              const counts = LEVELS.map(
                (level) => rounds.filter((round) => round.difficulty === level).length
              );
              return (
                <div
                  key={heroId}
                  className="group/hero overflow-hidden rounded-xl border border-white/5 bg-white/[0.03] transition hover:border-violet-300/25 hover:bg-violet-500/[0.06]"
                >
                  <button
                    type="button"
                    disabled={full}
                    draggable={!full}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/plain", heroName);
                      event.dataTransfer.effectAllowed = "copy";
                      setDrag(source);
                    }}
                    onClick={() => insert(source, sources.length)}
                    aria-label={t`Add source ${heroName}`}
                    title={t`Click to append, or drag into the run order`}
                    className="flex w-full cursor-grab items-center gap-2.5 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400/60 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <GripIcon className="h-4 w-4 text-zinc-600 transition group-hover/hero:text-violet-300" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-zinc-100">{heroName}</span>
                      <PrimeBadges rounds={rounds} />
                      <span className="flex items-center gap-1.5 truncate text-[11px] text-zinc-400">
                        {heroAuthor && <span className="truncate">{heroAuthor}</span>}
                        {heroAuthor && <span aria-hidden="true">·</span>}
                        <span className="shrink-0 tabular-nums">
                          {rounds.length !== total ? (
                            <Trans>
                              {rounds.length} of {total} rounds
                            </Trans>
                          ) : (
                            <Trans>{rounds.length} rounds</Trans>
                          )}
                        </span>
                      </span>
                    </span>
                    <DifficultySpread counts={counts} />
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/15 text-violet-200 ring-1 ring-violet-400/25 transition group-hover/hero:bg-violet-500/30">
                      <PlusIcon className="h-3.5 w-3.5" />
                    </span>
                  </button>
                  <details className="group/pins border-t border-white/5 text-xs">
                    <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-1.5 text-zinc-400 transition hover:text-violet-200 [&::-webkit-details-marker]:hidden">
                      <PinIcon className="h-3 w-3" />
                      <Trans>Add individual rounds</Trans>
                      <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open/pins:rotate-180" />
                    </summary>
                    <div className="space-y-0.5 px-1.5 pb-1.5">
                      {rounds.map((round) => {
                        const pinned = {
                          ...source,
                          specific: true,
                          roundRefs: [toPortableRoundRefFromRound(round)],
                        };
                        return (
                          <button
                            type="button"
                            key={round.id}
                            aria-label={t`Pin round ${round.name}`}
                            className="group/pin flex w-full cursor-grab items-center gap-2 rounded-lg px-2 py-1.5 text-left text-zinc-300 transition hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
                            disabled={full}
                            draggable={!full}
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/plain", round.name);
                              event.dataTransfer.effectAllowed = "copy";
                              setDrag(pinned);
                            }}
                            onClick={() => insert(pinned, sources.length)}
                          >
                            <DifficultyBadge level={round.difficulty} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">{round.name}</span>
                              <PrimeBadges rounds={[round]} />
                            </span>
                            <PinIcon className="h-3.5 w-3.5 text-zinc-600 transition group-hover/pin:text-violet-300" />
                          </button>
                        );
                      })}
                    </div>
                  </details>
                </div>
              );
            })}
            {!visible.length && (
              <p className="px-3 py-8 text-center text-xs text-zinc-400">
                <Trans>No matching sources with rated, random-enabled normal rounds.</Trans>
              </p>
            )}
          </div>
        </div>

        {/* ---------------------------------------------- Run order column */}
        <div className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-zinc-950/40">
          <div className="flex items-center justify-between gap-2 border-b border-white/5 px-3 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-violet-200/70">
              <Trans>Run order</Trans>
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300/25 bg-violet-500/15 px-2.5 py-1 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60 disabled:pointer-events-none disabled:opacity-30"
              disabled={!valid}
              onClick={() => {
                const byId = new Map(
                  sources.flatMap(catalog.selected).map((round) => [round.id, round])
                );
                const draw = drawSourcePlan(plan).previous;
                const picks = Array.from(
                  { length: plan[plan.length - 1].stage.endIndex },
                  () => null as ReturnType<typeof catalog.selected>[number] | null
                );
                let cursor = 0;
                for (const { stage } of plan) {
                  for (let i = stage.startIndex; i <= stage.endIndex; i++)
                    picks[i - 1] = byId.get(draw[cursor++])!;
                }
                setPreview({ plan, picks });
              }}
            >
              <DiceIcon className="h-3.5 w-3.5" />
              <Trans>Preview draw</Trans>
            </button>
          </div>

          {preview?.plan === plan && (
            <div className="border-b border-violet-300/15 bg-violet-500/5 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs text-zinc-300">
                <DiceIcon className="h-3.5 w-3.5 text-violet-300" />
                <Trans>Sample only · A new draw is made when you play.</Trans>
                <button
                  type="button"
                  className={iconButton + " ml-auto"}
                  aria-label={t`Close preview`}
                  onClick={() => setPreview(undefined)}
                >
                  <CloseIcon />
                </button>
              </div>
              <ol className="max-h-52 space-y-1 overflow-y-auto text-xs">
                {preview.picks.map((round, i) => (
                  <li key={i}>
                    {round ? (
                      <div className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-2 py-1">
                        <span className="w-6 shrink-0 text-right tabular-nums text-zinc-400">
                          {i + 1}
                        </span>
                        <DifficultyBadge level={round.difficulty} />
                        <span className="truncate text-zinc-200">{round.name}</span>
                      </div>
                    ) : (
                      <div className="py-1.5 font-semibold text-violet-300">
                        <Trans>Checkpoint {i + 1}</Trans>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div
            className={`max-h-[52vh] min-h-48 flex-1 space-y-1.5 overflow-y-auto p-2 transition ${dragging ? "bg-violet-500/[0.04] ring-1 ring-inset ring-violet-400/30" : ""}`}
            onDragOver={(event) => {
              if (drag === null) return;
              event.preventDefault();
              const row = (event.target as HTMLElement).closest<HTMLElement>("[data-slot]");
              if (!row) return setTarget(sources.length);
              const rect = row.getBoundingClientRect();
              setTarget(
                Number(row.dataset.slot) + (event.clientY > rect.top + rect.height / 2 ? 1 : 0)
              );
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (drag === null) return;
              const index = target ?? sources.length;
              if (typeof drag === "number")
                onChange(arrayMove(sources, drag, index > drag ? index - 1 : index));
              else insert(drag, index);
              endDrag();
            }}
          >
            {sources.map((source, index) => {
              const options = catalog.options(source);
              const selected = catalog.selected(source);
              const matches = selected.length;
              const pinned = source.specific && selected.length === 1;
              const updateSelection = (specific: boolean, chosen: typeof options) =>
                update(index, { specific, roundRefs: chosen.map(toPortableRoundRefFromRound) });
              return (
                <div
                  key={index}
                  data-slot={index}
                  className={`relative rounded-xl border transition ${
                    matches
                      ? "border-white/10 bg-white/[0.04] hover:border-white/15"
                      : "border-rose-400/40 bg-rose-500/[0.06]"
                  } ${drag === index ? "opacity-40" : ""}`}
                >
                  {target === index && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-[5px] left-2 right-2 h-0.5 rounded-full bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.8)]"
                    />
                  )}
                  {target === index + 1 && index === sources.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-[5px] left-2 right-2 h-0.5 rounded-full bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.8)]"
                    />
                  )}

                  {/* Row header */}
                  <div className="flex items-center gap-2 px-2 py-2">
                    <span
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", source.heroName);
                        event.dataTransfer.effectAllowed = "move";
                        setDrag(index);
                      }}
                      title={t`Drag to reorder`}
                      className="flex min-w-0 flex-1 cursor-grab items-center gap-2 active:cursor-grabbing"
                    >
                      <GripIcon className="h-4 w-4 text-zinc-600" />
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-[11px] font-bold tabular-nums text-violet-200">
                        {index + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-zinc-100">
                          {source.heroName}
                          {pinned && (
                            <span className="font-normal text-zinc-400"> · {selected[0].name}</span>
                          )}
                        </span>
                        <PrimeBadges rounds={selected} />
                      </span>
                      <span
                        className={`hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex ${
                          !source.specific
                            ? "bg-white/5 text-zinc-400"
                            : pinned
                              ? "bg-violet-500/15 text-violet-200"
                              : "bg-sky-500/10 text-sky-200"
                        }`}
                      >
                        {!source.specific ? (
                          <>
                            <LayersIcon className="h-3 w-3" />
                            {t`All rounds`}
                          </>
                        ) : pinned ? (
                          <>
                            <PinIcon className="h-3 w-3" />
                            {t`Pinned`}
                          </>
                        ) : (
                          <>
                            <FilterIcon className="h-3 w-3" />
                            {t`${selected.length} of ${options.length}`}
                          </>
                        )}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        className={iconButton}
                        aria-label={t`Move source up`}
                        disabled={!index}
                        onClick={() => onChange(arrayMove(sources, index, index - 1))}
                      >
                        <ChevronUp />
                      </button>
                      <button
                        type="button"
                        className={iconButton}
                        aria-label={t`Move source down`}
                        disabled={index === sources.length - 1}
                        onClick={() => onChange(arrayMove(sources, index, index + 1))}
                      >
                        <ChevronDown />
                      </button>
                      <button
                        type="button"
                        className={`${iconButton} hover:!bg-rose-500/15 hover:!text-rose-200`}
                        aria-label={t`Remove source`}
                        onClick={() => onChange(sources.filter((_, i) => i !== index))}
                      >
                        <CloseIcon />
                      </button>
                    </div>
                  </div>

                  {!matches && (
                    <p className="px-3 py-1 text-xs text-rose-300">
                      <Trans>No matching rounds</Trans>
                    </p>
                  )}
                  {/* Subset selection */}
                  <details className="group/subset border-t border-white/5 text-xs">
                    <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-1.5 pl-[3.25rem] text-zinc-400 transition hover:text-violet-200 [&::-webkit-details-marker]:hidden">
                      <FilterIcon className="h-3 w-3" />
                      {source.specific
                        ? t`Specific rounds (${selected.length})`
                        : t`Choose specific rounds`}
                      <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open/subset:rotate-180" />
                    </summary>
                    <div className="space-y-0.5 px-2 pb-2 pl-[3.25rem]">
                      <button
                        type="button"
                        disabled={!source.specific}
                        className="mb-1 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
                        onClick={() => updateSelection(false, options)}
                      >
                        <LayersIcon className="h-3 w-3" />
                        <Trans>Use all rounds</Trans>
                      </button>
                      <div className="max-h-44 space-y-0.5 overflow-y-auto pr-1">
                        {options.map((round) => {
                          const checked = source.specific && selected.includes(round);
                          return (
                            <label
                              key={round.id}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 transition hover:bg-white/5"
                            >
                              <input
                                type="checkbox"
                                className="h-3.5 w-3.5 accent-violet-500"
                                disabled={checked && selected.length === 1}
                                checked={checked}
                                onChange={() =>
                                  updateSelection(
                                    true,
                                    checked
                                      ? selected.filter((item) => item !== round)
                                      : [...(source.specific ? selected : []), round]
                                  )
                                }
                              />
                              <DifficultyBadge level={round.difficulty} />
                              <span className="min-w-0 truncate text-zinc-300">{round.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </details>
                </div>
              );
            })}

            {(!sources.length || dragging || target === sources.length) && (
              <div
                className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 text-center text-xs transition ${
                  sources.length ? "py-4" : "py-12"
                } ${
                  target === sources.length
                    ? "border-violet-400/70 bg-violet-500/10 text-violet-100"
                    : "border-white/10 text-zinc-400"
                }`}
              >
                <DropIcon
                  className={`h-5 w-5 ${target === sources.length ? "text-violet-300" : "text-zinc-600"}`}
                />
                <span className="font-semibold">
                  <Trans>Drop sources here</Trans>
                </span>
                {!sources.length && (
                  <span className="max-w-xs text-xs leading-relaxed text-zinc-400">
                    <Trans>
                      Choose a hero to draw from its rated rounds, or pin one round to always play
                      here.
                    </Trans>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
