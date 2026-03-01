import { useEffect, useState, useSyncExternalStore } from "react";
import { useLingui } from "@lingui/react/macro";
import { getManualPauseRemainingSec, type LiveTextStore } from "./roundVideoOverlayLiveStore";

/** Renders the store text; only this leaf re-renders when it changes. */
export function LiveText({ store }: { store: LiveTextStore }) {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The paid-pause countdown ticks here, so only this label re-renders while it runs. */
export function ManualPauseCountdownLabel({ endsAtMs }: { endsAtMs: number }) {
  const { t } = useLingui();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const timer = window.setInterval(tick, 250);
    tick();
    return () => window.clearInterval(timer);
  }, [endsAtMs]);
  // Keep the expression inline: it keeps the existing "Paused · {0}s" catalog id.
  return <>{t`Paused · ${getManualPauseRemainingSec(endsAtMs, nowMs)}s`}</>;
}
