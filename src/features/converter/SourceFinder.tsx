import { useLayoutEffect, useRef, useState } from "react";
import { Search, X, ArrowUpRight, Check } from "lucide-react";
import { useSfwMode } from "../../hooks/useSfwMode";
import { abbreviateNsfwText } from "../../utils/sfwText";
import { timecode } from "./cutTiming";
import { SourceFilterControls } from "./SourceFilters";
import { defaultFilters, searchIndex, searchSources } from "./sourceSearch";
import { MAXIMUM_VIDEO_LENGTH_FILTER_MINUTES } from "./sourceFilter";
import type { ConverterState } from "./useConverterState";

export type FinderScope = "Unconverted" | "Heroes" | "This edit";
type Props = {
  s: ConverterState;
  initial: FinderScope;
  close: () => void;
  selectRound: (id: string) => void;
  changeMinimum: (value: number) => void;
  blocked: boolean;
};
export function SourceFinder({ s, initial, close, selectRound, changeMinimum, blocked }: Props) {
  const [scope, setScope] = useState(initial);
  const [editQuery, setEditQuery] = useState("");
  const [cursor, setCursor] = useState(() =>
    Math.max(
      0,
      initial === "Unconverted"
        ? s.currentUnconvertedIndex
        : s.sortedSegments.findIndex((r) => r.id === s.selectedSegmentId)
    )
  );
  const [first, setFirst] = useState(cursor);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const sfw = useSfwMode();
  const safe = (text: string) => abbreviateNsfwText(text, sfw);
  const local = scope === "This edit",
    heroes = scope === "Heroes";
  const query = local ? editQuery : heroes ? s.heroQuery : s.sourceFilters.query;
  const edits = local
    ? s.sortedSegments.map((r, i) => ({
        ...r,
        number: i + 1,
        index: searchIndex(r.customName ?? r.type, r.type, String(i + 1), timecode(r.startTimeMs)),
      }))
    : [];
  const matches = editQuery ? searchSources(edits, { ...defaultFilters, query: editQuery }) : edits;
  const count = local
    ? matches.length
    : heroes
      ? s.matchingHeroes.length
      : s.unconvertedSourceOptions.length;
  const active = Math.min(cursor, count - 1);
  // Fixed-height rows keep arrow navigation cheap even in very large libraries.
  const rowHeight = 56;
  const from = Math.max(0, Math.min(first, count) - 5);
  const to = Math.min(count, from + 24);
  function resetCursor() {
    setCursor(0);
    setFirst(0);
    if (list.current) list.current.scrollTop = 0;
  }
  function change(value: string) {
    resetCursor();
    if (local) setEditQuery(value);
    else if (heroes) s.setHeroQuery(value);
    else s.setSourceFilters({ ...s.sourceFilters, query: value });
  }
  useLayoutEffect(() => {
    dialog.current?.showModal?.();
    field.current?.focus();
    field.current?.select();
  }, []);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || active < 0) return;
    const top = active * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = top + rowHeight - el.clientHeight;
  }, [active]);
  function open(i: number) {
    if (i < 0 || i >= count || (!local && blocked)) return;
    close();
    if (local) selectRound(matches[i].id);
    else if (heroes) {
      const hero = s.matchingHeroes[i];
      if (s.selectedSourceInfo?.kind !== "hero" || s.selectedSourceInfo.id !== hero.id)
        void s.selectHeroAndEdit(hero.id);
    } else void s.selectRoundAndEdit(s.unconvertedSourceOptions[i].id);
  }
  return (
    <dialog
      ref={dialog}
      className="source-finder"
      aria-label="Find rounds"
      onCancel={close}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="finder-inner">
        <div className="finder-header">
          <Search />
          <b>Find rounds</b>
          <span className="cut-space" />
          <button onClick={close} aria-label="Close round search">
            <X />
          </button>
        </div>
        <div className="finder-tabs">
          {(["Unconverted", "Heroes", "This edit"] as const).map((tab) => (
            <button
              key={tab}
              aria-pressed={tab === scope}
              onClick={() => {
                setScope(tab);
                resetCursor();
                field.current?.focus();
              }}
            >
              {tab}
            </button>
          ))}
        </div>
        <input
          ref={field}
          type="search"
          aria-label={"Search " + scope.toLowerCase()}
          placeholder={
            local
              ? "Round name, number, type or time…"
              : heroes
                ? "Hero, author or round name…"
                : "Round, author or filename…"
          }
          value={query}
          onChange={(e) => change(e.target.value)}
          role="combobox"
          aria-controls="finder-results"
          aria-expanded="true"
          aria-activedescendant={active >= from && active < to ? "finder-" + active : undefined}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "PageDown" || e.key === "PageUp") {
              e.preventDefault();
              if (count)
                setCursor(
                  Math.min(
                    count - 1,
                    Math.max(
                      0,
                      active +
                        (e.key === "PageDown" ? 1 : -1) *
                          Math.max(
                            1,
                            Math.floor((list.current?.clientHeight ?? rowHeight) / rowHeight)
                          )
                    )
                  )
                );
              return;
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (count) setCursor((active + (e.key === "ArrowDown" ? 1 : -1) + count) % count);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) open(active);
            } else if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        />
        {scope === "Unconverted" ? (
          <div className="finder-controls">
            <SourceFilterControls
              filters={s.sourceFilters}
              change={(f) => {
                resetCursor();
                s.setSourceFilters(f);
              }}
              reset={() => {
                resetCursor();
                s.setSourceFilters(defaultFilters);
                changeMinimum(0);
                field.current?.focus();
              }}
              minimum={s.minimumVideoLengthMinutes}
              count={count}
              total={s.installedSourceOptions.length}
            />
            <label>
              Min{" "}
              <input
                aria-label="Minimum minutes"
                type="number"
                min={0}
                max={MAXIMUM_VIDEO_LENGTH_FILTER_MINUTES}
                value={s.minimumVideoLengthMinutes || ""}
                placeholder="0"
                onChange={(e) => {
                  resetCursor();
                  changeMinimum(Number(e.target.value));
                }}
              />{" "}
              min
            </label>
          </div>
        ) : (
          <small>
            {count} {heroes ? "heroes" : "rounds"}
          </small>
        )}
        <div
          className="finder-list"
          ref={list}
          role="listbox"
          aria-label={scope}
          id="finder-results"
          onScroll={(e) => setFirst(Math.floor(e.currentTarget.scrollTop / rowHeight))}
        >
          <div role="presentation" style={{ height: count * rowHeight, position: "relative" }}>
            {Array.from({ length: to - from }, (_, offset) => {
              const i = from + offset;
              const edit = local ? matches[i] : undefined,
                hero = heroes ? s.matchingHeroes[i] : undefined,
                row = scope === "Unconverted" ? s.unconvertedSourceOptions[i] : undefined;
              const title = edit
                ? String(edit.number).padStart(2, "0") + "  " + (edit.customName || edit.type)
                : hero
                  ? hero.name
                  : row!.roundName;
              const detail = edit
                ? timecode(edit.startTimeMs) + " – " + timecode(edit.endTimeMs)
                : hero
                  ? hero.roundCount + " rounds"
                  : row?.funscriptUri?.trim()
                    ? "With script"
                    : "Missing script";
              const author = hero?.author ?? row?.heroAuthor;
              const current = edit
                ? edit.id === s.selectedSegmentId
                : hero
                  ? s.selectedSourceInfo?.kind === "hero" && s.selectedSourceInfo.id === hero.id
                  : i === s.currentUnconvertedIndex;
              return (
                <button
                  style={{ position: "absolute", top: i * rowHeight, height: rowHeight, left: 0 }}
                  aria-posinset={i + 1}
                  aria-setsize={count}
                  role="option"
                  aria-selected={i === active}
                  id={"finder-" + i}
                  key={edit?.id ?? hero?.id ?? row!.id}
                  disabled={!local && blocked}
                  tabIndex={i === active ? 0 : -1}
                  onClick={() => open(i)}
                >
                  {current ? <Check aria-label="Current" /> : <ArrowUpRight />}
                  <span>
                    <b>{safe(title)}</b>
                    {author && <small>{safe(author)}</small>}
                  </span>
                  <small>{detail}</small>
                  {row && (
                    <code>
                      {row.videoDurationMs ? timecode(row.videoDurationMs).split(".")[0] : "—"}
                    </code>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {!count && (
          <div className="finder-empty">
            {query || (!heroes && !local)
              ? heroes
                ? "No matching heroes. Try a round name or author."
                : local
                  ? "No matching rounds in this edit."
                  : "No matching rounds. Try a shorter search or reset your filters."
              : "Nothing here yet."}
          </div>
        )}
        <small>
          {!local && blocked
            ? "Finish the current operation or recover this draft before switching sources."
            : local
              ? "Enter selects the round and seeks to its start."
              : heroes
                ? "Enter opens the hero in the editor."
                : "Previous and next follow these filtered standalone rounds."}
        </small>
      </div>
    </dialog>
  );
}
