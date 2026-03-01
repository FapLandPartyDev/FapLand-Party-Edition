import { useLingui } from "@lingui/react/macro";

export type RoundMode = "concrete" | "sources";

export function RoundModeSwitch({
  mode,
  onChange,
  disabled = false,
}: {
  mode: RoundMode;
  onChange: (mode: RoundMode) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  return (
    <div
      role="group"
      aria-label={t`Round selection mode`}
      className="inline-grid max-w-full grid-cols-[auto_auto] gap-1 rounded-xl border border-white/10 bg-black/35 p-1"
    >
      {(["concrete", "sources"] as const).map((value) => (
        <button
          key={value}
          type="button"
          disabled={disabled}
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-violet-300 sm:px-4 ${
            mode === value
              ? "bg-violet-400/20 text-violet-100 shadow-sm ring-1 ring-inset ring-violet-300/30"
              : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
          }`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-4 shrink-0"
          >
            {value === "concrete" ? (
              <path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11" />
            ) : (
              <path d="M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.5 5-3.5m4-5C15.5 7.5 17 6 19 6h2m-3-3 3 3-3 3" />
            )}
          </svg>
          {value === "concrete" ? t`Concrete rounds` : t`Sources`}
        </button>
      ))}
    </div>
  );
}
