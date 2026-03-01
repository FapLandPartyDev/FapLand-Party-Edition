import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConverterSourcePicker } from "./ConverterSourcePicker";

vi.mock("../../services/db", () => ({
  db: {
    round: { findInstalled: vi.fn().mockResolvedValue([]) },
    hero: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

vi.mock("../../services/trpc", () => ({
  trpc: { store: { get: { query: vi.fn().mockResolvedValue(null) } } },
}));

vi.mock("../../utils/audio", () => ({
  playHoverSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

describe("ConverterSourcePicker selection errors", () => {
  it("shows a rejected selection inside the sticky search area", async () => {
    const { container } = render(
      <ConverterSourcePicker
        section="round"
        localFunscriptUri={null}
        onSelectRound={vi.fn()}
        onSelectHero={vi.fn()}
        onSelectLocalVideo={vi.fn()}
        onSelectLocalFunscript={vi.fn()}
        onSelectWebsiteSource={vi.fn()}
        minimumVideoLengthMinutes={0}
        onMinimumVideoLengthChange={vi.fn()}
        selectionError="This round has no usable video, so it can't be converted."
      />
    );

    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain("no usable video");
    expect(container.querySelector(".sticky")?.contains(alert)).toBe(true);
  });
});
