// @i18n-enforced
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { Trans, useLingui } from "@lingui/react/macro";
import { useSfwModeState } from "../hooks/useSfwMode";

type SfwGuardProps = {
  children: ReactNode;
};

type SfwOneTimeOverridePromptProps = {
  confirmLabel?: string;
  mediaLabel?: string;
  onConfirm: () => void;
  /**
   * Embedded covers (used by SfwGuard inside cards/thumbnails) do not create a
   * stacking layer: the opaque backdrop sits right above the guarded media,
   * sibling badges/controls with a z-index stay visible above it, and only the
   * reveal button itself captures pointer events.
   * Non-embedded covers (in-game player) block the whole area at z-60.
   */
  embedded?: boolean;
};

export type SfwPromptLayout = "tiny" | "compact" | "roomy";

/**
 * Picks a layout for the cover based on the space it has to fill.
 * A zero-sized container (not laid out yet, or a test environment) falls back
 * to the roomy layout used by full-size players.
 */
export function resolveSfwPromptLayout(width: number, height: number): SfwPromptLayout {
  if (width <= 0 && height <= 0) return "roomy";
  if (width < 160 || height < 96) return "tiny";
  if (width >= 520 && height >= 300) return "roomy";
  return "compact";
}

function useContainerLayout() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<SfwPromptLayout>("roomy");

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setLayout(resolveSfwPromptLayout(rect.width, rect.height));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, layout };
}

function ShieldIcon({ className }: { className: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z"
      />
    </svg>
  );
}

type SfwRevealDialogProps = {
  /** Inline dialogs fill the nearest positioned ancestor; otherwise a portal covers the screen. */
  inline: boolean;
  mediaLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
};

/** Explicit one-time reveal consent dialog shared by every Safe Mode cover. */
export function SfwRevealDialog({ inline, mediaLabel, onCancel, onConfirm }: SfwRevealDialogProps) {
  const { t } = useLingui();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  // The element that opened the dialog (usually the "Show once" button).
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement
  );
  const stopEventPropagation = (event: SyntheticEvent) => {
    event.stopPropagation();
  };

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const handleCancel = () => {
    const opener = openerRef.current;
    onCancel();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handleCancel();
      return;
    }
    if (event.key !== "Tab") return;
    // Keep keyboard focus inside the dialog.
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialogRef.current?.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialogRef.current?.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };
  const dialog = (
    <div
      className={`${
        inline ? "absolute" : "fixed"
      } pointer-events-auto inset-0 z-[200] flex items-center justify-center bg-black/72 p-4`}
      onClick={(event) => {
        event.stopPropagation();
        handleCancel();
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-zinc-700/60 bg-zinc-950/98 p-5 text-zinc-100 shadow-[0_0_40px_rgba(0,0,0,0.45)]"
        onClick={stopEventPropagation}
        role="dialog"
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-amber-200/80">
          <Trans>Confirm Reveal</Trans>
        </p>
        <h3 className="mt-2 text-xl font-black tracking-tight text-white">
          {t`Show this ${{ mediaLabel }} anyway?`}
        </h3>
        <p className="mt-2 text-sm text-zinc-300">
          {t`This only reveals the current ${{
            mediaLabel,
          }} for this view. Safe mode stays enabled globally.`}
        </p>
        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            className="rounded-lg border border-zinc-600/70 bg-zinc-800/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-200 transition-colors hover:bg-zinc-700/80"
            onClick={handleCancel}
            ref={cancelRef}
            type="button"
          >
            <Trans>Cancel</Trans>
          </button>
          <button
            className="rounded-lg border border-amber-300/45 bg-amber-500/18 px-3 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-100 transition-colors hover:bg-amber-500/30"
            onClick={onConfirm}
            type="button"
          >
            <Trans>Show Once</Trans>
          </button>
        </div>
      </div>
    </div>
  );
  if (inline || typeof document === "undefined") return dialog;
  return createPortal(dialog, document.body);
}

type SfwInlineRevealProps = {
  mediaLabel?: string;
  onConfirm: () => void;
  className?: string;
};

/**
 * Compact, normal-flow Safe Mode control for slim card strips:
 * shield + "Preview hidden" (truncates) + small "Show once" button.
 * Revealing still requires the explicit consent dialog.
 */
export function SfwInlineReveal({ mediaLabel, onConfirm, className = "" }: SfwInlineRevealProps) {
  const { t } = useLingui();
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <span
      className={`@container flex min-w-0 flex-1 items-center gap-1.5 text-zinc-500 ${className}`}
      title={t`Preview hidden`}
    >
      <ShieldIcon className="h-3.5 w-3.5 shrink-0" />
      {/* Only show the label when it fits in full; otherwise the shield + title carry it. */}
      <span className="sr-only whitespace-nowrap text-[11px] font-medium @[11rem]:not-sr-only">
        <Trans>Preview hidden</Trans>
      </span>
      <button
        className="pointer-events-auto shrink-0 rounded-md border border-zinc-600/60 bg-zinc-800/70 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 transition-colors hover:border-amber-300/45 hover:bg-amber-500/15 hover:text-amber-100"
        onClick={(event) => {
          event.stopPropagation();
          setConfirmOpen(true);
        }}
        type="button"
      >
        <Trans>Show once</Trans>
      </button>
      {confirmOpen && (
        <SfwRevealDialog
          inline={false}
          mediaLabel={mediaLabel ?? t`preview`}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false);
            onConfirm();
          }}
        />
      )}
    </span>
  );
}

export function SfwOneTimeOverridePrompt({
  confirmLabel,
  mediaLabel,
  onConfirm,
  embedded = false,
}: SfwOneTimeOverridePromptProps) {
  const { t } = useLingui();
  const { ref, layout } = useContainerLayout();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const resolvedMediaLabel = mediaLabel ?? t`media`;
  const resolvedConfirmLabel = confirmLabel ?? t`Show media once`;
  const stopEventPropagation = (event: SyntheticEvent) => {
    event.stopPropagation();
  };
  const openConfirm = (event: SyntheticEvent) => {
    event.stopPropagation();
    setConfirmOpen(true);
  };

  const confirmDialog = confirmOpen ? (
    <SfwRevealDialog
      inline={layout === "roomy"}
      mediaLabel={resolvedMediaLabel}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => {
        setConfirmOpen(false);
        onConfirm();
      }}
    />
  ) : null;

  return (
    <div
      ref={ref}
      className={`absolute inset-0 flex items-center justify-center overflow-hidden bg-zinc-950 bg-[radial-gradient(circle_at_50%_40%,rgba(113,113,122,0.12),transparent_70%)] ${
        embedded ? "pointer-events-none" : "z-[60]"
      }`}
      data-sfw-layout={layout}
      data-sfw-cover={embedded ? "embedded" : "overlay"}
      onClick={embedded ? undefined : stopEventPropagation}
    >
      {layout === "tiny" && (
        <button
          aria-label={resolvedConfirmLabel}
          title={t`Preview hidden by Safe Mode`}
          className={`grid h-8 w-8 place-items-center rounded-md text-zinc-500 transition-colors hover:text-amber-200 focus-visible:text-amber-200 focus-visible:outline-none ${embedded ? "pointer-events-auto relative z-[15]" : ""}`}
          onClick={openConfirm}
          type="button"
        >
          <ShieldIcon className="h-5 w-5" />
        </button>
      )}

      {layout === "compact" && (
        <div
          className={`flex flex-col items-center gap-1.5 px-3 text-center ${embedded ? "relative z-[15]" : ""}`}
        >
          <div className="flex items-center gap-1.5 text-zinc-400">
            <ShieldIcon className="h-4 w-4 shrink-0" />
            <span className="text-xs font-medium">
              <Trans>Preview hidden</Trans>
            </span>
          </div>
          <button
            className="pointer-events-auto rounded-md border border-zinc-600/60 bg-zinc-800/70 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition-colors hover:border-amber-300/45 hover:bg-amber-500/15 hover:text-amber-100"
            onClick={openConfirm}
            type="button"
          >
            <Trans>Show once</Trans>
          </button>
        </div>
      )}

      {layout === "roomy" && (
        <div
          className={`flex max-w-sm flex-col items-center gap-3 px-6 text-center ${embedded ? "relative z-[15]" : ""}`}
        >
          <ShieldIcon className="h-7 w-7 text-zinc-500" />
          <span className="text-sm font-medium text-zinc-300">
            <Trans>Safe Mode Enabled</Trans>
          </span>
          <p className="text-xs text-zinc-400">
            {t`This ${{
              mediaLabel: resolvedMediaLabel,
            }} is hidden while safe mode is active.`}
          </p>
          <button
            className="pointer-events-auto rounded-lg border border-amber-300/45 bg-amber-500/15 px-3 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-100 transition-colors hover:bg-amber-500/28"
            onClick={openConfirm}
            type="button"
          >
            {resolvedConfirmLabel}
          </button>
        </div>
      )}

      {confirmDialog}
    </div>
  );
}

export function SfwGuard({ children }: SfwGuardProps) {
  const { enabled: sfwEnabled } = useSfwModeState();
  const [revealedOnce, setRevealedOnce] = useState(false);

  if (!sfwEnabled || revealedOnce) return <>{children}</>;

  return <SfwOneTimeOverridePrompt embedded onConfirm={() => setRevealedOnce(true)} />;
}
