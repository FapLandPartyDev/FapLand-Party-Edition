import { describe, expect, it } from "vitest";
import { computeBottomDockLayout, type DockRect } from "./bottomDockLayout";

const ROLL = 140;
const PLAY = 172;
// Perks pill on the left (16px inset, ~150px wide) and Cum + Options on the right (~240px).
const leftEdge = 16 + 150;
const rightEdge = (viewportW: number) => viewportW - 16 - 240;

function overlaps(a: DockRect, b: DockRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe("computeBottomDockLayout", () => {
  it("centres Roll Dice on the bottom row with the pill beside it on wide viewports", () => {
    const layout = computeBottomDockLayout({
      viewportW: 1498,
      viewportH: 948,
      buttonWidths: [ROLL],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(1498),
    });

    expect(layout.raised).toBe(false);
    expect(layout.stacked).toBe(false);
    expect(layout.buttons[0]).toEqual({
      x: 1498 / 2 - ROLL / 2,
      y: 948 - 72,
      width: ROLL,
      height: 46,
    });
    expect(layout.autoRoll.y).toBe(948 - 72);
    expect(layout.autoRoll.x).toBeGreaterThan(layout.buttons[0]!.x + ROLL);
    expect(layout.autoRoll.x + layout.autoRoll.width).toBeLessThan(rightEdge(1498));
    expect(layout.bottomInset).toBe(88);
  });

  it("lays out Roll Dice and Play side by side with separate, non-overlapping targets", () => {
    const layout = computeBottomDockLayout({
      viewportW: 1498,
      viewportH: 948,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(1498),
    });

    const [roll, play] = layout.buttons;
    expect(roll!.width).toBe(ROLL);
    expect(play!.width).toBe(PLAY);
    expect(overlaps(roll!, play!)).toBe(false);
    expect(play!.x).toBe(roll!.x + ROLL + 12);
    // The pair stays centred.
    expect((roll!.x + play!.x + PLAY) / 2).toBe(1498 / 2);
    expect(overlaps(layout.autoRoll, play!)).toBe(false);
  });

  it("stacks the pill above the button when it would hit the right-hand controls", () => {
    const viewportW = 900;
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH: 700,
      buttonWidths: [ROLL],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
    });

    expect(layout.raised).toBe(false);
    expect(layout.stacked).toBe(true);
    expect(layout.autoRoll.x + layout.autoRoll.width / 2).toBe(viewportW / 2);
    expect(layout.autoRoll.y + layout.autoRoll.height).toBeLessThan(layout.buttons[0]!.y);
    expect(layout.bottomInset).toBe(700 - layout.autoRoll.y + 12);
    expect(layout.bottomInset).toBeGreaterThan(88);
  });

  it("raises the primary row above the side controls when it cannot fit between them", () => {
    const viewportW = 600;
    const viewportH = 600;
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
    });

    expect(layout.raised).toBe(true);
    // Fully above the side controls (which start 64px above the bottom edge).
    for (const button of layout.buttons) {
      expect(button.y + button.height).toBeLessThanOrEqual(viewportH - 64 - 12);
    }
    expect(overlaps(layout.buttons[0]!, layout.buttons[1]!)).toBe(false);
    // The camera inset covers the whole (taller) dock, including the stacked pill.
    const dockTop = Math.min(layout.autoRoll.y, ...layout.buttons.map((button) => button.y));
    expect(layout.bottomInset).toBeGreaterThanOrEqual(viewportH - dockTop);
  });

  it("centres a stacked pill on the button row and keeps it off the HUD", () => {
    const viewportW = 858;
    const viewportH = 488;
    const hud = { x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: 420 };
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH,
      buttonWidths: [ROLL],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
      avoidRects: [hud],
    });

    expect(layout.stacked).toBe(true);
    // Centred it would reach under the HUD (as in the 858px-wide screenshot); it slides left.
    expect(layout.autoRoll.x + layout.autoRoll.width / 2).toBeLessThan(viewportW / 2);
    expect(overlaps(layout.autoRoll, hud)).toBe(false);
    expect(layout.autoRoll.x).toBeGreaterThanOrEqual(16);

    const clear = computeBottomDockLayout({
      viewportW: 1000,
      viewportH: 948,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(1000),
      avoidRects: [{ x: 1000 - 348 - 16 - 6, y: 6, width: 360, height: 420 }],
    });
    const row = clear.buttons;
    const rowMid = (row[0]!.x + row[row.length - 1]!.x + row[row.length - 1]!.width) / 2;
    expect(clear.stacked).toBe(true);
    expect(clear.autoRoll.x + clear.autoRoll.width / 2).toBe(rowMid);
  });

  it("slides the row within the bottom gap before raising it", () => {
    // Perks pill wider on the left: the centred button would touch it, but there is room.
    const layout = computeBottomDockLayout({
      viewportW: 760,
      viewportH: 700,
      buttonWidths: [ROLL],
      leftControlsRight: 300,
      rightControlsLeft: rightEdge(760),
    });

    expect(layout.raised).toBe(false);
    expect(layout.buttons[0]!.x).toBeGreaterThanOrEqual(300 + 12 + 4);
    expect(layout.buttons[0]!.x + ROLL).toBeLessThanOrEqual(rightEdge(760) - 12 - 4);
  });

  it("keeps a raised row (with its focus ring) off the HUD in short windows", () => {
    // 740×488 canvas with Perks, Cum and Options visible (GPT's repro).
    const viewportW = 740;
    const viewportH = 488;
    const hud = { x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: 420 };
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
      avoidRects: [hud],
    });

    expect(layout.raised).toBe(true);
    const ring = 7;
    for (const button of layout.buttons) {
      const withRing = {
        x: button.x - ring,
        y: button.y - ring,
        width: button.width + ring * 2,
        height: button.height + ring * 2,
      };
      expect(overlaps(withRing, hud)).toBe(false);
      expect(withRing.x).toBeGreaterThanOrEqual(16);
    }
    expect(overlaps(layout.autoRoll, hud)).toBe(false);
  });

  function expectClearOfHud(layout: ReturnType<typeof computeBottomDockLayout>, hud: DockRect) {
    const ring = 7;
    for (const button of layout.buttons) {
      const withRing = {
        x: button.x - ring,
        y: button.y - ring,
        width: button.width + ring * 2,
        height: button.height + ring * 2,
      };
      expect(overlaps(withRing, hud)).toBe(false);
      expect(withRing.x).toBeGreaterThanOrEqual(16);
    }
    expect(overlaps(layout.buttons[0]!, layout.buttons[1]!)).toBe(false);
    expect(overlaps(layout.autoRoll, hud)).toBe(false);
  }

  it("keeps Roll Dice and Play off the HUD at 740×440", () => {
    const viewportW = 740;
    const hud = { x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: 420 };
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH: 440,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
      avoidRects: [hud],
    });

    expectClearOfHud(layout, hud);
  });

  it("stacks Roll Dice and Play vertically left of the HUD when side by side cannot fit (700×440)", () => {
    const viewportW = 700;
    const viewportH = 440;
    const hud = { x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: 420 };
    const layout = computeBottomDockLayout({
      viewportW,
      viewportH,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
      avoidRects: [hud],
    });

    expect(layout.vertical).toBe(true);
    expectClearOfHud(layout, hud);
    // Still above the bottom side controls.
    for (const button of layout.buttons) {
      expect(button.y + button.height).toBeLessThanOrEqual(viewportH - 64 - 12);
    }
    const dockTop = Math.min(layout.autoRoll.y, ...layout.buttons.map((button) => button.y));
    expect(layout.bottomInset).toBeGreaterThanOrEqual(viewportH - dockTop);
  });

  it("reports a collision at 550×440 with the full HUD and fits with the compact HUD", () => {
    const viewportW = 550;
    const viewportH = 440;
    const args = (hudHeight: number) => ({
      viewportW,
      viewportH,
      buttonWidths: [ROLL, PLAY],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
      avoidRects: [{ x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: hudHeight + 12 }],
    });

    // Full HUD (~420px tall): nothing can be placed clear of it — the caller must react.
    const full = computeBottomDockLayout(args(408));
    expect(full.buttonsFit && full.autoRollFits).toBe(false);

    // Compact HUD (effects and odds collapsed): buttons and countdown fit, all on screen.
    const compactHud = { x: viewportW - 348 - 16 - 6, y: 6, width: 360, height: 221 + 12 };
    const compact = computeBottomDockLayout(args(221));
    expect(compact.buttonsFit).toBe(true);
    expect(compact.autoRollFits).toBe(true);
    expectClearOfHud(compact, compactHud);
    for (const rect of [...compact.buttons, compact.autoRoll]) {
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(viewportW - 16);
    }
  });

  it("re-evaluates when the viewport is resized", () => {
    const args = (viewportW: number) => ({
      viewportW,
      viewportH: 800,
      buttonWidths: [ROLL],
      leftControlsRight: leftEdge,
      rightControlsLeft: rightEdge(viewportW),
    });

    expect(computeBottomDockLayout(args(1000)).stacked).toBe(true);
    expect(computeBottomDockLayout(args(1600)).stacked).toBe(false);
    expect(computeBottomDockLayout(args(420)).raised).toBe(true);
  });
});
