import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGlobalParallax } from "./useGlobalParallax";

function Harness({ withTargets }: { withTargets: boolean }) {
  useGlobalParallax();
  return withTargets ? (
    <div>
      <div data-testid="bg" className="parallax-bg" />
      <main data-testid="ui" className="parallax-ui">
        <span data-testid="child">menu</span>
      </main>
    </div>
  ) : (
    <div data-testid="plain" />
  );
}

function movePointer(clientX: number, clientY: number) {
  const event = new Event("pointermove") as PointerEvent;
  Object.assign(event, { clientX, clientY });
  window.dispatchEvent(event);
}

describe("useGlobalParallax", () => {
  let rafCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    rafCallbacks = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafCallbacks.push(callback);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 500 });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty("--parallax-x");
    document.documentElement.style.removeProperty("--parallax-y");
  });

  const flushFrames = () => {
    const callbacks = rafCallbacks;
    rafCallbacks = [];
    for (const callback of callbacks) callback(performance.now());
  };

  it("writes the parallax values onto the parallax layers only, not the document root", () => {
    const view = render(<Harness withTargets />);

    movePointer(750, 125);
    flushFrames();

    for (const testId of ["bg", "ui"]) {
      const element = view.getByTestId(testId);
      expect(element.style.getPropertyValue("--parallax-x")).toBe("0.5");
      expect(element.style.getPropertyValue("--parallax-y")).toBe("-0.5");
    }
    expect(view.getByTestId("child").style.getPropertyValue("--parallax-x")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--parallax-x")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--parallax-y")).toBe("");
  });

  it("does not schedule frames when no parallax layer is mounted", () => {
    render(<Harness withTargets={false} />);

    movePointer(100, 100);

    expect(rafCallbacks).toHaveLength(0);
    expect(document.documentElement.style.getPropertyValue("--parallax-x")).toBe("");
  });

  it("resets the layers when the pointer leaves the window", () => {
    const view = render(<Harness withTargets />);
    movePointer(1000, 500);
    flushFrames();
    expect(view.getByTestId("ui").style.getPropertyValue("--parallax-x")).toBe("1");

    window.dispatchEvent(new Event("blur"));
    flushFrames();

    expect(view.getByTestId("ui").style.getPropertyValue("--parallax-x")).toBe("0");
    expect(view.getByTestId("ui").style.getPropertyValue("--parallax-y")).toBe("0");
  });
});
