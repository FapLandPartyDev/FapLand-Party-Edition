/**
 * Tracks whether focus was last moved by pointer or by keyboard / controller navigation.
 *
 * Used by the game board to decide who owns Space / Enter / A: a DOM button the user
 * Tabbed (or D-padded) to keeps them, while a button that merely holds focus after a mouse
 * click does not. Only navigation input counts as "keyboard" — pressing Space itself must
 * not flip the modality before the press is routed.
 */
export type InputModality = "keyboard" | "pointer";

// Unknown until the first interaction counts as pointer: nothing is pinned or handed
// keyboard ownership before the player actually navigates.
let modality: InputModality = "pointer";
let installed = false;

function install(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const onPointer = () => {
    modality = "pointer";
  };
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("mousedown", onPointer, true);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab") modality = "keyboard";
    },
    true
  );
}

export function getInputModality(): InputModality {
  install();
  return modality;
}

/** Controller / arrow-key focus navigation counts as keyboard modality. */
export function markKeyboardModality(): void {
  install();
  modality = "keyboard";
}

// Track from module load so the first pointer / Tab interaction is never missed.
install();
