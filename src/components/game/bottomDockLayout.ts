/**
 * Layout of the canvas bottom action dock in GameScene: the primary buttons (Roll Dice,
 * Play / Start Video, Finish Round) plus the auto-roll countdown pill.
 *
 * Placement, first that fits wins. Every candidate is checked with the focus-ring margin
 * against the side controls, the viewport edges and `avoidRects` (e.g. the HUD panel):
 * 1. Bottom line, side by side, centred or slid within the gap between the left DOM
 *    control (Perks pill) and the right DOM controls (Cum / Options / Handy).
 * 2. Raised above the side controls, side by side, centred or slid left of obstacles.
 * 3. Raised and stacked vertically, left of obstacles (very narrow / short windows).
 *
 * The pill sits to the right of the row when there is room, otherwise above the buttons;
 * it is also kept off `avoidRects`. `bottomInset` is the height the camera must keep free.
 */
export const BOTTOM_DOCK_BUTTON_OFFSET = 72;
export const BOTTOM_DOCK_BUTTON_HEIGHT = 46;
export const BOTTOM_DOCK_BUTTON_GAP = 12;
export const AUTO_ROLL_PILL_WIDTH = 188;
export const AUTO_ROLL_PILL_STACKED_HEIGHT = 40;
// The DOM side controls are `bottom-4` (16px) and `h-12` (48px) tall.
const SIDE_CONTROLS_TOP_OFFSET = 16 + 48;
const SIDE_CONTROLS_GAP = 12;
const VIEWPORT_EDGE_GAP = 16;
const OBSTACLE_GAP = 12;
const STACK_GAP = 10;
// Buttons draw a glow that extends 4px around them.
const BUTTON_GLOW = 4;
const CAMERA_GAP = 12;
// The selected dock action draws a focus ring 7px outside the button.
export const FOCUS_RING_MARGIN = 7;

export type DockRect = { x: number; y: number; width: number; height: number };

export function rectsIntersect(a: DockRect, b: DockRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inflate(rect: DockRect, margin: number): DockRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

export type BottomDockLayout = {
  /** One rect per requested button width, in the same order. */
  buttons: DockRect[];
  /** The buttons moved above the side controls because they did not fit between them. */
  raised: boolean;
  /** The buttons are stacked vertically (only when side by side cannot fit). */
  vertical: boolean;
  /** The auto-roll pill sits above the buttons instead of beside them. */
  stacked: boolean;
  autoRoll: DockRect;
  bottomInset: number;
  /** Every button (with focus ring) is on screen and clear of `avoidRects`. */
  buttonsFit: boolean;
  /** The pill is on screen and clear of `avoidRects` and the buttons. */
  autoRollFits: boolean;
};

/**
 * Validates a finished layout after all clamping. Callers try a smaller obstacle (e.g. a
 * compact HUD) when this fails, and hide the pill as a last resort.
 */
function withFit(
  layout: Omit<BottomDockLayout, "buttonsFit" | "autoRollFits">,
  viewportW: number,
  avoidRects: DockRect[]
): BottomDockLayout {
  const onScreen = (rect: DockRect) =>
    rect.x >= VIEWPORT_EDGE_GAP - 0.5 &&
    rect.x + rect.width <= viewportW - VIEWPORT_EDGE_GAP + 0.5 &&
    rect.y >= 0;
  const clear = (rect: DockRect) => !avoidRects.some((obstacle) => rectsIntersect(rect, obstacle));
  const ringed = layout.buttons.map((rect) =>
    inflate(rect, layout.buttons.length > 1 ? FOCUS_RING_MARGIN : BUTTON_GLOW)
  );
  const buttonsFit = ringed.every((rect) => onScreen(rect) && clear(rect));
  const autoRollFits =
    onScreen(layout.autoRoll) &&
    clear(layout.autoRoll) &&
    !ringed.some((rect) => rectsIntersect(rect, layout.autoRoll));
  return { ...layout, buttonsFit, autoRollFits };
}

export function computeBottomDockLayout({
  viewportW,
  viewportH,
  buttonWidths,
  leftControlsRight,
  rightControlsLeft,
  avoidRects = [],
}: {
  viewportW: number;
  viewportH: number;
  /** Widths of the visible primary buttons, laid out left to right. */
  buttonWidths: number[];
  /** Right edge of the left DOM control (Perks pill) in canvas coordinates, if shown. */
  leftControlsRight: number | null;
  /** Left edge of the right-hand DOM controls in canvas coordinates, if shown. */
  rightControlsLeft: number | null;
  /** Other UI the dock must not cover, such as the HUD panel. */
  avoidRects?: DockRect[];
}): BottomDockLayout {
  const widths = buttonWidths.length > 0 ? buttonWidths : [0];
  const height = BOTTOM_DOCK_BUTTON_HEIGHT;
  const rowW =
    widths.reduce((sum, width) => sum + width, 0) + BOTTOM_DOCK_BUTTON_GAP * (widths.length - 1);
  const ring = FOCUS_RING_MARGIN;

  const bottomY = viewportH - BOTTOM_DOCK_BUTTON_OFFSET;
  const raisedY =
    viewportH - SIDE_CONTROLS_TOP_OFFSET - SIDE_CONTROLS_GAP - ring - BOTTOM_DOCK_BUTTON_HEIGHT;
  const sideLeftLimit =
    leftControlsRight === null ? VIEWPORT_EDGE_GAP : leftControlsRight + SIDE_CONTROLS_GAP;
  const sideRightLimit =
    rightControlsLeft === null
      ? viewportW - VIEWPORT_EDGE_GAP
      : Math.min(viewportW - VIEWPORT_EDGE_GAP, rightControlsLeft - SIDE_CONTROLS_GAP);

  const rowRects = (x: number, y: number): DockRect[] => {
    const rects: DockRect[] = [];
    let cursor = x;
    for (const width of widths) {
      rects.push({ x: cursor, y, width, height });
      cursor += width + BOTTOM_DOCK_BUTTON_GAP;
    }
    return rects;
  };
  const isClear = (rects: DockRect[], minX: number, maxX: number) =>
    rects.every((rect) => {
      const outer = inflate(rect, ring);
      return (
        outer.x >= minX &&
        outer.x + outer.width <= maxX &&
        outer.y >= 0 &&
        !avoidRects.some((obstacle) => rectsIntersect(outer, obstacle))
      );
    });
  // Centred, clamped into [minX, maxX], then slid left of any obstacle it hits.
  const placeRow = (y: number, minX: number, maxX: number): DockRect[] | null => {
    let x = viewportW / 2 - rowW / 2;
    x = Math.min(Math.max(x, minX + ring), maxX - ring - rowW);
    let rects = rowRects(x, y);
    for (const obstacle of avoidRects) {
      const outer = inflate({ x, y, width: rowW, height }, ring);
      if (rectsIntersect(outer, obstacle)) {
        x = Math.min(x, obstacle.x - OBSTACLE_GAP - ring - rowW);
        rects = rowRects(x, y);
      }
    }
    return isClear(rects, minX, maxX) ? rects : null;
  };

  let buttons: DockRect[] | null = placeRow(bottomY, sideLeftLimit, sideRightLimit);
  let raised = false;
  let vertical = false;
  if (!buttons) {
    raised = true;
    buttons = placeRow(raisedY, VIEWPORT_EDGE_GAP, viewportW - VIEWPORT_EDGE_GAP);
  }
  if (!buttons) {
    // Stack vertically (first button on top), left of the left-most obstacle it would hit.
    vertical = true;
    const columnW = Math.max(...widths);
    let x = viewportW / 2 - columnW / 2;
    const columnRects = (columnX: number) =>
      widths.map((width, index) => ({
        x: columnX + (columnW - width) / 2,
        y: raisedY - (widths.length - 1 - index) * (height + BOTTOM_DOCK_BUTTON_GAP),
        width,
        height,
      }));
    for (const obstacle of avoidRects) {
      if (columnRects(x).some((rect) => rectsIntersect(inflate(rect, ring), obstacle))) {
        x = Math.min(x, obstacle.x - OBSTACLE_GAP - ring - columnW);
      }
    }
    x = Math.max(VIEWPORT_EDGE_GAP + ring, x);
    buttons = columnRects(x);
  }

  const groupLeft = Math.min(...buttons.map((rect) => rect.x));
  const groupRight = Math.max(...buttons.map((rect) => rect.x + rect.width));
  // A lone button has no focus ring, only its glow.
  const groupTop =
    Math.min(...buttons.map((rect) => rect.y)) - (buttons.length > 1 ? ring : BUTTON_GLOW);
  const pillRightLimit = raised ? viewportW - VIEWPORT_EDGE_GAP : sideRightLimit;

  if (!vertical) {
    const beside: DockRect = {
      x: groupRight + ring + OBSTACLE_GAP,
      y: buttons[0]!.y,
      width: AUTO_ROLL_PILL_WIDTH,
      height: BOTTOM_DOCK_BUTTON_HEIGHT,
    };
    if (
      beside.x + beside.width <= pillRightLimit &&
      !avoidRects.some((obstacle) => rectsIntersect(beside, obstacle))
    ) {
      return withFit(
        {
          buttons,
          raised,
          vertical,
          stacked: false,
          autoRoll: beside,
          bottomInset: viewportH - groupTop + CAMERA_GAP,
        },
        viewportW,
        avoidRects
      );
    }
  }

  // Above the buttons, centred on the group's midpoint, slid left of obstacles.
  const above: DockRect = {
    x: (groupLeft + groupRight) / 2 - AUTO_ROLL_PILL_WIDTH / 2,
    y: groupTop - STACK_GAP - AUTO_ROLL_PILL_STACKED_HEIGHT,
    width: AUTO_ROLL_PILL_WIDTH,
    height: AUTO_ROLL_PILL_STACKED_HEIGHT,
  };
  for (const obstacle of avoidRects) {
    if (rectsIntersect(above, obstacle)) {
      above.x = Math.max(VIEWPORT_EDGE_GAP, obstacle.x - OBSTACLE_GAP - AUTO_ROLL_PILL_WIDTH);
    }
  }
  return withFit(
    {
      buttons,
      raised,
      vertical,
      stacked: true,
      autoRoll: above,
      bottomInset: viewportH - above.y + CAMERA_GAP,
    },
    viewportW,
    avoidRects
  );
}
