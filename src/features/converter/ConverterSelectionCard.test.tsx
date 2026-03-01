import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConverterSelectionCard } from "./ConverterSelectionCard";

vi.mock("../../utils/audio", () => ({
  playHoverSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

const sfw = vi.hoisted(() => ({ enabled: false }));

vi.mock("../../hooks/useSfwMode", () => ({
  useSfwMode: () => sfw.enabled,
  useSfwModeState: () => ({
    enabled: sfw.enabled,
    resolved: true,
  }),
}));

describe("ConverterSelectionCard", () => {
  it("supports keyboard activation after switching away from a native button wrapper", () => {
    const onClick = vi.fn();

    render(
      <ConverterSelectionCard
        kind="hero"
        name="Test Hero"
        roundCount={3}
        durationMs={120_000}
        onClick={onClick}
      />
    );

    fireEvent.keyDown(screen.getByRole("button", { name: /Test Hero/i }), { key: "Enter" });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not select the card when the safe-mode preview prompt is clicked", () => {
    sfw.enabled = true;
    const onClick = vi.fn();

    render(
      <ConverterSelectionCard
        kind="round"
        name="Test Round"
        previewImage="/preview.jpg"
        onClick={onClick}
      />
    );

    expect(screen.getByText("Preview hidden")).toBeDefined();
    expect(screen.queryByText("Hover to preview")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    const revealButton = screen.getByRole("button", { name: "Show once" });

    revealButton.focus();
    fireEvent.keyDown(revealButton, { key: "Enter" });
    expect(onClick).not.toHaveBeenCalled();

    fireEvent.click(revealButton);

    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("img")).toBeDefined();
    sfw.enabled = false;
  });
});
