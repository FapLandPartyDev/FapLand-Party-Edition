import { useEffect, useState } from "react";
import { useFpsCounterState } from "../hooks/useFpsCounter";

const FPS_SAMPLE_WINDOW_MS = 500;

export function GlobalFpsCounter() {
  const { enabled, resolved } = useFpsCounterState();
  const [fps, setFps] = useState<number | null>(null);

  useEffect(() => {
    if (!resolved || !enabled) {
      return;
    }

    let frameCount = 0;
    let lastFrameTs: number | null = null;
    let windowStartTs: number | null = null;
    let rafId = 0;

    const tick = (timestamp: number) => {
      if (windowStartTs === null) {
        windowStartTs = timestamp;
      }

      if (lastFrameTs !== null && timestamp - lastFrameTs < 1) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      frameCount += 1;
      lastFrameTs = timestamp;
      const elapsed = timestamp - windowStartTs;

      if (elapsed >= FPS_SAMPLE_WINDOW_MS) {
        setFps(Math.round((frameCount * 1000) / elapsed));
        frameCount = 0;
        windowStartTs = timestamp;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [enabled, resolved]);

  if (!resolved || !enabled) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed left-1/2 top-1 z-[170] -translate-x-1/2 select-none rounded-md bg-black/35 px-1.5 py-0.5 font-[family-name:var(--font-jetbrains-mono)] text-[10px] font-medium tracking-[0.12em] text-emerald-200/60"
    >
      FPS {fps ?? "--"}
    </div>
  );
}
