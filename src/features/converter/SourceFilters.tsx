import { defaultFilters, type SourceFilters } from "./sourceSearch";

export function SourceFilterControls({
  filters,
  change,
  reset,
  count,
  total,
  minimum,
}: {
  filters: SourceFilters;
  change: (f: SourceFilters) => void;
  reset: () => void;
  count: number;
  total: number;
  minimum: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 source-filters">
      <select
        aria-label="Script availability"
        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5"
        value={filters.script}
        onChange={(e) => change({ ...filters, script: e.target.value as SourceFilters["script"] })}
      >
        <option value="all">All scripts</option>
        <option value="with">With script</option>
        <option value="missing">Missing script</option>
      </select>
      <select
        aria-label="Sort rounds"
        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5"
        value={filters.order}
        onChange={(e) => change({ ...filters, order: e.target.value as SourceFilters["order"] })}
      >
        <option value="match">Best match</option>
        <option value="name">Name A–Z</option>
        <option value="recent">Newest first</option>
        <option value="long">Longest first</option>
      </select>
      <span role="status">
        {count.toLocaleString()} of {total.toLocaleString()} rounds
      </span>
      {(filters.query ||
        filters.script !== "all" ||
        filters.order !== defaultFilters.order ||
        minimum > 0) && (
        <button
          type="button"
          className="rounded-lg px-2 py-1 text-violet-200 hover:bg-white/10"
          onClick={reset}
        >
          Reset filters
        </button>
      )}
    </div>
  );
}
