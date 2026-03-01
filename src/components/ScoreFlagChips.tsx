import { useLingui } from "@lingui/react/macro";
import { getAssistedTooltip } from "../game/saveMode";

type ScoreFlagChipsProps = {
  cheatMode?: boolean;
  assisted?: boolean;
  assistedSaveMode?: "checkpoint" | "everywhere" | null;
  className?: string;
  /** "best" = a best score (tooltips say it was set that way, not that it is on now); "run" = one run. */
  context?: "best" | "run";
};

/**
 * Small text chips that mark a score as achieved with cheat mode and/or assisted saves.
 * Text instead of emoji so the meaning is visible without hovering; tooltips add detail.
 */
export function ScoreFlagChips({
  cheatMode = false,
  assisted = false,
  assistedSaveMode = null,
  className = "",
  context = "best",
}: ScoreFlagChipsProps) {
  const { t } = useLingui();
  const showAssisted = assisted && Boolean(assistedSaveMode);
  if (!cheatMode && !showAssisted) return null;

  return (
    <span className={`inline-flex items-center gap-1.5 align-middle ${className}`}>
      {cheatMode && (
        <span
          className="rounded border border-amber-400/40 bg-amber-500/10 px-1.5 py-px font-[family-name:var(--font-jetbrains-mono)] text-[9px] font-medium uppercase tracking-[0.06em] text-amber-200"
          title={
            context === "best"
              ? t`Best score set with cheat mode on`
              : t`Run played with cheat mode on`
          }
        >
          {t`Cheat mode`}
        </span>
      )}
      {showAssisted && (
        <span
          className="rounded border border-sky-400/40 bg-sky-500/10 px-1.5 py-px font-[family-name:var(--font-jetbrains-mono)] text-[9px] font-medium uppercase tracking-[0.06em] text-sky-200"
          title={
            context === "best"
              ? assistedSaveMode === "everywhere"
                ? t`Best score set with save-anywhere assistance`
                : t`Best score set with checkpoint saves`
              : getAssistedTooltip(assistedSaveMode)
          }
        >
          {t`Assisted`}
        </span>
      )}
    </span>
  );
}
