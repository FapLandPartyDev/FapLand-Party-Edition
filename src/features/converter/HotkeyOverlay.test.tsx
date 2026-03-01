import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HotkeyOverlay } from "./HotkeyOverlay";

vi.mock("../../hooks/useSfwMode", () => ({ useSfwMode: () => false }));
describe("HotkeyOverlay", () => {
  afterEach(cleanup);
  it("accepts compact key names", () => {
    render(<HotkeyOverlay visible filter="PageDown" />);
    expect(screen.getByText("Page Down")).toBeDefined();
  });
  it("filters by action and key together", () => {
    render(<HotkeyOverlay visible filter="shift loop" />);
    expect(screen.getByText("Shift+Space")).toBeDefined();
    expect(screen.queryByText("Shift+A")).toBeNull();
  });
  it.each(["Ctrl+S", "Cmd+S"])("finds save using %s", (filter) => {
    render(<HotkeyOverlay visible filter={filter} />);
    expect(screen.getByText("Ctrl/Cmd+S")).toBeDefined();
    expect(screen.queryByText("Ctrl/Cmd+Shift+Z")).toBeNull();
  });
  it("renders grouped converter shortcuts", () => {
    render(<HotkeyOverlay visible />);

    expect(screen.getByText("Playback")).toBeDefined();
    expect(screen.getByText("Segment Navigation")).toBeDefined();
    expect(screen.getByText("Detection & Save")).toBeDefined();
    expect(screen.getByText("Ctrl/Cmd+S")).toBeDefined();
    expect(screen.getByText("Save converted rounds to the current hero.")).toBeDefined();
    expect(screen.getByText("Shift+A")).toBeDefined();
  });
});
