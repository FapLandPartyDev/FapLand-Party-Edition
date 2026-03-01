import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { getInputModality } from "./inputModality";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Keeps keyboard focus inside an open in-game dialog (which sits above the board or a
 * playing round video), and hands focus back to whatever opened it once it closes.
 *
 * - On open: remembers the opener and focuses `initialFocusSelector` (or the first
 *   focusable element) inside the dialog.
 * - While open: Tab / Shift+Tab wrap inside the dialog, and focus that lands outside it
 *   (e.g. pulled by the video overlay) is moved back in.
 * - On close: focus returns to the opener when it is still in the document, unless
 *   `shouldRestoreFocus()` says another surface (like a follow-up dialog) took over.
 */
/**
 * Open modal scopes, bottom → top. Only the topmost scope handles Tab and pulls stray
 * focus back, so nested dialogs (e.g. Haptics Controls over Options) never fight.
 */
const modalStack: symbol[] = [];

function isTopModal(token: symbol): boolean {
  return modalStack[modalStack.length - 1] === token;
}

export function useModalFocusScope({
  open,
  containerRef,
  initialFocusSelector,
  shouldRestoreFocus,
  resolveRestoreTarget,
}: {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusSelector?: string;
  shouldRestoreFocus?: () => boolean;
  /** Where focus goes back to on close (defaults to the opener itself). */
  resolveRestoreTarget?: (opener: HTMLElement) => HTMLElement | null;
}): void {
  const tokenRef = useRef<symbol>(Symbol("modal-scope"));
  const shouldRestoreFocusRef = useRef(shouldRestoreFocus);
  const initialFocusSelectorRef = useRef(initialFocusSelector);
  const resolveRestoreTargetRef = useRef(resolveRestoreTarget);
  const containerRefLatest = useRef(containerRef);
  // Declared before the open/close effect so it always sees the latest values.
  useLayoutEffect(() => {
    shouldRestoreFocusRef.current = shouldRestoreFocus;
    resolveRestoreTargetRef.current = resolveRestoreTarget;
    initialFocusSelectorRef.current = initialFocusSelector;
    containerRefLatest.current = containerRef;
  });

  // Open: remember the opener, push onto the modal stack, then move focus inside (pushing
  // first so the dialog below does not pull the new focus back). Close / unmount: pop and
  // hand focus back to the opener (in a nested case: the control of the dialog below).
  useLayoutEffect(() => {
    if (!open) return;
    const token = tokenRef.current;
    const active = document.activeElement;
    // Focus goes back to the opener when it was keyboard-focused, or when it belongs to
    // the dialog below (nested modals always hand focus back down the stack). A
    // mouse-clicked opener elsewhere does not, or it would become the Space / Enter target.
    const keyboardFocused = getInputModality() !== "pointer";
    const openedFromLowerModal = modalStack.length > 0;
    const opener =
      active instanceof HTMLElement &&
      active !== document.body &&
      (keyboardFocused || openedFromLowerModal)
        ? active
        : null;
    modalStack.push(token);
    const container = containerRefLatest.current.current;
    if (container) {
      const selector = initialFocusSelectorRef.current;
      const target =
        (selector ? container.querySelector<HTMLElement>(selector) : null) ??
        getFocusable(container)[0] ??
        null;
      target?.focus({ preventScroll: true });
    }
    return () => {
      const index = modalStack.lastIndexOf(token);
      if (index >= 0) modalStack.splice(index, 1);
      const restore = shouldRestoreFocusRef.current?.() ?? true;
      const restoreTarget =
        opener && resolveRestoreTargetRef.current
          ? resolveRestoreTargetRef.current(opener)
          : opener;
      if (restore && restoreTarget?.isConnected) {
        restoreTarget.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      if (!isTopModal(tokenRef.current)) return;
      const container = containerRef.current;
      if (!container) return;
      const focusable = getFocusable(container);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      const inside = active instanceof Node && container.contains(active);
      // Focus parked on a non-tabbable start element (e.g. a heading with tabIndex -1):
      // Tab goes to the first action, Shift+Tab to the last, never out of the dialog.
      if (inside && !focusable.includes(active as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (!isTopModal(tokenRef.current)) return;
      const container = containerRef.current;
      if (!container) return;
      const target = event.target;
      if (target instanceof Node && container.contains(target)) return;
      const selector = initialFocusSelectorRef.current;
      const fallback =
        (selector ? container.querySelector<HTMLElement>(selector) : null) ??
        getFocusable(container)[0];
      fallback?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [containerRef, open]);
}
