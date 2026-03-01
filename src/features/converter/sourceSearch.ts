import { meetsMinimumVideoLength } from "./sourceFilter";

export type SourceFilters = {
  query: string;
  script: "all" | "with" | "missing";
  order: "match" | "name" | "long" | "recent";
};
export const defaultFilters: SourceFilters = { query: "", script: "all", order: "match" };

function normalize(text: string) {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function filename(uri?: string | null) {
  const part = uri?.split(/[?#]/)[0].split(/[/\\]/).pop() ?? "";
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function searchIndex(name: string, ...fields: (string | null | undefined)[]) {
  const title = normalize(name);
  return { title, words: title + " " + normalize(fields.join(" ")) };
}

export function roundIndex(
  name: string,
  author?: string | null,
  description?: string | null,
  video?: string | null,
  script?: string | null,
  type?: string
) {
  return searchIndex(name, author, description, filename(video), filename(script), type);
}

export type SearchIndex = ReturnType<typeof searchIndex>;
type Entry = {
  id: string;
  index: SearchIndex;
  videoDurationMs?: number | null;
  funscriptUri?: string | null;
  createdAt?: Date;
};
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function searchSources<T extends Entry>(
  entries: readonly T[],
  filters: SourceFilters,
  minimum = 0
): T[] {
  const query = normalize(filters.query);
  const terms = query.split(" ");
  const hits: { item: T; score: number }[] = [];
  for (const item of entries) {
    if (!meetsMinimumVideoLength(item.videoDurationMs ?? null, minimum)) continue;
    if (
      filters.script !== "all" &&
      (filters.script === "with") !== Boolean(item.funscriptUri?.trim())
    )
      continue;
    const { title, words } = item.index;
    if (query && !terms.every((term) => words.includes(term))) continue;
    const score =
      !query || title === query
        ? 0
        : title.startsWith(query)
          ? 1
          : title.includes(query)
            ? 2
            : terms.every((t) => title.includes(t))
              ? 3
              : 4;
    hits.push({ item, score });
  }
  return hits
    .sort(({ item: a, score: x }, { item: b, score: y }) => {
      const diff =
        filters.order === "match"
          ? x - y
          : filters.order === "long"
            ? (b.videoDurationMs ?? 0) - (a.videoDurationMs ?? 0)
            : filters.order === "recent"
              ? Number(new Date(b.createdAt ?? 0)) - Number(new Date(a.createdAt ?? 0))
              : 0;
      return diff || collator.compare(a.index.title, b.index.title) || a.id.localeCompare(b.id);
    })
    .map((h) => h.item);
}

// A saved replacement can disappear from the refreshed standalone list.
// Walk the old order to the next surviving result before wrapping around.
export function adjacentIndex(
  rows: readonly { id: string }[],
  current: number,
  dir: 1 | -1,
  previous?: { ids: string[]; at: number }
) {
  if (!rows.length) return -1;
  if (current >= 0) return (current + dir + rows.length) % rows.length;
  if (previous) {
    const positions = new Map(rows.map((r, i) => [r.id, i]));
    const { ids, at } = previous;
    for (let i = 1; i < ids.length; i++) {
      const found = positions.get(ids[(at + dir * i + ids.length) % ids.length]);
      if (found !== undefined) return found;
    }
  }
  return dir === 1 ? 0 : rows.length - 1;
}
