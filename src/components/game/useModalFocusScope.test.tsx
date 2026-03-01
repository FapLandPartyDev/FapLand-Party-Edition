import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useModalFocusScope } from "./useModalFocusScope";

function Dialog() {
  const ref = useRef<HTMLDivElement | null>(null);
  useModalFocusScope({ open: true, containerRef: ref, initialFocusSelector: "#title" });
  return (
    <div ref={ref}>
      <h3 id="title" tabIndex={-1}>
        Pick an outcome
      </h3>
      <button type="button">First</button>
      <button type="button">Last</button>
    </div>
  );
}

describe("useModalFocusScope", () => {
  afterEach(cleanup);

  it("moves Tab / Shift+Tab from a non-tabbable heading to the first / last action", () => {
    render(<Dialog />);
    const heading = screen.getByRole("heading", { name: "Pick an outcome" });
    expect(document.activeElement).toBe(heading);

    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Last" }));

    heading.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
  });
});

function NestedDialogs() {
  const optionsRef = useRef<HTMLDivElement | null>(null);
  const hapticsRef = useRef<HTMLDivElement | null>(null);
  const [hapticsOpen, setHapticsOpen] = useState(false);
  useModalFocusScope({ open: true, containerRef: optionsRef });
  useModalFocusScope({ open: hapticsOpen, containerRef: hapticsRef });
  return (
    <>
      <div ref={optionsRef} aria-label="Options">
        <button type="button">Perk Inventory</button>
        <button type="button" onClick={() => setHapticsOpen(true)}>
          Zoom in
        </button>
      </div>
      {hapticsOpen && (
        <div ref={hapticsRef} aria-label="Haptics">
          <button type="button">Offset</button>
          <button type="button" onClick={() => setHapticsOpen(false)}>
            Close haptics
          </button>
        </div>
      )}
    </>
  );
}

describe("useModalFocusScope modal stack", () => {
  afterEach(cleanup);

  it("lets only the topmost dialog own Tab / focus and restores focus to the dialog below", () => {
    render(<NestedDialogs />);
    const zoom = screen.getByRole("button", { name: "Zoom in" });
    zoom.focus();
    fireEvent.click(zoom); // Options → opens Haptics on top

    const offset = screen.getByRole("button", { name: "Offset" });
    expect(document.activeElement).toBe(offset);

    // Tab cycles inside Haptics only; the Options dialog below does not reclaim focus.
    const closeHaptics = screen.getByRole("button", { name: "Close haptics" });
    closeHaptics.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(offset);
    screen.getByRole("button", { name: "Perk Inventory" }).focus();
    expect(screen.getByLabelText("Haptics").contains(document.activeElement)).toBe(true);

    // Closing Haptics hands focus back to the Options control that opened it.
    act(() => {
      fireEvent.click(closeHaptics);
    });
    expect(document.activeElement).toBe(zoom);
  });
});
