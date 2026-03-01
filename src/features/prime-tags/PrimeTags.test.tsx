import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getHeroSources, type HeroSource } from "../../game/heroSources";
import { HeroSourceBuilder } from "../playlist-workshop/HeroSourceBuilder";
import { PrimeBadges, PrimeTagFilter, PrimeTagPicker, PrimeTagProvider } from "./PrimeTags";
import { readPrimeTags, storageKey } from "./primeTagModel";

vi.mock("../../hooks/useSfwMode", () => ({ useSfwMode: () => false }));
afterEach(() => {
  cleanup();
  localStorage.removeItem(storageKey);
});

function Editor() {
  const [value, setValue] = useState("synth, Cock Hero");
  const [filters, setFilters] = useState<string[]>([]);
  return (
    <PrimeTagProvider>
      <PrimeTagPicker value={value} onChange={setValue} />
      <output>{value}</output>
      <PrimeTagFilter options={["synth"]} value={filters} onChange={setFilters} />
    </PrimeTagProvider>
  );
}

it("shares promotion, color and demotion across editors and retains ordinary tags", () => {
  render(<Editor />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Promote synth");
  click("Manage prime tags");
  fireEvent.change(screen.getByLabelText("Color for synth"), { target: { value: "#123456" } });
  expect(readPrimeTags()).toContainEqual({ name: "synth", color: "#123456" });
  click("Demote synth");
  expect(readPrimeTags().map((tag) => tag.name)).toEqual(["faphero", "cockhero"]);
  expect(screen.getByRole("status").textContent).toBe("synth, Cock Hero");
  click("Undo demotion · synth");
  expect(readPrimeTags()[2].color).toBe("#123456");
  fireEvent.click(screen.getByRole("button", { name: "Cock Hero", pressed: true }));
  expect(screen.getByRole("status").textContent).toBe("synth");
});

it("limits mixed sources to matching rounds and keeps hero tags inherited", () => {
  const rounds = ["Fap-Hero", "cock hero", "other"].map((tag, i) => ({
    id: String(i),
    name: "Round " + i,
    hero: { id: "h", name: "Mix", tags: ["synth"] },
    tags: [tag],
    type: "Normal",
    difficulty: 2,
    resources: [{ phash: null }],
    author: null,
    phash: null,
    installSourceKey: null,
  }));
  const catalog = getHeroSources(rounds);
  const change = vi.fn<(sources: HeroSource[]) => void>();
  render(
    <PrimeTagProvider>
      <HeroSourceBuilder
        tags={["synth"]}
        catalog={catalog}
        plan={[]}
        sources={[]}
        capacity={5}
        onChange={change}
      />
    </PrimeTagProvider>
  );
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("Fap Hero");
  expect(screen.queryByLabelText("Pin round Round 1")).toBeNull();
  click("Add source Mix");
  expect(catalog.selected(change.mock.lastCall![0][0])).toEqual([rounds[0]]);
  click("Cock Hero");
  click("Add source Mix");
  expect(catalog.selected(change.mock.lastCall![0][0])).toEqual(rounds.slice(0, 2));
  click("All prime tags");
  click("Manage prime tags");
  click("Promote synth");
  click("synth");
  click("Add source Mix");
  expect(change.mock.lastCall![0][0].specific).toBe(false);
});

it("recognizes legacy hero titles without modifying tags and respects explicit categories", () => {
  const hero = { name: "Fap Hero Era!(Bastati) Hard Mode", tags: ["synth"] };
  const view = render(<PrimeBadges rounds={[{ hero }]} />);
  expect(screen.getByTitle("Fap Hero · From hero title")).toBeTruthy();
  expect(hero.tags).toEqual(["synth"]);
  view.rerender(<PrimeBadges rounds={[{ hero, tags: ["Cock Hero"] }]} />);
  expect(screen.queryByText("Fap Hero")).toBeNull();
  expect(screen.getByTitle("Cock Hero")).toBeTruthy();
  view.rerender(<PrimeBadges rounds={[{ hero: { name: "Series_COCK-HERO_2" } }]} />);
  expect(screen.getByTitle("Cock Hero · From hero title")).toBeTruthy();
  view.rerender(<PrimeBadges rounds={[{ hero: { name: "Fap Heroic" } }]} />);
  expect(screen.queryByText("Fap Hero")).toBeNull();
});
