import type { SegmentDraft } from "./types";

export const standardEasing = "cubic-bezier(0.2, 0, 0, 1)";
export function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export type EditCue =
  | { kind: "create"; id: string }
  | { kind: "split"; left: string; right: string }
  | { kind: "merge"; id: string; fraction: number }
  | {
      kind: "history";
      changed: Set<string>;
      removed: { startTimeMs: number; endTimeMs: number }[];
    };

export function historyCue(before: SegmentDraft[], after: SegmentDraft[]): EditCue {
  const prior = new Map(before.map((s) => [s.id, s]));
  const changed = new Set<string>();
  for (const segment of after) {
    const old = prior.get(segment.id);
    prior.delete(segment.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(segment)) changed.add(segment.id);
  }
  return {
    kind: "history",
    changed,
    removed: Array.from(prior.values(), ({ startTimeMs, endTimeMs }) => ({
      startTimeMs,
      endTimeMs,
    })),
  };
}

// Feedback is ephemeral. Never modify the saved segments or move a hit target.
export function showEditCue(root: HTMLElement, cue: EditCue, duration: number) {
  if (reducedMotion() || !root.animate) return;
  const animations: Animation[] = [];
  const markers: HTMLElement[] = [];
  function fade(node: HTMLElement, frames: Keyframe[], ms: number) {
    animations.push(node.animate(frames, { duration: ms, easing: standardEasing }));
  }
  function mark(parent: HTMLElement, left: string, width: string, ms: number) {
    const marker = document.createElement("span");
    marker.className = "cut-edit-marker";
    marker.style.left = left;
    marker.style.width = width;
    parent.append(marker);
    markers.push(marker);
    fade(marker, [{ opacity: 1 }, { opacity: 0 }], ms);
  }
  for (const band of root.querySelectorAll<HTMLElement>("[data-round]")) {
    const id = band.dataset.round!;
    if (
      (cue.kind === "create" && id === cue.id) ||
      (cue.kind === "history" && cue.changed.has(id))
    ) {
      fade(band, [{ backgroundColor: "#bc853f" }, {}], 200);
    } else if (cue.kind === "split" && (id === cue.left || id === cue.right)) {
      mark(band, id === cue.left ? "calc(100% - 5px)" : "0", "5px", 180);
    } else if (cue.kind === "merge" && id === cue.id) {
      mark(band, `calc(${cue.fraction * 100}% - 2px)`, "4px", 150);
    }
  }
  const overview = root.querySelector<HTMLElement>(".cut-overview");
  if (overview && cue.kind === "history") {
    for (const segment of cue.removed) {
      mark(
        overview,
        (segment.startTimeMs * 100) / duration + "%",
        ((segment.endTimeMs - segment.startTimeMs) * 100) / duration + "%",
        200
      );
    }
  }
  const clear = () => markers.forEach((marker) => marker.remove());
  void Promise.allSettled(animations.map((a) => a.finished)).then(clear);
  return () => {
    animations.forEach((a) => a.cancel());
    clear();
  };
}

// Scroll only the round bin, and bound travel time even for a long library.
export function revealRound(queue: HTMLElement) {
  const card = queue.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!card || !queue.clientHeight) return;
  const box = queue.getBoundingClientRect(),
    item = card.getBoundingClientRect();
  const dx =
    Math.min(0, item.left - box.left) || Math.max(0, item.right - box.left - queue.clientWidth);
  const dy =
    Math.min(0, item.top - box.top) || Math.max(0, item.bottom - box.top - queue.clientHeight);
  if (!dx && !dy) return;
  const left = queue.scrollLeft,
    top = queue.scrollTop;
  const begin = performance.now();
  let frame = 0;
  function scroll(now: number) {
    const t =
      reducedMotion() ||
      Math.abs(dx) > queue.clientWidth * 2 ||
      Math.abs(dy) > queue.clientHeight * 2
        ? 1
        : Math.min(1, Math.max(0, (now - begin) / 180));
    const progress = 1 - (1 - t) ** 3;
    queue.scrollLeft = left + dx * progress;
    queue.scrollTop = top + dy * progress;
    if (t < 1) frame = requestAnimationFrame(scroll);
  }
  scroll(begin);
  const cancel = () => cancelAnimationFrame(frame);
  queue.addEventListener("wheel", cancel);
  queue.addEventListener("pointerdown", cancel);
  return () => {
    cancel();
    queue.removeEventListener("wheel", cancel);
    queue.removeEventListener("pointerdown", cancel);
  };
}
