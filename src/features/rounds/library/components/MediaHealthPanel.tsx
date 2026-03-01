import { Trans, useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatSkipTime } from "../../../../components/game/damagedMediaSkip";
import {
  isNotLocalMediaError,
  mediaHealth,
  type MediaHealthIssue,
  type MediaHealthReport,
  type MediaHealthStatus,
  type MediaTimeRange,
} from "../../../../services/mediaHealth";

const POLL_INTERVAL_MS = 700;

type Tone = "neutral" | "good" | "info" | "warning" | "danger";

function formatRanges(ranges: readonly MediaTimeRange[] | undefined): string {
  if (!ranges || ranges.length === 0) return "";
  const shown = ranges.slice(0, 6).map((range) => {
    const start = formatSkipTime(range.startSec);
    const end = formatSkipTime(range.endSec);
    return start === end ? start : `${start}–${end}`;
  });
  return ranges.length > shown.length ? `${shown.join(", ")} …` : shown.join(", ");
}

function playsConverted(report: MediaHealthReport | null): boolean {
  return Boolean(report?.issues.some((issue) => issue.code === "needs_conversion"));
}

function useIssueText() {
  const { t } = useLingui();
  return (issue: MediaHealthIssue, playsConverted: boolean): { title: string; body: string } => {
    const ranges = formatRanges(issue.ranges);
    switch (issue.code) {
      case "missing":
        return {
          title: t`The file is missing`,
          body: t`Nothing is at this location any more. It may have been moved, renamed or deleted, or its drive is not connected.`,
        };
      case "empty_file":
        return {
          title: t`The file is empty`,
          body: t`It contains no data, usually because the download never really started. Download it again.`,
        };
      case "index_missing":
        return {
          title: t`The file is incomplete`,
          body: t`The part that tells a player where everything is (the index) is missing. This happens when a download stops before it finishes. Download the file again.`,
        };
      case "unreadable":
        return {
          title: t`The file can’t be read as a video`,
          body: t`It may be badly damaged or not a video at all. Download it again.`,
        };
      case "no_video_stream":
        return {
          title: t`There is no video in this file`,
          body: t`It only contains audio or other data.`,
        };
      case "needs_conversion":
        return {
          title: t`Uses a format the player can’t show directly`,
          body: t`F-Land converts it while it plays. That works, but uses more CPU and seeking can be slower.`,
        };
      case "damaged_sections":
        return {
          title: t`Some parts can’t be decoded`,
          // A converted file is not skipped; the converter decodes around the damage.
          body: playsConverted
            ? t`Around ${ranges}. Playback may stutter or freeze briefly at these parts.`
            : t`Around ${ranges}. Playback jumps over these parts.`,
        };
      case "empty_sections":
        return {
          title: t`Some parts were never downloaded`,
          body: t`Parts of the file are empty (roughly around ${ranges}), which happens when a torrent or download did not finish. This is why the parts above can’t be decoded.`,
        };
      case "ends_early": {
        const at = formatSkipTime(issue.atSec ?? 0);
        return {
          title: t`The video stops early`,
          body: t`There is nothing to play after ${at}; the file was probably cut off while downloading. The round ends there.`,
        };
      }
      case "playback_damage":
        return {
          title: t`Damage found while playing`,
          body: t`The player had to skip ${ranges}. Run a full check to find any other damaged parts.`,
        };
      default:
        return { title: issue.code, body: "" };
    }
  };
}

function useVerdictText() {
  const { t } = useLingui();
  return (
    report: MediaHealthReport | null,
    skipCount: number
  ): { label: string; tone: Tone; summary: string } => {
    if (!report) {
      return skipCount > 0
        ? {
            label: t`Damaged`,
            tone: "warning",
            summary: t`The player found damaged parts in this file and skips them. Run a check for details.`,
          }
        : { label: t`Not checked`, tone: "neutral", summary: "" };
    }
    switch (report.verdict) {
      case "healthy":
        return report.deep
          ? {
              label: t`Healthy`,
              tone: "good",
              summary: t`No problems found. The whole video decoded cleanly.`,
            }
          : {
              label: t`Looks fine`,
              tone: "good",
              summary: t`The file opens normally. Run a full check to scan every frame.`,
            };
      case "needs_conversion":
        return {
          label: t`Converted while playing`,
          tone: "info",
          summary: report.deep
            ? t`No damage found. The video format needs converting while it plays.`
            : t`The video format needs converting while it plays.`,
        };
      case "damaged":
        if (playsConverted(report)) {
          return {
            label: t`Damaged`,
            tone: "warning",
            summary: t`This file is damaged. It is converted while it plays, which works around most broken parts, but playback may stutter there. Downloading it again gives you a complete copy.`,
          };
        }
        return {
          label: t`Damaged · patched`,
          tone: "warning",
          summary: t`This file is damaged but still playable: the broken parts are skipped while it plays, without changing your file. Downloading it again gives you a complete copy.`,
        };
      case "unplayable":
        return {
          label: t`Can’t be played`,
          tone: "danger",
          summary: t`This file can’t be played or patched. It needs to be downloaded again.`,
        };
      case "missing":
        return { label: t`Missing`, tone: "danger", summary: "" };
      default:
        return { label: report.verdict, tone: "neutral", summary: "" };
    }
  };
}

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "border-white/10 bg-white/[0.04] text-zinc-400",
  good: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  info: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  warning: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  danger: "border-rose-400/40 bg-rose-500/10 text-rose-200",
};

/**
 * File health for a local round video: what is wrong in plain words, and the in-flight
 * patch the player applies (skipping damaged parts) without touching the file.
 */
export function MediaHealthPanel({
  roundId,
  resourceId,
}: {
  roundId: string;
  /** The resource the inspector previews, so the check covers the same file. */
  resourceId?: string;
}) {
  const { t } = useLingui();
  const issueText = useIssueText();
  const verdictText = useVerdictText();
  const [status, setStatus] = useState<MediaHealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notLocal, setNotLocal] = useState(false);
  // The parent keys this panel by round, so a new round remounts it; this only guards
  // against results that land after the panel closed.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await mediaHealth.getStatus({ roundId, resourceId });
      if (mountedRef.current) setStatus(next);
      return next;
    } catch (refreshError) {
      if (mountedRef.current) {
        if (isNotLocalMediaError(refreshError)) setNotLocal(true);
        else setError(refreshError instanceof Error ? refreshError.message : String(refreshError));
      }
      return null;
    }
  }, [resourceId, roundId]);

  // On open: show what is known, and run the quick (probe-only) check if nothing is.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const current = await refresh();
      if (cancelled || !current || current.report || current.inspectJob?.state === "running") {
        return;
      }
      try {
        await mediaHealth.quickCheck({ roundId, resourceId });
        if (!cancelled) await refresh();
      } catch (quickError) {
        if (!cancelled) {
          setError(quickError instanceof Error ? quickError.message : String(quickError));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, resourceId, roundId]);

  const running = status?.inspectJob?.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, running]);

  const runAction = async (action: () => Promise<MediaHealthStatus>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      if (mountedRef.current) setStatus(next);
    } catch (actionError) {
      if (mountedRef.current) {
        setError(actionError instanceof Error ? actionError.message : String(actionError));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (notLocal) return null;

  const report = status?.report ?? null;
  const skipRanges = status?.skipRanges ?? [];
  const verdict = verdictText(report, skipRanges.length);
  const progress = status?.inspectJob?.progress;
  const progressPercent = typeof progress === "number" ? Math.round(progress * 100) : null;
  const jobError = status?.inspectJob?.state === "error" ? status.inspectJob.error : null;
  const issues = (report?.issues ?? []).filter(
    (issue) => !(report?.verdict === "needs_conversion" && issue.code === "needs_conversion")
  );
  const details = [
    report?.videoCodec ? t`Video: ${report.videoCodec}` : null,
    report?.audioCodec ? t`Audio: ${report.audioCodec}` : null,
    report?.durationSec ? t`Length: ${formatSkipTime(report.durationSec)}` : null,
  ].filter((entry): entry is string => Boolean(entry));
  const rawDetails = (report?.issues ?? [])
    .map((issue) => issue.detail)
    .filter((entry): entry is string => Boolean(entry));

  return (
    <section
      aria-label={t`File health`}
      className="mt-5 rounded-xl border border-white/[0.06] bg-[#0d0f14] p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-[family-name:var(--font-jetbrains-mono)] text-[9px] uppercase tracking-[0.14em] text-zinc-500">
          <Trans>File health</Trans>
        </h3>
        <span
          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            TONE_CLASSES[running ? "info" : verdict.tone]
          }`}
        >
          {running
            ? progressPercent !== null
              ? t`Checking… ${progressPercent}%`
              : t`Checking…`
            : verdict.label}
        </span>
      </div>

      {running && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full bg-sky-400/80 transition-[width] duration-300"
            style={{ width: `${progressPercent ?? 5}%` }}
          />
        </div>
      )}

      {!running && verdict.summary && (
        <p className="mt-2 text-xs leading-5 text-zinc-300">{verdict.summary}</p>
      )}

      {!running && issues.length > 0 && (
        <ul className="mt-2 space-y-2">
          {issues.map((issue) => {
            const text = issueText(issue, playsConverted(report));
            return (
              <li key={issue.code} className="text-xs leading-5">
                <p className="font-semibold text-zinc-200">{text.title}</p>
                {text.body && <p className="text-zinc-400">{text.body}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {!running && skipRanges.length > 0 && (
        <p className="mt-2 text-xs leading-5 text-amber-100/80">
          {skipRanges.length === 1 ? (
            <Trans>Playback skips 1 damaged part. Your file is not changed.</Trans>
          ) : (
            <Trans>
              Playback skips {skipRanges.length} damaged parts. Your file is not changed.
            </Trans>
          )}
        </p>
      )}

      {(error || jobError) && (
        <p role="alert" className="mt-2 text-xs text-rose-300">
          {error ?? jobError}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {running ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => mediaHealth.cancelCheck({ roundId, resourceId }))}
            className="round-library-toolbar-button justify-center"
          >
            <Trans>Cancel check</Trans>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => mediaHealth.startCheck({ roundId, resourceId }))}
            className="round-library-toolbar-button justify-center"
          >
            {report?.deep ? <Trans>Check again</Trans> : <Trans>Check file</Trans>}
          </button>
        )}
      </div>

      {!running && (details.length > 0 || rawDetails.length > 0) && (
        <details className="mt-3 text-[10px] text-zinc-600">
          <summary className="cursor-pointer font-semibold text-zinc-500">
            <Trans>File details</Trans>
          </summary>
          <div className="mt-2 space-y-1 break-all font-[family-name:var(--font-jetbrains-mono)]">
            {details.map((entry) => (
              <p key={entry}>{entry}</p>
            ))}
            {rawDetails.map((entry) => (
              <pre key={entry} className="whitespace-pre-wrap">
                {entry}
              </pre>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
