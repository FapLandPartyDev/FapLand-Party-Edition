import { useEffect, useState } from "react";
import { useSfwModeState } from "../../hooks/useSfwMode";
const empty: HTMLCanvasElement[] = [];
export function useFilm(src: string | undefined, duration: number) {
  const { enabled, resolved } = useSfwModeState();
  const [result, set] = useState<{ src: string; frames: HTMLCanvasElement[] }>();
  const allowed =
    resolved &&
    !enabled &&
    src &&
    /^(app:\/\/media\/|file:|blob:)/.test(src) &&
    !src.includes("transcode=");
  useEffect(() => {
    if (!allowed || !duration || !src) return;
    const video = document.createElement("video");
    const frames: HTMLCanvasElement[] = [];
    video.muted = true;
    video.preload = "metadata";
    let timer: number;
    function next() {
      video.currentTime = ((frames.length + 0.5) * duration) / 24000;
    }
    video.onloadedmetadata = next;
    video.onseeked = () => {
      try {
        // Draw directly between canvases. app://media is a separate origin from the renderer.
        const canvas = document.createElement("canvas");
        canvas.width = 160;
        canvas.height = 90;
        canvas.getContext("2d")?.drawImage(video, 0, 0, 160, 90);
        frames.push(canvas);
        if (frames.length === 24) set({ src: src!, frames });
        else timer = window.setTimeout(next, 60);
      } catch {
        video.onseeked = null;
      }
    };
    video.src = src;
    return () => {
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [allowed, duration, src]);
  return allowed && result?.src === src ? result.frames : empty;
}
