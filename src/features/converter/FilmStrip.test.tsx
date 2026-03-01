import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FilmStrip } from "./FilmStrip";

it("discards a pending frame after zoom and samples the replacement tiles", () => {
  const elements = vi.spyOn(document, "createElement");
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  try {
    const props = { src: "file:///alpine.mp4", duration: 60000, width: 340 };
    const view = render(<FilmStrip {...props} start={0} span={60000} />);
    const video = elements.mock.results
      .map((result) => result.value as HTMLElement)
      .find((el) => el instanceof HTMLVideoElement)!;
    Object.defineProperties(video, { readyState: { value: 2 }, load: { value: vi.fn() } });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(7.5);
    view.rerender(<FilmStrip {...props} start={20000} span={400} />);
    fireEvent.seeked(video);
    expect(context).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(20.05);
    fireEvent.seeked(video);
    expect(context).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(20.15);
    view.unmount();
    expect(video.onseeked).toBeNull();
  } finally {
    context.mockRestore();
    elements.mockRestore();
  }
});
