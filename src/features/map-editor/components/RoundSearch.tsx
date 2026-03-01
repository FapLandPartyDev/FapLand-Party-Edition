import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSfwMode } from "../../../hooks/useSfwMode";
import type { InstalledRound, InstalledRoundCatalogEntry } from "../../../services/db";
import { useVisibleRoundAssets } from "../../rounds/useVisibleRoundAssets";

type Round = InstalledRound | InstalledRoundCatalogEntry;
const pageSize = 8;
const normalize = (value: string) =>
  value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();

export function RoundSearch({
  rounds,
  onPick,
  focusKey,
  selectedId,
}: {
  rounds: readonly Round[];
  onPick: (round: Round) => void;
  focusKey?: string;
  selectedId?: string | null;
}) {
  const { t } = useLingui();
  const id = useId();
  const sfw = useSfwMode();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const index = useMemo(() => {
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    return rounds
      .map((round) => ({
        round,
        name: normalize(round.name),
        text: normalize(
          [
            round.name,
            round.author,
            round.hero?.name,
            round.type ?? "Normal",
            round.difficulty,
            ...(round.tags ?? []),
          ].join(" ")
        ),
      }))
      .sort((a, b) => collator.compare(a.name, b.name));
  }, [rounds]);
  const results = useMemo(() => {
    const q = normalize(query);
    if (!q) return index;
    const terms = q.split(/\s+/);
    const exact: typeof index = [],
      prefix: typeof index = [],
      other: typeof index = [];
    for (const item of index) {
      if (item.name === q) exact.push(item);
      else if (item.name.startsWith(q)) prefix.push(item);
      else if (terms.every((term) => item.text.includes(term))) other.push(item);
    }
    return exact.concat(prefix, other);
  }, [index, query]);
  const active = Math.min(cursor, Math.max(0, results.length - 1));
  const start = active - (active % pageSize);
  const page = useMemo(() => results.slice(start, start + pageSize), [results, start]);
  const visibleRoundIds = useMemo(
    () =>
      page
        .filter(({ round }) => !("previewImage" in round && round.previewImage))
        .map(({ round }) => round.id),
    [page]
  );
  const { cardAssetsByRoundId } = useVisibleRoundAssets({
    visibleRoundIds: sfw ? [] : visibleRoundIds,
    selectedRoundId: null,
    includeDisabled: false,
    isScrolling: false,
  });
  useLayoutEffect(() => {
    if (focusKey) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [focusKey]);
  useLayoutEffect(() => {
    document.getElementById(id + "-" + active)?.scrollIntoView?.({ block: "nearest" });
  }, [active, results, id]);
  function move(i: number) {
    setCursor(Math.max(0, Math.min(results.length - 1, i)));
    input.current?.focus({ preventScroll: true });
  }
  return (
    <div className="round-search">
      <div className="round-query">
        <Search size={16} />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-controls={id}
          aria-expanded
          aria-autocomplete="list"
          aria-activedescendant={results.length ? id + "-" + active : undefined}
          aria-label={t`Search rounds`}
          placeholder={t`Search by round, author, or type`}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (results[active]) onPick(results[active].round);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              move(active + (e.key === "ArrowDown" ? 1 : -1));
            }
          }}
        />
      </div>
      <div role="listbox" id={id} aria-label={t`Rounds`} className="round-results">
        {page.map(({ round }, i) => {
          const src =
            ("previewImage" in round && round.previewImage) ||
            cardAssetsByRoundId.get(round.id)?.previewImage;
          const meta = [
            round.author || round.hero?.name,
            round.type ?? t`Normal`,
            round.difficulty != null ? t`Difficulty ${round.difficulty}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={round.id}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={active === start + i}
              id={id + "-" + (start + i)}
              title={round.name + " · " + meta}
              onClick={() => {
                setCursor(start + i);
                onPick(round);
              }}
            >
              <span
                className="round-art"
                aria-hidden
                style={{
                  backgroundColor:
                    "hsl(" +
                    [...round.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0) +
                    " 34% 30%)",
                }}
              >
                {round.name.slice(0, 2).toUpperCase()}
                {!sfw && src && (
                  <img
                    key={src}
                    src={src}
                    alt=""
                    decoding="async"
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.hidden = true;
                    }}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block truncate">{round.name}</strong>
                <span className="block truncate text-xs text-slate-300">{meta}</span>
              </span>
              {selectedId === round.id ? t`Selected` : <Plus size={16} />}
            </button>
          );
        })}
      </div>
      {!results.length && (
        <p role="status" className="p-3">{t`No installed rounds match the current filter.`}</p>
      )}
      <div className="round-page">
        <span className="flex items-center gap-1">
          <ArrowUp size={13} />
          <ArrowDown size={13} /> {t`Enter to select`}
        </span>
        {results.length > pageSize && (
          <button aria-label={t`Previous`} disabled={!start} onClick={() => move(start - pageSize)}>
            <ChevronLeft size={17} />
          </button>
        )}
        <span aria-live="polite">
          {results.length ? start + 1 : 0}–{start + page.length} / {results.length}
        </span>
        {results.length > pageSize && (
          <button
            aria-label={t`Next`}
            disabled={start + pageSize >= results.length}
            onClick={() => move(start + pageSize)}
          >
            <ChevronRight size={17} />
          </button>
        )}
      </div>
    </div>
  );
}
