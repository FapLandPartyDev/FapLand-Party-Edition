import { createContext, useContext, useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useSfwMode } from "../../hooks/useSfwMode";
import { parseTagsInput } from "../rounds/library/helpers";
import {
  defaults,
  primeTagLabel,
  primeTagMatch,
  readPrimeTags,
  storageKey,
  tagKey,
  type PrimeTag,
  type TaggedRound,
} from "./primeTagModel";

const Context = createContext<{ tags: PrimeTag[]; sfw: boolean; save: (tags: PrimeTag[]) => void }>(
  { tags: defaults, sfw: false, save: () => {} }
);
export function PrimeTagProvider({ children }: { children: ReactNode }) {
  const [tags, setTags] = useState(readPrimeTags);
  const sfw = useSfwMode();
  function save(next: PrimeTag[]) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    setTags(next);
  }
  return <Context.Provider value={{ tags, sfw, save }}>{children}</Context.Provider>;
}

function Badge({
  tag,
  sfw,
  inferred = false,
}: {
  tag: PrimeTag;
  sfw: boolean;
  inferred?: boolean;
}) {
  const { t } = useLingui();
  const name = primeTagLabel(tag.name, sfw);
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-zinc-100"
      style={{ backgroundColor: tag.color + "35", borderLeft: "3px solid " + tag.color }}
    >
      <span
        className="size-2 shrink-0 rounded-full ring-1 ring-white/30"
        style={{ backgroundColor: tag.color }}
      />
      <span className="truncate" title={inferred ? t`${name} · From hero title` : name}>
        {name}
      </span>
    </span>
  );
}

export function PrimeBadges({ rounds }: { rounds: TaggedRound[] }) {
  const { tags, sfw } = useContext(Context);
  const matches = tags.flatMap((tag) => {
    let inferred = false;
    for (const round of rounds) {
      const match = primeTagMatch(round, tag.name);
      if (match === "assigned") return [{ tag, inferred: false }];
      if (match === "title") inferred = true;
    }
    return inferred ? [{ tag, inferred: true }] : [];
  });
  if (!matches.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {matches.map(({ tag, inferred }) => (
        <Badge key={tag.name} tag={tag} sfw={sfw} inferred={inferred} />
      ))}
    </span>
  );
}

const pill =
  "inline-flex min-h-7 max-w-full items-center gap-1 rounded-lg border px-1 text-xs transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-300";
function TagButton({
  tag,
  active,
  onClick,
  sfw,
}: {
  tag: PrimeTag;
  active: boolean;
  onClick: () => void;
  sfw: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={active ? { borderColor: tag.color, backgroundColor: tag.color + "25" } : undefined}
      className={pill + " border-white/10 hover:border-white/50"}
    >
      {active && <span aria-hidden="true">✓</span>}
      <Badge tag={tag} sfw={sfw} />
    </button>
  );
}

export function PrimeTagPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (text: string) => void;
}) {
  const { tags, sfw } = useContext(Context);
  const current = parseTagsInput(value);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300 sm:col-span-full">
      <Trans>Prime tags</Trans>
      {tags.map((tag) => {
        const active = current.some((item) => tagKey(item) === tag.name);
        return (
          <TagButton
            key={tag.name}
            tag={tag}
            sfw={sfw}
            active={active}
            onClick={() =>
              onChange(
                (active
                  ? current.filter((item) => tagKey(item) !== tag.name)
                  : [...current, tag.name]
                ).join(", ")
              )
            }
          />
        );
      })}
      <PromoteTags options={current} compact />
    </div>
  );
}

export function PromoteTags({
  options,
  compact = false,
}: {
  options: string[];
  compact?: boolean;
}) {
  const { t } = useLingui();
  const { tags, save } = useContext(Context);
  const [error, setError] = useState(false);
  const candidates = [...new Set(options.map(tagKey))].filter(
    (name) => name && !tags.some((tag) => tag.name === name)
  );
  return (
    <>
      {candidates.slice(0, compact ? 6 : 20).map((name) => (
        <button
          type="button"
          key={name}
          title={t`Promote ${name} to a prime tag`}
          aria-label={t`Promote ${name}`}
          className="max-w-full truncate rounded-lg bg-violet-400/15 px-2 py-1.5 text-xs text-violet-100 hover:bg-violet-400/30"
          onClick={() => {
            const palette = ["#fcd34d", "#6ee7b7", "#c4b5fd", "#fdba74", "#93c5fd"];
            const color =
              palette.find((color) => !tags.some((tag) => tag.color === color)) ??
              palette[tags.length % palette.length];
            try {
              save([...tags, { name, color }]);
              setError(false);
            } catch {
              setError(true);
            }
          }}
        >
          ☆ {!compact && <Trans>Promote</Trans>} {name}
        </button>
      ))}
      {error && (
        <span role="alert">
          <Trans>Could not save prime tags.</Trans>
        </span>
      )}
    </>
  );
}

export function PrimeTagFilter({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string[];
  onChange: (name: string[]) => void;
}) {
  const { t } = useLingui();
  const { tags, sfw, save } = useContext(Context);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(false);
  const [removed, setRemoved] = useState<PrimeTag>();
  const candidates = open
    ? [...new Set(options.map(tagKey))].filter(
        (name) =>
          name &&
          !tags.some((tag) => tag.name === name) &&
          name.includes(query.trim().toLowerCase())
      )
    : [];
  function commit(next: PrimeTag[]) {
    try {
      save(next);
      setError(false);
      const kept = value.filter((key) => next.some((tag) => tag.name === key));
      if (kept.length !== value.length) onChange(kept);
    } catch {
      setError(true);
    }
  }
  return (
    <div className="mt-2 space-y-2 text-xs text-zinc-200">
      <div role="group" aria-label={t`Prime tags`} className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={!value.length}
          onClick={() => onChange([])}
          className={
            pill +
            " border-white/10 px-2 hover:border-white/50 aria-pressed:border-violet-300/60 aria-pressed:bg-violet-400/20"
          }
        >
          <Trans>All prime tags</Trans>
        </button>
        {tags.map((tag) => (
          <TagButton
            key={tag.name}
            tag={tag}
            sfw={sfw}
            active={value.includes(tag.name)}
            onClick={() =>
              onChange(
                value.includes(tag.name)
                  ? value.filter((key) => key !== tag.name)
                  : [...value, tag.name]
              )
            }
          />
        ))}
        <button
          type="button"
          aria-expanded={open}
          className="ml-auto min-h-7 rounded-lg px-2 text-violet-200 hover:bg-violet-400/15"
          onClick={() => setOpen(!open)}
        >
          {open ? t`Done` : t`Manage prime tags`}
        </button>
      </div>
      {open && (
        <div className="max-h-64 space-y-2 overflow-auto rounded-xl border border-white/10 bg-black/30 p-3">
          <p className="leading-relaxed text-zinc-300">
            <Trans>
              Assign tags when editing a hero or round. Promote a library tag to show it here and in
              the workshop.
            </Trans>
          </p>
          <p className="text-zinc-300">
            <Trans>
              Default categories are detected from hero titles unless you assign one explicitly.
            </Trans>
          </p>
          {error && (
            <p role="alert" className="text-rose-200">
              <Trans>Could not save prime tags.</Trans>
            </p>
          )}
          {removed && !tags.some((tag) => tag.name === removed.name) && (
            <button
              type="button"
              className="block rounded bg-violet-400/20 px-2 py-1 text-violet-100"
              onClick={() => {
                commit([...tags, removed]);
                setRemoved(undefined);
              }}
            >
              <Trans>Undo demotion</Trans> · {removed.name}
            </button>
          )}
          {tags.map((tag) => {
            const name = primeTagLabel(tag.name, sfw);
            return (
              <div key={tag.name} className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={t`Color for ${name}`}
                  className="h-7 w-8 shrink-0 cursor-pointer rounded bg-white/10"
                  value={tag.color}
                  onChange={(event) =>
                    commit(
                      tags.map((item) =>
                        item === tag ? { ...tag, color: event.target.value } : item
                      )
                    )
                  }
                />
                <span className="truncate">{name}</span>
                {defaults.some((item) => item.name === tag.name) ? (
                  <span className="ml-auto text-zinc-400">
                    <Trans>Default</Trans>
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-label={t`Demote ${name}`}
                    className="ml-auto rounded px-2 py-1 text-zinc-300 hover:bg-white/10"
                    onClick={() => {
                      setRemoved(tag);
                      commit(tags.filter((item) => item !== tag));
                    }}
                  >
                    <Trans>Demote</Trans>
                  </button>
                )}
              </div>
            );
          })}
          <input
            type="search"
            aria-label={t`Find a tag to promote`}
            placeholder={t`Find a tag to promote`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-white/15 bg-black/30 px-2 py-2"
          />
          <div className="flex flex-wrap gap-1">
            <PromoteTags options={candidates} />
            {candidates.length > 20 && (
              <span>
                <Trans>Search to narrow the results</Trans>
              </span>
            )}
            {!candidates.length && (
              <span className="text-zinc-400">
                <Trans>No other matching tags</Trans>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
