import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StashFallbacks } from "./StashFallbacks";
import { integrations, type ExternalSource } from "@/services/integrations";

vi.mock("@/hooks/useSfwMode", () => ({ useSfwMode: () => false }));
vi.mock("@/utils/sfwText", () => ({ abbreviateNsfwText: (text: string) => text }));
vi.mock("@/services/integrations", () => ({
  integrations: { listStashFallbacks: vi.fn(), setStashFallback: vi.fn() },
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("finds scenes offline and updates links immediately, including cancellation and removal", async () => {
  const pick = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("/tmp/local.mp4");
  vi.stubGlobal("electronAPI", { dialog: { selectConverterVideoFile: pick } });
  vi.mocked(integrations.listStashFallbacks).mockResolvedValue([
    {
      sceneId: "42",
      name: "First round",
      aliases: ["First round", "download"],
      kinds: ["video"],
      files: {},
      missing: [],
    },
    {
      sceneId: "43",
      name: "Second round",
      aliases: ["Second round"],
      kinds: ["funscript"],
      files: { funscript: "/tmp/old.funscript" },
      missing: ["funscript"],
    },
  ]);
  vi.mocked(integrations.setStashFallback)
    .mockResolvedValueOnce({ video: "/tmp/local.mp4" })
    .mockResolvedValueOnce({});
  render(<StashFallbacks source={{ id: "source", enabled: true } as ExternalSource} />);
  fireEvent.click(screen.getByText("Local fallbacks"));
  await screen.findByText("File missing");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "#42" } });
  expect(screen.queryByText("File missing")).toBeNull();
  const choose = screen.getByRole("button", { name: /Choose file.*42/ });
  fireEvent.click(choose);
  await waitFor(() => expect(choose.hasAttribute("disabled")).toBe(false));
  expect(integrations.setStashFallback).not.toHaveBeenCalled();
  fireEvent.click(choose);
  await screen.findByText("/tmp/local.mp4");
  expect(integrations.setStashFallback).toHaveBeenCalledWith({
    sourceId: "source",
    sceneId: "42",
    kind: "video",
    file: "/tmp/local.mp4",
  });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Remove Video/ }));
  await screen.findByText("Clear filters");
  fireEvent.click(screen.getByText("Clear filters"));
  expect(screen.getByText("No local copy")).toBeTruthy();
});

it("previews only unambiguous new links and keeps a disabled source visible", async () => {
  vi.stubGlobal("electronAPI", {
    dialog: {
      selectStashFallbackFiles: async () => [
        "/tmp/download.mp4",
        "/tmp/42.funscript",
        "/tmp/other.mp4",
        "/tmp/43.mp4",
      ],
    },
  });
  vi.mocked(integrations.listStashFallbacks).mockResolvedValue([
    {
      sceneId: "42",
      name: "One",
      aliases: ["One", "download"],
      kinds: ["video", "funscript"],
      files: { video: "/tmp/moved.mp4" },
      missing: ["video"],
    },
    {
      sceneId: "43",
      name: "Two",
      aliases: ["Two"],
      kinds: ["video"],
      files: { video: "/tmp/already.mp4" },
      missing: [],
    },
  ]);
  vi.mocked(integrations.setStashFallback)
    .mockClear()
    .mockResolvedValue({ video: "/tmp/download.mp4" });
  render(<StashFallbacks source={{ id: "source", enabled: false } as ExternalSource} />);
  await screen.findByText(/2 configured/);
  fireEvent.click(screen.getByText("Local fallbacks"));
  expect(screen.getByText(/Enable this source/)).toBeTruthy();
  fireEvent.click(screen.getByText("Match multiple files…"));
  await screen.findByText(/Matched 2 of 4/);
  expect(screen.getByText(/Repair missing link/)).toBeTruthy();
  expect(screen.getByText("Already linked")).toBeTruthy();
  expect(screen.getByText("No matching scene")).toBeTruthy();
  expect(integrations.setStashFallback).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /42.funscript/ }));
  fireEvent.click(screen.getByText("Link selected files"));
  await screen.findByText("Saved 1 local links.");
  expect(integrations.setStashFallback).toHaveBeenCalledTimes(1);
  expect(integrations.setStashFallback).toHaveBeenCalledWith({
    sourceId: "source",
    sceneId: "42",
    kind: "video",
    file: "/tmp/download.mp4",
  });
});
