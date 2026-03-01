import { useEffect, useRef } from "react";

// One decoder per track. Only draw into a canvas that still represents the requested time.
export function useFilm(src: string | undefined) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = strip.current!;
    if (!src || !root) return;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    let seeking: HTMLCanvasElement | null = null;
    function next() {
      if (seeking || !video.readyState) return;
      seeking = root.querySelector("canvas[data-at]:not([data-ready])");
      if (seeking) video.currentTime = Number(seeking.dataset.at) / 1000;
    }
    video.onloadedmetadata = next;
    video.onseeked = () => {
      if (seeking && root.contains(seeking)) {
        seeking.getContext("2d")?.drawImage(video, 0, 0, 160, 90);
        seeking.dataset.ready = "true";
      }
      seeking = null;
      next();
    };
    const observer = new MutationObserver(next);
    observer.observe(root, { childList: true, subtree: true });
    video.src = src;
    return () => {
      observer.disconnect();
      video.onloadedmetadata = video.onseeked = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);
  return strip;
}
