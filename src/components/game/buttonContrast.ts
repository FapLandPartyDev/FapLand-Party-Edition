/** WCAG contrast helpers for the canvas dock buttons (Roll Dice / Play / Finish Round). */

function blendColor(a: number, b: number, t: number): number {
  const lerpc = (c1: number, c2: number) => Math.round(c1 + (c2 - c1) * t);
  const r = lerpc((a >> 16) & 0xff, (b >> 16) & 0xff);
  const g = lerpc((a >> 8) & 0xff, (b >> 8) & 0xff);
  const bl = lerpc(a & 0xff, b & 0xff);
  return (r << 16) | (g << 8) | bl;
}

export function wcagLuminance(color: number): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return (
    0.2126 * channel((color >> 16) & 0xff) +
    0.7152 * channel((color >> 8) & 0xff) +
    0.0722 * channel(color & 0xff)
  );
}

export function contrastRatio(a: number, b: number): number {
  const la = wcagLuminance(a);
  const lb = wcagLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const BUTTON_TEXT_DARK = 0x07131c;
export const BUTTON_TEXT_LIGHT = 0xf8fbff;
// A little above WCAG AA (4.5) to absorb the glossy highlight drawn over the fill.
export const BUTTON_MIN_CONTRAST = 4.8;

/**
 * Label colour for a button fill (dark text on light fills, light on dark), and the fill
 * nudged darker / lighter if needed so the pair reaches BUTTON_MIN_CONTRAST. Pass
 * `textColor` to keep a button's label colour fixed across rest / hover / pressed states.
 */
export function readableButtonColors(
  fill: number,
  textColor?: number
): { fill: number; text: number } {
  const text =
    textColor ??
    (contrastRatio(fill, BUTTON_TEXT_DARK) >= contrastRatio(fill, BUTTON_TEXT_LIGHT)
      ? BUTTON_TEXT_DARK
      : BUTTON_TEXT_LIGHT);
  const towards = text === BUTTON_TEXT_DARK ? 0xffffff : 0x000000;
  let adjusted = fill;
  for (let step = 0; step < 12 && contrastRatio(adjusted, text) < BUTTON_MIN_CONTRAST; step += 1) {
    adjusted = blendColor(adjusted, towards, 0.15);
  }
  return { fill: adjusted, text };
}
