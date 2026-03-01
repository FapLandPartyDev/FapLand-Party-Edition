import { useCallback, useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { integrations, type ExternalSource } from "@/services/integrations";
import { useSfwMode } from "@/hooks/useSfwMode";
import { abbreviateNsfwText } from "@/utils/sfwText";

type Scene = Awaited<ReturnType<typeof integrations.listStashFallbacks>>[number];

type Match = { row: Scene; kind: "video" | "funscript"; file: string; selected: boolean };

type Skipped = { file: string; reason: "unknown" | "ambiguous" | "linked" | "duplicate" };
function matchFiles(rows: Scene[], files: string[]) {
  const matches: Match[] = [];
  const skipped: Skipped[] = [];
  for (const file of files) {
    const name = file.split(/[\\/]/).pop()!.toLowerCase();
    const stem = name.replace(/\.[^.]+$/, "");
    const kind = name.endsWith(".funscript") ? "funscript" : "video";
    const candidates = rows.filter(
      (row) =>
        row.kinds.includes(kind) &&
        (row.sceneId === stem || row.aliases.some((alias) => alias.toLowerCase() === stem))
    );
    if (!candidates.length) skipped.push({ file, reason: "unknown" });
    else if (candidates.length > 1) skipped.push({ file, reason: "ambiguous" });
    else if (candidates[0].files[kind] && !candidates[0].missing.includes(kind))
      skipped.push({ file, reason: "linked" });
    else matches.push({ row: candidates[0], kind, file, selected: true });
  }
  const unique = matches.filter((m) => {
    if (!matches.some((other) => other !== m && m.row === other.row && m.kind === other.kind))
      return true;
    skipped.push({ file: m.file, reason: "duplicate" });
    return false;
  });
  return { matches: unique, skipped };
}

export function StashFallbacks({ source }: { source: ExternalSource }) {
  const { t } = useLingui();
  const sfw = useSfwMode();
  const [rows, setRows] = useState<Scene[]>([]);
  const [query, setQuery] = useState("");
  const [linked, setLinked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadError = t`Could not load installed scenes. Try refreshing.`;
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      setRows(await integrations.listStashFallbacks(source.id));
    } catch {
      setError(loadError);
    } finally {
      setLoading(false);
    }
  }, [source.id, loadError]);

  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [preview, setPreview] = useState<Match[]>([]);
  useEffect(() => {
    let active = true;
    void integrations
      .listStashFallbacks(source.id)
      .then(
        (result) => {
          if (active) setRows(result);
        },
        () => {
          if (active) setError(loadError);
        }
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [source.id, loadError]);

  async function pickFiles() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const files = await window.electronAPI.dialog.selectStashFallbackFiles?.();
      if (!files?.length) return;
      const { matches, skipped } = matchFiles(rows, files);
      setSkipped(skipped);
      setPreview(matches);
      setNotice(t`Matched ${matches.length} of ${files.length} files.`);
    } catch {
      setError(t`Could not open the file picker.`);
    } finally {
      setBusy(false);
    }
  }

  async function saveMatches() {
    setBusy(true);
    setError("");
    let saved = 0;
    let failedFile = "";
    try {
      for (const { row, kind, file, selected } of preview) {
        if (!selected) continue;
        failedFile = abbreviateNsfwText(file, sfw);
        await integrations.setStashFallback({
          sourceId: source.id,
          sceneId: row.sceneId,
          kind,
          file,
        });
        saved++;
      }
      await load();
      setNotice(t`Saved ${saved} local links.`);
    } catch (error) {
      await load();
      setError(
        t`Saved ${saved} links. Could not link ${failedFile}. Check the file and retry.` +
          (error instanceof Error && !sfw ? " " + error.message : "")
      );
    } finally {
      setPreview([]);
      setBusy(false);
    }
  }

  async function change(row: Scene, kind: "video" | "funscript", remove = false) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const file = remove
        ? null
        : await (kind === "video"
            ? window.electronAPI.dialog.selectConverterVideoFile()
            : window.electronAPI.dialog.selectConverterFunscriptFile());
      if (!file && !remove) return;
      const files = await integrations.setStashFallback({
        sourceId: source.id,
        sceneId: row.sceneId,
        kind,
        file,
      });
      setRows((current) =>
        current.map((item) =>
          item.sceneId === row.sceneId
            ? { ...item, files, missing: item.missing.filter((k) => k !== kind) }
            : item
        )
      );
      setNotice(
        remove
          ? t`Fallback removed for scene #${row.sceneId}. The file is still on disk.`
          : t`Fallback saved for scene #${row.sceneId}.`
      );
    } catch (error) {
      setError(
        error instanceof Error && !sfw
          ? error.message
          : t`Could not update the fallback. Check the file type and location, then try again.`
      );
    } finally {
      setBusy(false);
    }
  }

  const configured = rows.filter((row) => row.files.video || row.files.funscript);
  const search = query.trim().toLowerCase();
  const visible = (linked ? configured : rows).filter((row) =>
    `${row.name} #${row.sceneId}`.toLowerCase().includes(search)
  );
  return (
    <details className="mb-4 rounded-xl border border-violet-300/25 bg-black/25">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-violet-100">
        <span>
          <Trans>Local fallbacks</Trans>
        </span>{" "}
        <span
          className={
            rows.some((row) => row.missing.length)
              ? "ml-2 text-xs font-normal text-amber-200"
              : "ml-2 text-xs font-normal text-zinc-300"
          }
        >
          {loading
            ? t`Checking files…`
            : error && !rows.length
              ? t`Check settings`
              : t`${configured.length} configured · ${rows.reduce((n, row) => n + row.missing.length, 0)} missing files`}
        </span>
      </summary>
      <div className="space-y-3 px-4 pb-4 text-sm">
        <p className="text-zinc-300">
          <Trans>
            FapLand tries Stash first. After a connection failure or a 3-second timeout, it uses
            linked files for 30 seconds before retrying. Each video stays on one source until the
            next playback.
          </Trans>
        </p>
        <p className="text-xs text-zinc-400">
          <Trans>
            Choose the same cut to keep timing in sync. Changes save immediately for every round
            sharing the scene. Removing a link keeps the file on disk.
          </Trans>
        </p>
        {!source.enabled && (
          <p className="text-amber-200">
            <Trans>Enable this source to use its fallbacks.</Trans>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            className="min-w-40 flex-1 rounded-lg border border-violet-300/30 bg-black/40 px-3 py-2"
            placeholder={t`Search by round name or scene ID`}
            aria-label={t`Search by round name or scene ID`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={linked}
              onChange={(event) => setLinked(event.target.checked)}
            />
            <Trans>Configured ({configured.length})</Trans>
          </label>
          <button
            type="button"
            className="text-cyan-200 hover:underline"
            disabled={busy || loading || !!preview.length}
            onClick={() => void load()}
          >
            <Trans>Refresh</Trans>
          </button>
        </div>
        {window.electronAPI?.dialog?.selectStashFallbackFiles && !preview.length && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-lg border border-violet-300/40 bg-violet-500/20 px-3 py-2 text-violet-100 disabled:opacity-50"
              disabled={busy || loading || !rows.length}
              onClick={() => void pickFiles()}
            >
              <Trans>Match multiple files…</Trans>
            </button>
            <span className="flex-1 text-xs text-zinc-400">
              <Trans>
                Use a scene ID, round name or original download filename. Review matches before
                saving.
              </Trans>
            </span>
          </div>
        )}
        {skipped.length > 0 && (
          <details open className="rounded-lg border border-amber-300/25 p-3 text-xs">
            <summary className="cursor-pointer text-amber-200">
              <Trans>Skipped files ({skipped.length})</Trans>
            </summary>
            <ul className="max-h-36 overflow-y-auto">
              {skipped.map(({ file, reason }) => (
                <li key={file} className="break-all py-1">
                  <span className="text-amber-200">
                    {
                      {
                        unknown: t`No matching scene`,
                        ambiguous: t`Multiple matching scenes`,
                        linked: t`Already linked`,
                        duplicate: t`Multiple files for this scene`,
                      }[reason]
                    }
                  </span>{" "}
                  · {abbreviateNsfwText(file, sfw)}
                </li>
              ))}
            </ul>
            <button type="button" className="mt-1 text-cyan-200" onClick={() => setSkipped([])}>
              <Trans>Dismiss</Trans>
            </button>
          </details>
        )}
        {preview.length > 0 && (
          <div className="space-y-2 rounded-xl border border-cyan-300/30 bg-black/30 p-3">
            <h4 className="font-semibold">
              <Trans>Review local copies</Trans>
            </h4>
            <div className="max-h-60 overflow-y-auto">
              {preview.map((match) => (
                <label key={match.file} className="flex items-start gap-2 py-2 text-xs">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={match.selected}
                    onChange={() =>
                      setPreview((current) =>
                        current.map((m) => (m === match ? { ...m, selected: !m.selected } : m))
                      )
                    }
                  />
                  <span className="break-all">
                    {match.row.missing.includes(match.kind) && (
                      <span className="text-amber-200">
                        <Trans>Repair missing link</Trans> ·{" "}
                      </span>
                    )}
                    #{match.row.sceneId} · {abbreviateNsfwText(match.row.name, sfw)}
                    <br />
                    {abbreviateNsfwText(match.file, sfw)}
                  </span>
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={busy || !preview.some((m) => m.selected)}
              className="rounded-lg bg-cyan-500/20 px-3 py-2 text-cyan-100 disabled:opacity-50"
              onClick={() => void saveMatches()}
            >
              <Trans>Link selected files</Trans>
            </button>
            <button
              type="button"
              disabled={busy}
              className="ml-3 text-zinc-300"
              onClick={() => {
                setPreview([]);
                setSkipped([]);
                setNotice("");
              }}
            >
              <Trans>Cancel</Trans>
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-rose-200">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-emerald-200">
            {notice}
          </p>
        )}
        {loading && !rows.length ? (
          <p role="status">
            <Trans>Loading installed scenes…</Trans>
          </p>
        ) : visible.length === 0 && !error ? (
          <p className="text-zinc-400">
            {!rows.length
              ? t`No installed scenes found for this source.`
              : linked && !configured.length
                ? t`No fallbacks configured. Uncheck Configured to choose a scene.`
                : t`No matching scenes. Try another name or ID.`}
            {(query || linked) && (
              <button
                type="button"
                className="ml-2 text-cyan-200 hover:underline"
                onClick={() => {
                  setQuery("");
                  setLinked(false);
                }}
              >
                <Trans>Clear filters</Trans>
              </button>
            )}
          </p>
        ) : (
          <div
            aria-busy={loading}
            className="aria-busy:opacity-60 max-h-96 divide-y divide-white/10 overflow-y-auto rounded-lg bg-black/30"
          >
            {visible.map((row) => (
              <section key={row.sceneId} className="space-y-2 p-3">
                <h4 className="break-words font-medium text-zinc-100">
                  <span className="mr-2 text-violet-300">#{row.sceneId}</span>
                  {abbreviateNsfwText(row.name, sfw)}
                </h4>
                {row.kinds.map((kind) => {
                  const file = row.files[kind];
                  const label = kind === "video" ? t`Video` : t`Funscript`;
                  const action = file ? t`Replace` : t`Choose file`;
                  return (
                    <div key={kind} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="min-w-16 text-zinc-300">{label}</span>
                      <span
                        title={file && !sfw ? file : undefined}
                        className="min-w-24 flex-1 break-all text-zinc-400"
                      >
                        {file ? abbreviateNsfwText(file, sfw) : t`No local copy`}
                      </span>
                      {file && !row.missing.includes(kind) && (
                        <span className="text-emerald-300">
                          <Trans>Linked</Trans>
                        </span>
                      )}
                      {row.missing.includes(kind) && (
                        <span className="text-amber-200">
                          <Trans>File missing</Trans>
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={busy || loading || !!preview.length}
                        aria-label={t`${action} — ${label}, scene #${row.sceneId}`}
                        className="rounded-lg border border-cyan-300/30 bg-cyan-500/10 px-3 py-2 text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
                        onClick={() => void change(row, kind)}
                      >
                        {action}
                      </button>
                      {file && (
                        <button
                          type="button"
                          disabled={busy || loading || !!preview.length}
                          className="px-2 py-2 text-rose-200 hover:underline"
                          aria-label={t`Remove ${label} fallback for scene #${row.sceneId}`}
                          onClick={() => void change(row, kind, true)}
                        >
                          <Trans>Remove</Trans>
                        </button>
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
