import { useSyncExternalStore } from "react";

// Matches the Tailwind lg breakpoint. Without matchMedia (tests, SSR) assume the desktop layout.
const DESKTOP_LAYOUT_QUERY = "(min-width: 1024px)";

const subscribe = (onChange: () => void) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(DESKTOP_LAYOUT_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const getSnapshot = () =>
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  window.matchMedia(DESKTOP_LAYOUT_QUERY).matches;

/** True at Tailwind's lg breakpoint and above (sidebar layout); false for the top tab strip. */
export function useIsDesktopLayout(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => true);
}
