import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { HeroEditDraft } from "../types";
import { EditHeroDialog } from "./EditHeroDialog";

it("keeps individual and bulk changes in the Hero draft until Save", () => {
  const submit = vi.fn();
  const original: HeroEditDraft = {
    id: "hero",
    name: "Hero",
    author: "",
    tagsText: "",
    description: "",
    funscriptUri: null,
    funscriptDirty: false,
    funscriptOffsetMs: "",
    funscriptOffsetDirty: false,
    availability: [
      { id: "one", name: "First", startTime: 0, endTime: 5000, enabled: true },
      { id: "two", name: "Second", startTime: 5000, endTime: 9000, enabled: false },
      { id: "three", name: "Third", startTime: 9000, endTime: 10000, enabled: false, locked: true },
    ],
  };
  function Editor() {
    const [draft, setDraft] = useState(original);
    return (
      <EditHeroDialog
        draft={draft}
        memberships={new Map([["one", [{ playlistId: "p", playlistName: "Test playlist" }]]])}
        disabled={false}
        onChange={setDraft}
        onSubmit={() => submit(draft)}
        onClose={vi.fn()}
        onDestructiveAction={vi.fn()}
        onEroScriptsRequest={vi.fn()}
      />
    );
  }
  render(<Editor />);
  fireEvent.click(screen.getByRole("button", { name: "Enable all" }));
  const locked = screen.getByRole("checkbox", { name: "Third" }) as HTMLInputElement;
  expect(locked.disabled).toBe(true);
  expect(locked.checked).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Disable all" }));
  expect(screen.getAllByRole("checkbox", { checked: false })).toHaveLength(3);
  fireEvent.click(screen.getByRole("checkbox", { name: /Second/ }));
  expect(screen.getByRole("alert").textContent).toContain("Test playlist");
  fireEvent.click(screen.getByRole("checkbox", { name: "First" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "First" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save Hero" }));
  expect(submit).toHaveBeenCalledWith({
    ...original,
    availability: [
      { ...original.availability![0], enabled: false, dirty: true },
      { ...original.availability![1], enabled: true, dirty: true },
      original.availability![2],
    ],
  });
});
