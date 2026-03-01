import { cleanup, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { VideoDownloadProgress } from "@/services/db";
import type { RoundLibraryEntry } from "../types";
import { RoundCard } from "./RoundCard";

vi.mock("@/hooks/useSfwMode", () => ({
  useSfwMode: () => false,
}));

const round = {
  id: "round-themed",
  name: "Themed round",
  author: "Creator",
  description: null,
  tags: [],
  type: "Normal",
  bpm: null,
  difficulty: 2,
  startTime: 0,
  endTime: 60_000,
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
  videoDurationSec: 60,
  websiteVideoCacheStatus: null,
} as unknown as RoundLibraryEntry;

describe("RoundCard theme styling", () => {
  it("uses theme-aware hooks for focus, selection, and download progress", () => {
    const { container, getByRole } = render(
      <div className="round-library-page" data-app-theme="ember">
        <RoundCard
          round={round}
          index={0}
          onHoverSfx={vi.fn()}
          onPlay={vi.fn()}
          showDisabledBadge={false}
          selected
          selectionMode
          onToggleSelection={vi.fn()}
          onInspect={vi.fn()}
          downloadProgress={{ percent: 42 } as VideoDownloadProgress}
        />
      </div>
    );

    expect(container.querySelector(".round-poster-card")?.classList.contains("is-selected")).toBe(
      true
    );
    expect(getByRole("button", { name: "Select Themed round" }).classList).toContain(
      "round-library-card-focus"
    );
    expect(container.querySelector(".round-library-progress")).not.toBeNull();
    expect(container.querySelector('[class*="cyan"]')).toBeNull();
  });

  it("passes Shift-click modifiers through the selection callback", () => {
    const onToggleSelection = vi.fn();
    const { container } = render(
      <RoundCard
        round={round}
        index={0}
        onHoverSfx={vi.fn()}
        onPlay={vi.fn()}
        showDisabledBadge={false}
        selectionMode
        onToggleSelection={onToggleSelection}
        onInspect={vi.fn()}
      />
    );

    const selectionButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Select Themed round"]'
    );
    if (!selectionButton) throw new Error("Selection button was not rendered");
    fireEvent.click(selectionButton, { shiftKey: true });

    expect(onToggleSelection).toHaveBeenCalledWith(round, { shiftKey: true });
  });

  it("keeps the 16:9 area for thumbnail-less cards when the group uses poster layout", () => {
    const props = {
      round,
      index: 0,
      onHoverSfx: vi.fn(),
      onPlay: vi.fn(),
      showDisabledBadge: false,
      onInspect: vi.fn(),
    };
    const compact = render(<RoundCard {...props} />);
    expect(compact.container.querySelector('[data-compact-media="true"]')).not.toBeNull();
    compact.unmount();

    const poster = render(<RoundCard {...props} posterLayout />);
    expect(poster.container.querySelector('[data-compact-media="true"]')).toBeNull();
    expect(poster.container.querySelector(".aspect-video")).not.toBeNull();
  });

  it("shows only the Template chip (no script chip) for template rounds and a calm placeholder", () => {
    cleanup();
    const { queryByText, getByText } = render(
      <RoundCard
        round={{ ...round, isTemplate: true, resources: [] } as unknown as RoundLibraryEntry}
        index={0}
        onHoverSfx={vi.fn()}
        onPlay={vi.fn()}
        showDisabledBadge={false}
        onInspect={vi.fn()}
        posterLayout
      />
    );
    expect(getByText("Template")).toBeDefined();
    expect(queryByText("No script")).toBeNull();
    expect(getByText("No preview yet")).toBeDefined();
  });

  it("keeps the placeholder visible until the thumbnail has loaded", () => {
    cleanup();
    const { container, getByText, queryByText } = render(
      <RoundCard
        round={round}
        cardAssets={{ previewImage: "/poster.jpg", previewVideoUri: null } as never}
        index={0}
        onHoverSfx={vi.fn()}
        onPlay={vi.fn()}
        showDisabledBadge={false}
        onInspect={vi.fn()}
        posterLayout
      />
    );
    expect(getByText("No preview yet")).toBeDefined();
    const image = container.querySelector("img");
    if (!image) throw new Error("poster image not rendered");
    fireEvent.load(image);
    expect(queryByText("No preview yet")).toBeNull();
  });

  it("clamps the title to two lines and moves the round number into the subtitle", () => {
    cleanup();
    const name = "Fap Hero Era!(Bastati) Hard Mode - round 7";
    const props = {
      round: {
        ...round,
        name,
        author: null,
        hero: { id: "h", name: "Fap Hero Era!(Bastati) Hard Mode" },
      } as unknown as RoundLibraryEntry,
      index: 0,
      onHoverSfx: vi.fn(),
      onPlay: vi.fn(),
      showDisabledBadge: false,
      onInspect: vi.fn(),
    };

    // Hero grouping: the byline would only repeat the hero name, so only the label shows.
    const grouped = render(<RoundCard {...props} hideHeroName />);
    const heading = grouped.getByTitle(name);
    expect(heading.className).toContain("line-clamp-2");
    expect(heading.textContent).toBe("Fap Hero Era!(Bastati) Hard Mode");
    expect(heading.parentElement?.className).toContain("min-h-10");
    const label = grouped.getByTestId("round-title-label");
    expect(label.textContent).toBe("Round 7");
    expect(label.parentElement?.textContent).toBe("Round 7");
    grouped.unmount();

    // Elsewhere the hero name still serves as the byline.
    const ungrouped = render(<RoundCard {...props} />);
    expect(ungrouped.getByTestId("round-title-label").parentElement?.textContent).toBe(
      "Round 7 · Fap Hero Era!(Bastati) Hard Mode"
    );
  });
});
