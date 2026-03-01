import { detectHits, sampleMs, type BeatWindow, type Detector } from "./beatSync";

// Use presented media time, so pauses and buffering add no samples. Keep only
// the last 12 seconds of the 4x4 detector, never full frames or a second stream.
export function observeStreamBeats(
  video: HTMLVideoElement,
  box: Detector,
  onWindow: (sample: BeatWindow) => void,
  onError: () => void
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 4;
  const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!context) {
    onError();
    return () => {};
  }
  const stride = 48;
  const samples = new Uint8Array((12000 / sampleMs) * stride);
  let length = 0;
  let previous = -1;
  let lastReport = -1;
  let id = 0;
  let stopped = false;
  const useFrames = typeof video.requestVideoFrameCallback === "function";
  function reset() {
    length = 0;
    previous = lastReport = -1;
  }
  function schedule() {
    if (stopped) return;
    id = useFrames
      ? video.requestVideoFrameCallback((_, frame) => tick(frame.mediaTime))
      : requestAnimationFrame(() => tick(video.currentTime));
  }
  function tick(time: number) {
    if (stopped) return;
    const w = video.videoWidth,
      h = video.videoHeight;
    const index = Math.round((time * 1000) / sampleMs);
    if (
      !video.seeking &&
      w &&
      h &&
      Number.isFinite(index) &&
      index !== previous &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      if (index < previous || index - previous > 500 / sampleMs) reset();
      const side = Math.max(1, Math.min(w, h) * box.size);
      const x = Math.max(0, Math.min(w - side, w * box.x - side / 2));
      const y = Math.max(0, Math.min(h - side, h * box.y - side / 2));
      try {
        context!.drawImage(video, x, y, side, side, 0, 0, 4, 4);
        const pixels = context!.getImageData(0, 0, 4, 4).data;
        // Hold the previous frame until the next presentation on VFR sources.
        const count = previous < 0 ? 1 : index - previous;
        const overflow = Math.max(0, length + count - samples.length / stride);
        if (overflow) {
          samples.copyWithin(0, overflow * stride);
          length -= overflow;
        }
        for (let i = 1; i < count; i++, length++)
          samples.copyWithin(length * stride, (length - 1) * stride, length * stride);
        for (let i = 0; i < 16; i++) {
          const offset = length * stride + i * 3;
          samples[offset] = pixels[i * 4];
          samples[offset + 1] = pixels[i * 4 + 1];
          samples[offset + 2] = pixels[i * 4 + 2];
        }
        length++;
        previous = index;
      } catch {
        onError();
        return;
      }
      if (
        length * sampleMs >= 5000 &&
        (lastReport < 0 || (index - lastReport) * sampleMs >= 3000)
      ) {
        lastReport = index;
        const end = (index + 1) * sampleMs;
        const start = end - length * sampleMs;
        onWindow({ start, end, hits: detectHits(samples.subarray(0, length * stride), start) });
      }
    }
    schedule();
  }
  video.addEventListener("seeking", reset);
  schedule();
  return () => {
    stopped = true;
    video.removeEventListener("seeking", reset);
    if (useFrames) video.cancelVideoFrameCallback(id);
    else cancelAnimationFrame(id);
  };
}
