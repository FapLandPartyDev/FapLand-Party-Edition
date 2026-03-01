import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstalledRound } from "../../services/db";
import { FinalRoundChoice } from "./FinalRoundChoice";

const settings = vi.hoisted(() => ({ enabled: false, resolved: true }));
vi.mock("../../controller", () => ({ useControllerSurface: () => {} }));
vi.mock("../../hooks/useSfwMode", () => ({ useSfwModeState: () => settings }));
vi.mock("../../features/rounds/useVisibleRoundAssets", () => ({
  useVisibleRoundAssets: ({ visibleRoundIds }: { visibleRoundIds: string[] }) => ({
    cardAssetsByRoundId: new Map(
      visibleRoundIds.map((id) => [id, { previewImage: id + ".jpg", previewVideoUri: id + ".mp4" }])
    ),
  }),
}));
vi.mock("../../features/rounds/library/components/RoundCardPreviewVideo", () => ({
  RoundCardPreviewVideo: ({ previewUri }: { previewUri: string }) => (
    <video muted src={previewUri} />
  ),
}));
afterEach(() => {
  cleanup();
  settings.enabled = false;
});
function setup() {
  const onChoose = vi.fn();
  const rounds = ["One", "Two", "Three"].map((name) => ({ id: name, name })) as InstalledRound[];
  const { container } = render(
    <FinalRoundChoice
      rounds={rounds}
      getAnimPhase={() => ({ kind: "finalRoundChoice", remaining: 10, rounds })}
      subscribeAnimPhase={() => () => {}}
      onChoose={onChoose}
    />
  );
  return { container, onChoose };
}
describe("FinalRoundChoice", () => {
  it("shows three posters, previews without committing, and restores the focused preview", () => {
    const { container, onChoose } = setup();
    expect(container.querySelectorAll("img")).toHaveLength(3);
    expect(screen.getByRole("timer").textContent).toContain("10.0s");
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Two/ }));
    expect(container.querySelector("video")?.getAttribute("src")).toBe("Two.mp4");
    fireEvent.mouseLeave(screen.getByRole("button", { name: /Two/ }));
    expect(container.querySelector("video")?.getAttribute("src")).toBe("One.mp4");
    expect(onChoose).not.toHaveBeenCalled();
  });
  it("accepts a card click once", () => {
    const { onChoose } = setup();
    fireEvent.click(screen.getByRole("button", { name: /Three/ }));

    expect(onChoose).toHaveBeenCalledExactlyOnceWith(2);
  });
  it("accepts number shortcuts while Safe Mode hides all media", () => {
    settings.enabled = true;
    const { container, onChoose } = setup();
    expect(container.querySelector("img,video")).toBeNull();
    fireEvent.keyDown(window, { key: "2" });
    expect(onChoose).toHaveBeenCalledWith(1);
  });
});
