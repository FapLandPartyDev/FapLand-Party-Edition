import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { InstalledRoundCatalogEntry } from "../../../services/db";
import { RoundSearch } from "./RoundSearch";

const assets = vi.hoisted(() =>
  vi.fn(({ visibleRoundIds }: { visibleRoundIds: string[] }) => ({
    cardAssetsByRoundId: new Map(visibleRoundIds.map((id) => [id, { previewImage: "blob:" + id }])),
  }))
);
vi.mock("../../rounds/useVisibleRoundAssets", () => ({ useVisibleRoundAssets: assets }));
vi.mock("../../../hooks/useSfwMode", () => ({ useSfwMode: () => false }));
afterEach(cleanup);

it("limits thumbnail requests, searches a large catalog by multiple fields and selects across pages", () => {
  const rounds = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    name: "Trail " + (i + 1),
    author: "Renée",
    type: "Normal",
  })) as InstalledRoundCatalogEntry[];
  const pick = vi.fn();
  render(<RoundSearch rounds={rounds} onPick={pick} focusKey="edge" />);
  const search = screen.getByRole("combobox");
  expect(screen.getAllByRole("option")).toHaveLength(8);
  for (let i = 0; i < 8; i++) fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(pick).toHaveBeenLastCalledWith(rounds[8]);
  fireEvent.change(search, { target: { value: "renee 10000" } });
  const image = screen.getByRole("option").querySelector("img")!;
  expect(image.getAttribute("src")).toBe("blob:9999");
  fireEvent.error(image);
  expect(image.hidden).toBe(true);
  expect(assets.mock.calls.every(([args]) => args.visibleRoundIds.length <= 8)).toBe(true);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(pick).toHaveBeenLastCalledWith(rounds[9999]);
});
