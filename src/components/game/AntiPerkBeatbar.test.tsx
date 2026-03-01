import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AntiPerkBeatbar, LiveAntiPerkBeatbar } from "./AntiPerkBeatbar";

describe("LiveAntiPerkBeatbar", () => {
  let callbacks: Map<number, FrameRequestCallback>;
  let nextFrameId: number;

  beforeEach(() => {
    callbacks = new Map();
    nextFrameId = 1;
    vi.spyOn(performance, "now").mockReturnValue(0);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      callbacks.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => callbacks.delete(id));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("updates only its live wrapper and releases the animation frame on unmount", () => {
    let parentRenderCount = 0;
    function Parent() {
      parentRenderCount += 1;
      return (
        <LiveAntiPerkBeatbar
          actions={[]}
          beatbarBeats={[{ at: 500, lowPos: 10, fromPos: 90, strength: 1 }]}
          startedAtMs={0}
          durationMs={1_000}
          showBeatbar
          showBall={false}
          style="jackhammer"
        />
      );
    }

    const view = render(<Parent />);
    expect(parentRenderCount).toBe(1);
    const firstFrame = callbacks.get(1);
    expect(firstFrame).toBeDefined();
    vi.mocked(performance.now).mockReturnValue(100);
    callbacks.delete(1);
    act(() => firstFrame?.(100));
    expect(parentRenderCount).toBe(1);
    expect(callbacks.size).toBeGreaterThan(0);

    view.unmount();
    expect(callbacks.size).toBe(0);
  });

  it("does not schedule animation frames while hidden", () => {
    render(
      <LiveAntiPerkBeatbar
        actions={[]}
        beatbarBeats={[]}
        startedAtMs={0}
        durationMs={1_000}
        showBeatbar={false}
        showBall={false}
        style="milker"
      />
    );
    expect(callbacks.size).toBe(0);
  });
  it("writes per-frame motion to the DOM without re-rendering while the visible notes stay the same", () => {
    let renders = 0;
    const beats = [{ at: 1_000, lowPos: 10, fromPos: 90, strength: 1 }];
    const actions = [
      { at: 0, pos: 90 },
      { at: 1_000, pos: 10 },
    ];
    const { Profiler } = React;
    const view = render(
      <Profiler id="beatbar" onRender={() => (renders += 1)}>
        <LiveAntiPerkBeatbar
          actions={actions}
          beatbarBeats={beats}
          startedAtMs={0}
          durationMs={5_000}
          showBeatbar
          showBall
          style="milker"
        />
      </Profiler>
    );
    const runFrame = (nowMs: number) => {
      const [id, callback] = [...callbacks.entries()][0]!;
      callbacks.delete(id);
      vi.mocked(performance.now).mockReturnValue(nowMs);
      act(() => callback(nowMs));
    };

    runFrame(16);
    const rendersAfterFirstFrame = renders;
    const note = view.getByTestId("anti-perk-beat-note");
    const ball = view.getByTestId("anti-perk-position-ball");
    const noteTranslate = note.style.translate;
    const ballTransform = ball.style.transform;
    const noteGlowMax = (note.children[1] as HTMLElement).style.opacity;

    runFrame(400);
    runFrame(800);

    expect(renders).toBe(rendersAfterFirstFrame);
    expect(note.style.translate).not.toBe(noteTranslate);
    expect(ball.style.transform).not.toBe(ballTransform);
    expect((note.children[1] as HTMLElement).style.opacity).not.toBe(noteGlowMax);
    expect(note.style.boxShadow).toBe("");
  });

  it("renders the same frame as the static beatbar", () => {
    const beats = [
      { at: 300, lowPos: 10, fromPos: 80, strength: 1 },
      { at: 900, lowPos: 12, fromPos: 90, strength: 1 },
    ];
    const actions = [
      { at: 0, pos: 80 },
      { at: 300, pos: 10 },
      { at: 900, pos: 12 },
    ];
    vi.mocked(performance.now).mockReturnValue(250);
    const live = render(
      <LiveAntiPerkBeatbar
        actions={actions}
        beatbarBeats={beats}
        startedAtMs={0}
        durationMs={2_000}
        showBeatbar
        showBall
        style="jackhammer"
      />
    );
    const liveHtml = live.container.innerHTML;
    live.unmount();
    const fixed = render(
      <AntiPerkBeatbar
        actions={actions}
        beatbarBeats={beats}
        elapsedMs={250}
        showBeatbar
        showBall
        style="jackhammer"
      />
    );
    expect(fixed.container.innerHTML).toBe(liveHtml);
  });
});
