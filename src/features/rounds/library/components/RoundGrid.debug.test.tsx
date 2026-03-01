import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findInstalledCatalog: vi.fn(),
}));

vi.mock("@/services/db", () => ({
  db: { round: { findInstalledCatalog: mocks.findInstalledCatalog } },
}));
vi.mock("@/services/playlists", () => ({ playlists: { list: vi.fn().mockResolvedValue([]) } }));
vi.mock("@/services/trpc", () => ({
  trpc: { store: { get: { query: vi.fn().mockResolvedValue(null) } } },
}));

import { useInstalledRoundsCatalog } from "../hooks/useLibraryData";

const makeEntry = (id: string) => ({
  id,
  name: `Round ${id}`,
  author: null,
  description: null,
  tags: [],
  type: "Normal" as const,
  bpm: null,
  difficulty: null,
  startTime: 0,
  endTime: 0,
  excludeFromRandom: false,
  primaryResourceId: null,
  funscriptUri: null,
  funscriptOffsetMs: 0,
  invertFunscript: false,
  hero: null,
  heroId: null,
  installedAt: 0,
  isTemplate: false,
  scriptReady: false,
  source: "local" as const,
  videoDurationSec: 0,
  websiteVideoCacheStatus: null,
});

function createWrapper(client: QueryClient) {
  return function CatalogProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("useInstalledRoundsCatalog", () => {
  let client: QueryClient;
  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 60_000, staleTime: 0 } },
    });
    mocks.findInstalledCatalog.mockReset();
  });
  afterEach(() => client.clear());

  it("keeps the previous catalog until the new filter resolves", async () => {
    const sentinel = makeEntry("sentinel");
    mocks.findInstalledCatalog.mockResolvedValueOnce([sentinel]);

    let resolveNew!: (rows: (typeof sentinel)[]) => void;
    mocks.findInstalledCatalog.mockImplementationOnce(
      () =>
        new Promise<(typeof sentinel)[]>((resolve) => {
          resolveNew = resolve;
        })
    );

    const { result, rerender } = renderHook(
      ({ includeDisabled }) => useInstalledRoundsCatalog(includeDisabled, true),
      { wrapper: createWrapper(client), initialProps: { includeDisabled: true } }
    );

    await waitFor(() => expect(result.current.data).toEqual([sentinel]));
    rerender({ includeDisabled: false });
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(true));
    expect(mocks.findInstalledCatalog).toHaveBeenLastCalledWith(false, true);
    expect(result.current.data).toEqual([sentinel]);

    const updated = makeEntry("updated");
    await act(async () => resolveNew([updated]));
    await waitFor(() => expect(result.current.data).toEqual([updated]));
    expect(result.current.isPlaceholderData).toBe(false);
  });
});
