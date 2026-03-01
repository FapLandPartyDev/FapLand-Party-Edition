import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InstalledRoundCardAssets } from "@/services/db";
import type { RoundLibraryEntry } from "../types";
import { RoundCard } from "./RoundCard";

vi.mock("@/hooks/useSfwMode", () => ({
  useSfwMode: () => true,
  useSfwModeState: () => ({ enabled: true, resolved: true }),
}));

const round = {
  id: "round-sfw",
  name: "Finale round",
  author: "Creator",
  description: null,
  tags: [],
  type: "Cum",
  bpm: null,
  difficulty: 2,
  startTime: 0,
  endTime: 0,
  excludeFromRandom: false,
  primaryResourceId: null,
  resources: [],
  funscriptUri: null,
  funscriptOffsetMs: 0,
  invertFunscript: false,
  hero: null,
  heroId: null,
  installedAt: 0,
  isTemplate: false,
  scriptReady: false,
  source: "local",
  websiteVideoCacheStatus: null,
} as unknown as RoundLibraryEntry;

const cardAssets = {
  previewImage: "/poster.jpg",
  previewVideoUri: "app://media/video.mp4",
} as unknown as InstalledRoundCardAssets;

describe("RoundCard in Safe Mode", () => {
  it("renders a compact strip with an explicit one-time reveal", () => {
    const { container } = render(
      <RoundCard
        round={round}
        cardAssets={cardAssets}
        index={0}
        onHoverSfx={vi.fn()}
        onPlay={vi.fn()}
        showDisabledBadge={false}
        onInspect={vi.fn()}
      />
    );

    expect(container.querySelector('[data-compact-media="true"]')).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Finale")).toBeDefined();
    expect(screen.getByText("Preview hidden")).toBeDefined();
    expect(screen.queryByText("Hover to preview")).toBeNull();
    // Unknown duration is hidden instead of showing 0:00.
    expect(screen.queryByText("0:00")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show once" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));

    expect(container.querySelector('[data-compact-media="true"]')).toBeNull();
    expect(screen.queryByText("Preview hidden")).toBeNull();
  });

  it("starts the muted preview right away for video-only rounds and hides the Normal chip", () => {
    const { container } = render(
      <RoundCard
        round={{ ...round, type: "Normal" } as RoundLibraryEntry}
        cardAssets={
          {
            previewImage: null,
            previewVideoUri: "app://media/video.mp4",
          } as unknown as InstalledRoundCardAssets
        }
        index={0}
        onHoverSfx={vi.fn()}
        onPlay={vi.fn()}
        showDisabledBadge={false}
        onInspect={vi.fn()}
      />
    );

    expect(screen.queryByText("Normal")).toBeNull();
    expect(container.querySelector("video")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show once" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Once" }));

    expect(container.querySelector("video")).not.toBeNull();
  });
});
