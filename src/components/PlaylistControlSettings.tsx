import { useId, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Overflow } from "../game/roundControls";

export function PauseOverflowSettings({
  value,
  onChange,
}: {
  value: Overflow;
  onChange: (value: Overflow) => void;
}) {
  const { t } = useLingui();
  const descriptionId = useId();
  const [draft, setDraft] = useState<{ key: "pauses" | "skips"; text: string } | null>(null);
  return (
    <section className="space-y-3 rounded-xl border border-cyan-300/20 bg-cyan-950/25 p-4 text-sm">
      <label className="flex cursor-pointer items-center justify-between gap-3 font-semibold text-cyan-100">
        <Trans>Pause overflow</Trans>
        <input
          type="checkbox"
          className="size-4 accent-cyan-400"
          aria-describedby={descriptionId}
          checked={!!value}
          onChange={(event) => onChange(event.target.checked ? { pauses: 4, skips: 1 } : undefined)}
        />
      </label>
      <p id={descriptionId} className="text-xs leading-relaxed text-zinc-300">
        <Trans>
          Once pauses are full, each extra pause earns one skip. Skip perks are hidden while this is
          on. Starting skips and direct skip rewards are disabled.
        </Trans>
      </p>
      {value && (
        <div className="grid grid-cols-2 gap-3">
          {(["pauses", "skips"] as const).map((key) => (
            <label key={key} className="space-y-1 text-xs text-zinc-300">
              <span>{key === "pauses" ? t`Max pauses` : t`Max skips`}</span>
              <input
                type="number"
                min={1}
                max={99}
                value={draft?.key === key ? draft.text : value[key]}
                onChange={(event) => {
                  const text = event.target.value;
                  setDraft({ key, text });
                  const number = Number(text);
                  if (Number.isInteger(number) && number >= 1 && number <= 99)
                    onChange({ ...value, [key]: number });
                }}
                onBlur={(event) => {
                  const text = event.target.value;
                  if (text) {
                    const limit = Math.min(99, Math.max(1, Math.floor(Number(text))));
                    if (limit !== value[key]) onChange({ ...value, [key]: limit });
                  }
                  setDraft(null);
                }}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white focus:border-cyan-400"
              />
            </label>
          ))}
        </div>
      )}
    </section>
  );
}

export function RoundPoolSettings({
  exclude,
  onChange,
  rounds,
  selected,
  clear,
}: {
  exclude?: boolean;
  onChange: (exclude: boolean) => void;
  rounds: ReadonlyArray<{ id: string; excludeFromRandom?: boolean | null }>;
  selected: ReadonlySet<string>;
  clear: () => void;
}) {
  const { t } = useLingui();
  const count = rounds.filter((round) =>
    exclude
      ? !selected.has(round.id) && !round.excludeFromRandom
      : selected.size
        ? selected.has(round.id)
        : !round.excludeFromRandom
  ).length;
  return (
    <div className="my-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            type="button"
            aria-pressed={!!exclude === mode}
            onClick={() => onChange(mode)}
            className="rounded-lg border border-zinc-600 px-3 py-2 text-zinc-300 hover:bg-white/5 aria-pressed:border-cyan-400/60 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-100"
          >
            {mode ? t`Exclude selected` : t`Include selected`}
          </button>
        ))}
        <button
          type="button"
          disabled={!selected.size}
          onClick={clear}
          className="px-2 py-1 text-zinc-300 hover:text-white disabled:opacity-40"
        >
          <Trans>Clear selection</Trans>
        </button>
      </div>
      <p className="text-zinc-300">
        {exclude
          ? t`Selected rounds are blocked. New rounds join automatically.`
          : t`Only selected rounds can play. Clear the selection to use all eligible rounds.`}
      </p>
      <p className={count ? "font-medium text-cyan-200" : "font-medium text-amber-300"}>
        {count
          ? t`${count} eligible`
          : t`No eligible rounds. The run will end without a final round.`}
      </p>
    </div>
  );
}
