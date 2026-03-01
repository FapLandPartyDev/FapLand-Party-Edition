import type { Ref } from "react";
import { useLingui } from "@lingui/react/macro";

type InventoryDockButtonProps = {
  /** Lets GameScene measure the pill so the canvas dock can avoid it. */
  ref?: Ref<HTMLButtonElement>;
  count: number;
  isOpen: boolean;
  onClick: () => void;
  position?: "default" | "video-view";
  pulse?: boolean;
  controlsVisible?: boolean;
};

export function InventoryDockButton({
  ref,
  count,
  isOpen,
  onClick,
  position = "default",
  pulse = false,
  controlsVisible = true,
}: InventoryDockButtonProps) {
  const { t } = useLingui();
  const positionClasses = position === "video-view" ? "bottom-24 right-4" : "bottom-4 left-4";

  return (
    <button
      ref={ref}
      type="button"
      aria-label={isOpen ? t`Close perk inventory` : t`Open perk inventory (${count} stored)`}
      title={isOpen ? t`Close perk inventory` : t`Perk inventory (X)`}
      className={`fixed z-[115] flex h-12 items-center gap-2 rounded-full border pl-4 pr-3 text-sm font-semibold backdrop-blur transition-all duration-200 ${positionClasses} ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"} ${pulse ? "inventory-dock-pulse" : ""} ${isOpen ? "border-cyan-400/70 bg-cyan-500/20 text-cyan-100" : "border-zinc-600 bg-zinc-950/95 text-zinc-100 hover:border-zinc-400"}`}
      onClick={onClick}
    >
      {/* Stacked cards: stored perks. */}
      <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden="true">
        <rect x="4" y="7" width="13" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M8 4h9.5A2.5 2.5 0 0 1 20 6.5V16"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <span aria-hidden="true">{t`Perks`}</span>
      <span
        aria-hidden="true"
        className="min-w-6 rounded-full border border-cyan-200/65 bg-cyan-500/30 px-1.5 text-center text-xs font-bold text-cyan-50"
      >
        {count}
      </span>
    </button>
  );
}
