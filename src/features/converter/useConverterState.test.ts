import { cleanup, act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONVERTER_MIN_ROUND_KEY,
  CONVERTER_PAUSE_GAP_KEY,
  CONVERTER_ZOOM_KEY,
  MIN_ZOOM_PX_PER_SEC,
} from "./types";

const mocks = vi.hoisted(() => ({
  db: {
    hero: {
      findMany: vi.fn(),
    },
    round: {
      findInstalled: vi.fn(),
    },
  },
  convertScript: vi.fn(),
  storeGet: vi.fn(),
  storeSet: vi.fn(),
  converterSaveSegments: vi.fn(),
  loadFunscriptTimeline: vi.fn().mockResolvedValue(null),
  buildDetectedSegments: vi.fn<(...args: unknown[]) => unknown[]>(() => []),
  findDetectionSettingsForTargetCount: vi.fn<(...args: unknown[]) => unknown>(() => ({
    status: "failure",
    evaluations: 0,
    closest: null,
  })),
  findAdaptiveDetectionSettings: vi.fn<(...args: unknown[]) => unknown>(() => ({
    pauseGapMs: 900,
    minRoundMs: 180_000,
    segments: [],
    evaluations: 0,
  })),
  getActionTrimRange: vi.fn<(...args: unknown[]) => unknown>(() => null),
}));

vi.mock("../../services/db", () => ({
  db: mocks.db,
}));

vi.mock("../../services/trpc", () => ({
  trpc: {
    db: { convertFunscriptToHardMode: { mutate: mocks.convertScript } },
    store: {
      get: {
        query: mocks.storeGet,
      },
      set: {
        mutate: mocks.storeSet,
      },
    },
  },
}));

vi.mock("../../utils/audio", () => ({
  playConverterAutoDetectSound: vi.fn(),
  playConverterMarkInSound: vi.fn(),
  playConverterMarkOutSound: vi.fn(),
  playConverterSaveSuccessSound: vi.fn(),
  playConverterSegmentAddSound: vi.fn(),
  playConverterSegmentDeleteSound: vi.fn(),
  playConverterValidationErrorSound: vi.fn(),
  playSelectSound: vi.fn(),
}));

vi.mock("../../game/media/playback", () => ({
  loadFunscriptTimeline: mocks.loadFunscriptTimeline,
}));

vi.mock("../../services/converter", () => ({
  converter: {
    saveSegments: mocks.converterSaveSegments,
  },
}));

vi.mock("./detection", () => ({
  buildDetectedSegments: mocks.buildDetectedSegments,
  findDetectionSettingsForTargetCount: mocks.findDetectionSettingsForTargetCount,
  findAdaptiveDetectionSettings: mocks.findAdaptiveDetectionSettings,
  getActionTrimRange: mocks.getActionTrimRange,
}));

vi.mock("./metadata", () => ({
  applyAutoMetadataToSegments: vi.fn((segments: unknown) => segments),
}));

vi.mock("../../hooks/usePlayableVideoFallback", () => ({
  usePlayableVideoFallback: () => ({
    getVideoSrc: (uri: string) => uri,
    ensurePlayableVideo: vi.fn(),
    handleVideoError: vi.fn(),
  }),
}));

import { useConverterState } from "./useConverterState";

function makeInstalledRound(
  id: string,
  overrides: Partial<Record<string, unknown>> = {}
): Record<string, unknown> {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    id,
    name: `Round ${id}`,
    author: null,
    description: null,
    type: "Normal",
    bpm: null,
    difficulty: null,
    startTime: 0,
    endTime: 1_000,
    heroId: null,
    hero: null,
    resources: [
      {
        id: `resource-${id}`,
        videoUri: "file:///tmp/source.mp4",
        funscriptUri: null,
        disabled: false,
      },
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
describe("useConverterState", () => {
  const options = { minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" };

  it("merges, changes type and deletes selections as single undo steps", async () => {
    const { result } = renderHook(() => useConverterState(options));
    await waitFor(() => expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC));
    act(() => result.current.setDurationMs(12000));
    for (const start of [0, 3000, 6000, 9000]) {
      act(() => {
        result.current.setMarkInMs(start);
        result.current.setMarkOutMs(start + 2000);
      });
      act(() => result.current.addSegmentFromMarks());
    }
    const [a, b, c, d] = result.current.sortedSegments;
    function select() {
      act(() => {
        result.current.setSelectedSegmentId(c.id);
        result.current.toggleRound(a.id);
        result.current.toggleRound(b.id);
      });
    }
    select();
    act(() => result.current.mergeSegmentWithNext(c.id));
    expect(result.current.sortedSegments).toMatchObject([
      { id: a.id, startTimeMs: 0, endTimeMs: 8000 },
      { id: d.id },
    ]);
    act(() => result.current.undo());
    expect(result.current.sortedSegments).toHaveLength(4);
    select();
    act(() => result.current.toggleRound(b.id));
    act(() => result.current.setSegmentType(c.id, "Interjection"));
    expect(result.current.sortedSegments.map((r) => r.type)).toEqual([
      "Interjection",
      "Normal",
      "Interjection",
      "Normal",
    ]);
    act(() => result.current.removeSegment(c.id));
    expect(result.current.sortedSegments.map((r) => r.id)).toEqual([b.id, d.id]);
    act(() => result.current.undo());
    expect(result.current.sortedSegments).toHaveLength(4);
    act(() => result.current.undo());
    expect(result.current.sortedSegments.every((r) => r.type === "Normal")).toBe(true);
  });

  it("previews and saves the source offset and inversion without modifying the script", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("lake", { endTime: 10000 }),
    ]);
    mocks.converterSaveSegments.mockResolvedValue({
      removedSourceRound: false,
      stats: { created: 1, updated: 0 },
    });
    const actions = [{ at: 500, pos: 20 }];
    mocks.loadFunscriptTimeline.mockResolvedValueOnce({ actions });
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("lake"));
    await act(async () => {
      result.current.setDurationMs(10000);
      result.current.attachEroScriptsFunscript("lake-script");
    });
    act(() => result.current.editScript(125, true));
    expect(result.current.funscriptActions).toEqual([{ at: 375, pos: 80 }]);
    expect(actions).toEqual([{ at: 500, pos: 20 }]);
    await act(async () => result.current.saveConvertedRounds());
    expect(mocks.converterSaveSegments.mock.calls.at(-1)?.[0].source).toMatchObject({
      funscriptOffsetMs: 125,
      invertFunscript: true,
    });
  });
  it("extracts a marked invasion with Shift+C as one undoable edit and saves both parts", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("lake", { endTime: 10000 }),
    ]);
    mocks.converterSaveSegments.mockResolvedValue({
      removedSourceRound: false,
      stats: { created: 2, updated: 0 },
    });
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("lake"));
    const parent = result.current.selectedSegment!.id;
    act(() => {
      result.current.setDurationMs(10000);
      result.current.setMarkInMs(4300);
      result.current.setMarkOutMs(2200);
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }));
    });
    const range = { startTimeMs: 2200, endTimeMs: 4300 };
    expect(result.current.sortedSegments).toMatchObject([
      { id: parent, cutRanges: [range] },
      { ...range, type: "Interjection", cutRanges: [], invasionOf: parent },
    ]);
    expect(result.current.selectedSegment?.type).toBe("Interjection");
    expect(result.current.markInMs).toBeNull();
    expect(result.current.markOutMs).toBeNull();
    act(() => result.current.undo());
    expect(result.current.sortedSegments).toMatchObject([{ id: parent, cutRanges: [] }]);
    expect(result.current.selectedSegmentId).toBe(parent);
    act(() => result.current.redo());
    await act(async () => result.current.saveConvertedRounds());
    expect(mocks.converterSaveSegments.mock.calls.at(-1)?.[0].segments).toMatchObject([
      { type: "Normal", cutRanges: [range] },
      { ...range, type: "Interjection", cutRanges: [] },
    ]);
  });
  it("never removes an entire round or applies half an invasion when extraction fails", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("lake", { endTime: 5000 })]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("lake"));
    act(() => {
      result.current.setDurationMs(6000);
      result.current.setAllowOverlappingSegments(false);
    });
    for (const [a, b] of [
      [0, 5000],
      [50, 100],
      [500, 5500],
      [2000, 3000],
    ]) {
      act(() => {
        result.current.setMarkInMs(a);
        result.current.setMarkOutMs(b);
      });
      act(() => {
        result.current.extractInvasion();
      });
      expect(result.current.error).toBeTruthy();
      expect(result.current.sortedSegments).toMatchObject([
        { startTimeMs: 0, endTimeMs: 5000, cutRanges: [] },
      ]);
      expect(result.current.markInMs).toBe(a);
    }
    act(() => result.current.setMarkInMs(0));
    act(() => {
      result.current.extractInvasion();
    });
    expect(result.current.sortedSegments).toMatchObject([
      { type: "Interjection", startTimeMs: 0, endTimeMs: 3000 },
      { type: "Normal", startTimeMs: 3000, endTimeMs: 5000 },
    ]);
  });
  it("cancels a source change if an edit fails to persist during lookup", async () => {
    const rounds = [makeInstalledRound("a"), makeInstalledRound("b")];
    mocks.db.round.findInstalled.mockResolvedValue(rounds);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    const lookup = deferred<typeof rounds>();
    mocks.db.round.findInstalled.mockReturnValueOnce(lookup.promise);
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.selectRoundAndEdit("b");
    });
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("full");
    });
    act(() => result.current.setHeroName("Unsaved"));
    write.mockRestore();
    await act(async () => {
      lookup.resolve(rounds);
      await pending;
    });
    expect(result.current.heroName).toBe("Unsaved");
    expect(result.current.draft.status).toBe("failed");
    act(() => result.current.setHeroName("Round a"));
    expect(result.current.draft.status).toBe("saved");
  });
  it("preserves edits made before recovery of a damaged journal", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => result.current.setHeroName("Previous"));
    act(() => result.current.goToSelectStep());
    const key = Object.keys(localStorage).find((k) => k.startsWith("converter.v1:"))!;
    const original = localStorage.getItem(key)!;
    localStorage.setItem(key, "{");
    await act(async () => result.current.selectRoundAndEdit("a"));
    expect(result.current.draft.status).toBe("unreadable");
    act(() => result.current.setHeroName("New work"));
    localStorage.setItem(key, original);
    act(() => result.current.draft.retry());
    expect(result.current.heroName).toBe("New work");
    expect(result.current.draft.history.some((r) => r.draft.heroName === "Previous")).toBe(true);
  });
  it("refreshes untouched installed rounds and keeps edited drafts", async () => {
    const { result } = renderHook(() => useConverterState(options));
    for (const endTime of [1000, 2000, 3000]) {
      mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a", { endTime })]);
      await act(async () => result.current.selectRoundAndEdit("a"));
      expect(result.current.sortedSegments[0].endTimeMs).toBe(Math.min(endTime, 2000));
      if (endTime === 2000) act(() => result.current.setHeroName("My edit"));
      if (endTime === 3000) expect(result.current.heroName).toBe("My edit");
      act(() => result.current.goToSelectStep());
    }
  });
  it("waits for the replacement script before publishing and cancels if it changes again", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    mocks.loadFunscriptTimeline.mockResolvedValueOnce({ actions: [{ at: 0, pos: 50 }] });
    await act(async () => {
      result.current.setDurationMs(1000);
      result.current.attachEroScriptsFunscript("A");
    });
    expect(result.current.funscriptActions).toHaveLength(1);
    const loading = deferred<null>();
    mocks.loadFunscriptTimeline.mockReturnValue(loading.promise);
    act(() => result.current.attachEroScriptsFunscript("B"));
    expect(result.current.funscriptActions).toHaveLength(0);
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.saveConvertedRounds();
    });
    expect(result.current.isSaving).toBe(true);
    expect(mocks.converterSaveSegments).not.toHaveBeenCalled();
    act(() => result.current.attachEroScriptsFunscript("C"));
    await act(async () => {
      loading.resolve(null);
      await pending;
    });
    expect(mocks.converterSaveSegments).not.toHaveBeenCalled();
    expect(result.current.isSaving).toBe(false);
  });
  it("ignores an older conversion after changing attachments", async () => {
    const { result } = renderHook(() => useConverterState(options));
    const conversion = deferred<{ funscriptUri: string }>();
    mocks.convertScript.mockReturnValueOnce(conversion.promise);
    act(() => result.current.attachEroScriptsFunscript("A"));
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.convertAttachedFunscriptToHardMode();
    });
    act(() => result.current.attachEroScriptsFunscript("B"));
    await act(async () => {
      conversion.resolve({ funscriptUri: "A-hard" });
      await pending;
    });
    expect(result.current.funscriptUri).toBe("B");
    expect(result.current.isConvertingHardMode).toBe(false);
  });
  it("does not reopen an editor after leaving during an adjacent source lookup", async () => {
    const rounds = [makeInstalledRound("a"), makeInstalledRound("b")];
    mocks.db.round.findInstalled.mockResolvedValue(rounds);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    const lookup = deferred<typeof rounds>();
    mocks.db.round.findInstalled.mockReturnValueOnce(lookup.promise);
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.loadNextUnconvertedRound();
      result.current.goToSelectStep();
    });
    await act(async () => {
      lookup.resolve(rounds);
      await pending;
    });
    expect(result.current.step).toBe("select");
    expect(result.current.message).toBeNull();
  });
  it("preserves newer manual edits when automatic trimming finishes late", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a", { endTime: 5000 })]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    await act(async () => {
      result.current.setDurationMs(5000);
      result.current.setFunscriptUri("one");
    });
    const lookup = deferred<null>();
    mocks.loadFunscriptTimeline.mockReturnValueOnce(lookup.promise);
    mocks.getActionTrimRange.mockReturnValue({ startTimeMs: 100, endTimeMs: 4000 });
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.trimExistingSegmentsToActions();
    });
    act(() =>
      result.current.setSegmentCustomName(result.current.sortedSegments[0].id, "Manual edit")
    );
    await act(async () => {
      lookup.resolve(null);
      await pending;
    });
    expect(result.current.sortedSegments[0].customName).toBe("Manual edit");
    expect(result.current.isDetecting).toBe(false);
  });
  it("retains published replacement IDs through a failed refresh and an older revision", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    mocks.converterSaveSegments.mockResolvedValue({
      removedSourceRound: true,
      rounds: [{ id: "new" }],
      stats: { created: 1, updated: 0 },
    });
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => {
      result.current.setDurationMs(1000);
      result.current.setHeroName("Edited");
    });
    const earlier = result.current.draft.history.at(-1)!.draft;
    mocks.db.round.findInstalled.mockRejectedValueOnce(Error("offline"));
    await act(async () => result.current.saveConvertedRounds());
    expect(result.current.selectedInstalledId).toBe("new");
    expect(result.current.message).toContain("Saved");
    act(() => result.current.restoreRevision(earlier));
    await act(async () => result.current.saveConvertedRounds());
    expect(mocks.converterSaveSegments.mock.calls.at(-1)?.[0].source.sourceRoundIds).toEqual([
      "new",
    ]);
  });
  it("shows a save confirmation only for a successful publication", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => result.current.setDurationMs(1000));
    const transaction = deferred<{ stats: { created: number; updated: number } }>();
    mocks.converterSaveSegments.mockReturnValueOnce(transaction.promise);
    let request!: Promise<void>;
    act(() => {
      request = result.current.saveConvertedRounds();
    });
    expect(result.current.published).toBe(false);
    await act(async () => {
      transaction.resolve({ stats: { created: 1, updated: 0 } });
      await request;
    });
    expect(result.current.published).toBe(true);
    act(() => result.current.setHeroName("Edited after publication"));
    expect(result.current.published).toBe(false);
    expect(result.current.message ?? "").not.toContain("Saved");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.converterSaveSegments.mockRejectedValueOnce(Error("offline"));
      await act(async () => result.current.saveConvertedRounds());
      expect(result.current.published).toBe(false);
      expect(result.current.error).toBe("offline");
    } finally {
      log.mockRestore();
    }
  });
  it("keeps a valid selected round after undoing a split", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => {
      result.current.setDurationMs(1000);
      result.current.setCurrentTimeMs(500);
    });
    act(() => result.current.splitSegmentAtPlayhead());
    act(() => result.current.setSelectedSegmentId(result.current.sortedSegments[1].id));
    act(() => result.current.undo());
    expect(result.current.selectedSegment?.id).toBe(result.current.sortedSegments[0].id);
  });

  it("recovers independent edits, marks, position and undo after switching identical media and restarting", async () => {
    const options = { minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" };
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("a"),
      makeInstalledRound("b"),
    ]);
    const first = renderHook(() => useConverterState(options));
    await act(async () => first.result.current.selectRoundAndEdit("a"));
    const id = first.result.current.sortedSegments[0].id;
    act(() => {
      first.result.current.setSegmentCustomName(id, "Precision");
      first.result.current.setHeroAuthor("Studio");
      first.result.current.setMarkInMs(250);
      first.result.current.setMarkOutMs(650);
      first.result.current.setDurationMs(1000);
      first.result.current.setCurrentTimeMs(800);
    });
    act(() => first.result.current.addCutFromMarks());
    await act(async () => first.result.current.selectRoundAndEdit("b"));
    expect(first.result.current.sortedSegments[0].cutRanges).toHaveLength(0);
    await act(async () => first.result.current.selectRoundAndEdit("a"));
    expect(first.result.current.sortedSegments[0].cutRanges).toHaveLength(1);
    first.unmount();
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    expect(result.current.heroAuthor).toBe("Studio");
    expect(result.current.currentTimeMs).toBe(800);
    expect(result.current.markInMs).toBe(250);
    expect(result.current.sortedSegments[0].customName).toBe("Precision");
    expect(result.current.sortedSegments[0].cutRanges).toHaveLength(1);
    act(() => result.current.undo());
    expect(result.current.sortedSegments[0].cutRanges).toHaveLength(0);
  });
  it("preserves edits on catalog refresh and resumes a published draft when its old round is gone", async () => {
    const options = { minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" };
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    mocks.converterSaveSegments.mockResolvedValue({
      removedSourceRound: true,
      rounds: [{ id: "saved" }],
      stats: { created: 1, updated: 0 },
    });
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => {
      result.current.setDurationMs(1000);
      result.current.setHeroName("Published");
    });
    await act(async () => result.current.saveConvertedRounds());
    expect(result.current.sortedSegments).toHaveLength(1);
    expect(result.current.durationMs).toBe(1000);
    act(() => result.current.setHeroName("Edited again"));
    act(() => result.current.goToSelectStep());
    mocks.db.round.findInstalled.mockResolvedValue([]);
    const { recentDrafts } = await import("./drafts");
    act(() => result.current.resumeDraft(recentDrafts()[0].draft));
    expect(result.current.heroName).toBe("Edited again");
    expect(result.current.selectedInstalledId).toBe("saved");
    expect(result.current.sortedSegments).toHaveLength(1);
  });
  it("retries a failed playhead write even without another edit", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    await act(async () => result.current.selectRoundAndEdit("a"));
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw Error("full");
    });
    act(() => result.current.setCurrentTimeMs(415));
    expect(result.current.draft.status).toBe("failed");
    write.mockRestore();
    act(() => result.current.draft.retry());
    expect(result.current.draft.status).toBe("saved");
    expect(
      localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("cursor:"))!)
    ).toBe("415");
  });
  it("reports quota failure and retries without losing edits", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a")]);
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    await act(async () => result.current.selectRoundAndEdit("a"));
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("full");
    });
    act(() => result.current.setHeroName("Unsaved"));
    expect(result.current.draft.status).toBe("failed");
    write.mockRestore();
    act(() => result.current.draft.retry());
    expect(result.current.draft.status).toBe("saved");
    expect(result.current.heroName).toBe("Unsaved");
  });
  beforeEach(() => {
    localStorage.clear();
    mocks.db.hero.findMany.mockResolvedValue([]);
    mocks.db.round.findInstalled.mockResolvedValue([]);
    mocks.storeSet.mockResolvedValue(null);
    mocks.converterSaveSegments.mockResolvedValue({
      stats: { created: 1, updated: 0 },
      removedSourceRound: false,
    });
    mocks.loadFunscriptTimeline.mockResolvedValue(null);
    mocks.buildDetectedSegments.mockReturnValue([]);
    mocks.findDetectionSettingsForTargetCount.mockReturnValue({
      status: "failure",
      evaluations: 0,
      closest: null,
    });
    mocks.getActionTrimRange.mockReturnValue(null);
    mocks.storeGet.mockImplementation(async ({ key }: { key: string }) => {
      if (key === CONVERTER_ZOOM_KEY) return "1";
      if (key === CONVERTER_PAUSE_GAP_KEY) return null;
      if (key === CONVERTER_MIN_ROUND_KEY) return null;
      return null;
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("clamps persisted zoom to the lower converter zoom floor", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });
  });

  it("keeps a funscript attached before selecting a local video file", async () => {
    window.electronAPI = {
      file: {
        convertFileSrc: vi.fn((path: string) => `app://media/${encodeURIComponent(path)}`),
      },
      dialog: {
        selectConverterVideoFile: vi.fn().mockResolvedValue("/tmp/source.mp4"),
        selectConverterFunscriptFile: vi.fn().mockResolvedValue("/tmp/source.funscript"),
      },
    } as unknown as typeof window.electronAPI;

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    await act(async () => {
      await result.current.attachLocalFunscript();
    });

    expect(result.current.funscriptUri).toBe("app://media/%2Ftmp%2Fsource.funscript");

    await act(async () => {
      await result.current.selectLocalAndEdit();
    });

    expect(result.current.step).toBe("edit");
    expect(result.current.videoUri).toBe("app://media/%2Ftmp%2Fsource.mp4");
    expect(result.current.funscriptUri).toBe("app://media/%2Ftmp%2Fsource.funscript");
    expect(result.current.message).toBe("Local video loaded.");
    act(() => result.current.goToSelectStep());
    act(() => result.current.attachEroScriptsFunscript("replacement"));
    await act(async () => result.current.selectLocalAndEdit());
    expect(result.current.funscriptUri).toBe("replacement");
    expect(result.current.message).toBe("Draft restored");
  });

  it("splits the segment under the playhead when pressing k", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setCurrentTimeMs(3_000);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k" }));
    });

    expect(result.current.sortedSegments).toHaveLength(2);
    expect(
      result.current.sortedSegments.map((segment) => [segment.startTimeMs, segment.endTimeMs])
    ).toEqual([
      [1_000, 3_000],
      [3_000, 5_000],
    ]);
    expect(result.current.selectedSegmentId).toBe(result.current.sortedSegments[1]?.id ?? null);
    expect(result.current.message).toBe("Split segment at 00:03.00.");
    expect(result.current.error).toBeNull();
  });

  it("adds a cut from marks to the selected segment", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 3_000, endTimeMs: 4_000 },
    ]);
    expect(result.current.message).toBe("Cut added (00:03.00 - 00:04.00).");
    expect(result.current.error).toBeNull();
  });

  it("auto-targets a cut when exactly one segment overlaps and nothing is selected", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setSelectedSegmentId(null);
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.selectedSegmentId).toBeNull();
    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 3_000, endTimeMs: 4_000 },
    ]);
    expect(result.current.error).toBeNull();
  });

  it("rejects a cut when multiple overlapping segments exist and nothing is selected", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(6_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const before = result.current.sortedSegments.map((segment) => ({
      id: segment.id,
      startTimeMs: segment.startTimeMs,
      endTimeMs: segment.endTimeMs,
      cutRanges: segment.cutRanges.map((cut) => ({ ...cut })),
    }));

    act(() => {
      result.current.setSelectedSegmentId(null);
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    const after = result.current.sortedSegments.map((segment) => ({
      id: segment.id,
      startTimeMs: segment.startTimeMs,
      endTimeMs: segment.endTimeMs,
      cutRanges: segment.cutRanges.map((cut) => ({ ...cut })),
    }));

    expect(after).toEqual(before);
    expect(result.current.error).toBe(
      "Select a segment before adding a cut when multiple segments overlap the cut marks."
    );
  });

  it("reopens overlapping hero rounds, isolates their cuts during playback and saves both", async () => {
    const options = { minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" };
    mocks.db.hero.findMany.mockResolvedValue([{ id: "hero", name: "Shared" }]);
    const firstCut = { startTimeMs: 2000, endTimeMs: 6000 };
    const secondCut = { startTimeMs: 5000, endTimeMs: 5500 };
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("a", {
        heroId: "hero",
        startTime: 0,
        endTime: 9000,
        cutRangesJson: JSON.stringify([firstCut]),
      }),
      makeInstalledRound("b", { heroId: "hero", startTime: 4000, endTime: 8000 }),
    ]);
    const { result, unmount } = renderHook(() => useConverterState(options));
    act(() => result.current.setAllowOverlappingSegments(false));
    await act(async () => result.current.selectHeroAndEdit("hero"));
    expect(result.current.allowOverlappingSegments).toBe(true);
    act(() => result.current.setAllowOverlappingSegments(false));
    expect(result.current.allowOverlappingSegments).toBe(true);
    const video = { currentTime: 0, paused: false } as HTMLVideoElement;
    act(() => {
      result.current.videoRef.current = video;
      result.current.setDurationMs(10000);
      result.current.setSelectedSegmentId(result.current.sortedSegments[1].id);
      result.current.setMarkInMs(5000);
      result.current.setMarkOutMs(5500);
    });
    act(() => result.current.addCutFromMarks());
    expect(result.current.error).toBeNull();
    act(() => result.current.syncPreviewTimeMs(3000));
    expect(video.currentTime).toBe(4);
    act(() => result.current.syncPreviewTimeMs(4500));
    expect(result.current.currentTimeMs).toBe(4500);
    act(() => result.current.syncPreviewTimeMs(5100));
    expect(video.currentTime).toBe(5.5);
    act(() => result.current.setSelectedSegmentId(result.current.sortedSegments[0].id));
    act(() => result.current.syncPreviewTimeMs(5100));
    expect(video.currentTime).toBe(6);
    await act(async () => result.current.saveConvertedRounds());
    expect(mocks.converterSaveSegments.mock.calls.at(-1)?.[0]).toMatchObject({
      allowOverlaps: true,
      segments: [{ cutRanges: [firstCut] }, { cutRanges: [secondCut] }],
    });
    unmount();
    const reopened = renderHook(() => useConverterState(options));
    await act(async () => reopened.result.current.selectHeroAndEdit("hero"));
    expect(reopened.result.current.sortedSegments).toMatchObject([
      { cutRanges: [firstCut] },
      { cutRanges: [secondCut] },
    ]);
    expect(reopened.result.current.allowOverlappingSegments).toBe(true);
  });
  it("keeps the outer range and combines cuts when merging nested rounds", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    await waitFor(() => expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC));
    act(() => result.current.setDurationMs(10000));
    const mark = (a: number, b: number) =>
      act(() => {
        result.current.setMarkInMs(a);
        result.current.setMarkOutMs(b);
      });
    mark(0, 10000);
    act(() => result.current.addSegmentFromMarks());
    mark(2000, 4500);
    act(() => result.current.addCutFromMarks());
    mark(1000, 7000);
    act(() => result.current.addSegmentFromMarks());
    mark(3000, 5000);
    act(() => result.current.addCutFromMarks());
    act(() => result.current.mergeSegmentWithNext(result.current.sortedSegments[0].id));
    expect(result.current.sortedSegments).toMatchObject([
      { startTimeMs: 0, endTimeMs: 10000, cutRanges: [{ startTimeMs: 2000, endTimeMs: 5000 }] },
    ]);
    mark(0, 3000);
    act(() => result.current.addCutFromMarks());
    expect(result.current.sortedSegments).toMatchObject([
      { startTimeMs: 5000, endTimeMs: 10000, cutRanges: [] },
    ]);
    act(() => result.current.undo());
    expect(result.current.sortedSegments[0].cutRanges).toHaveLength(1);
  });
  it("applies a cut only to the explicitly selected overlapping segment", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(6_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const first = result.current.sortedSegments[0];
    const second = result.current.sortedSegments[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    const untouchedSecond = {
      startTimeMs: second!.startTimeMs,
      endTimeMs: second!.endTimeMs,
      cutRanges: second!.cutRanges.map((cut) => ({ ...cut })),
    };

    act(() => {
      result.current.setSelectedSegmentId(first!.id);
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 4_000, endTimeMs: 5_000 },
    ]);
    expect(result.current.sortedSegments[1]).toMatchObject(untouchedSecond);
    expect(result.current.error).toBeNull();
  });

  it("rejects a cut when the selected segment does not overlap the marks", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(2_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const before = result.current.sortedSegments.map((segment) => ({
      id: segment.id,
      startTimeMs: segment.startTimeMs,
      endTimeMs: segment.endTimeMs,
      cutRanges: segment.cutRanges.map((cut) => ({ ...cut })),
    }));

    act(() => {
      result.current.setSelectedSegmentId(result.current.sortedSegments[0]?.id ?? null);
      result.current.setMarkInMs(4_100);
      result.current.setMarkOutMs(4_900);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    const after = result.current.sortedSegments.map((segment) => ({
      id: segment.id,
      startTimeMs: segment.startTimeMs,
      endTimeMs: segment.endTimeMs,
      cutRanges: segment.cutRanges.map((cut) => ({ ...cut })),
    }));

    expect(after).toEqual(before);
    expect(result.current.error).toBe("Cut marks must overlap the selected segment.");
  });

  it("adds a cut from local segment marks to the explicit segment", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const segmentId = result.current.sortedSegments[0]?.id;
    expect(segmentId).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(3_000);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(segmentId!);
    });
    act(() => {
      result.current.setCurrentTimeMs(4_000);
    });
    act(() => {
      result.current.setSegmentCutMarkOut(segmentId!);
    });
    act(() => {
      result.current.addCutToSegmentFromLocalMarks(segmentId!);
    });

    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 3_000, endTimeMs: 4_000 },
    ]);
    expect(result.current.segmentCutMarks[segmentId!]).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it("applies a local cut only to the targeted segment when overlaps exist", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(6_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });
    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(8_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const [first, second] = result.current.sortedSegments;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(4_000);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(first!.id);
    });
    act(() => {
      result.current.setCurrentTimeMs(5_000);
    });
    act(() => {
      result.current.setSegmentCutMarkOut(first!.id);
    });
    act(() => {
      result.current.addCutToSegmentFromLocalMarks(first!.id);
    });

    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 4_000, endTimeMs: 5_000 },
    ]);
    expect(result.current.sortedSegments[1]?.cutRanges).toEqual([]);
  });

  it("trims a segment from local cut marks that touch the start boundary", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const segmentId = result.current.sortedSegments[0]?.id;
    expect(segmentId).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(1_000);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(segmentId!);
    });
    act(() => {
      result.current.setCurrentTimeMs(3_000);
    });
    act(() => {
      result.current.setSegmentCutMarkOut(segmentId!);
    });
    act(() => {
      result.current.addCutToSegmentFromLocalMarks(segmentId!);
    });

    expect(result.current.sortedSegments[0]?.startTimeMs).toBe(3_000);
    expect(result.current.sortedSegments[0]?.cutRanges).toEqual([]);
  });

  it("deletes a segment when local cut marks cover the full segment", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const segmentId = result.current.sortedSegments[0]?.id;
    expect(segmentId).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(2_000);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(segmentId!);
    });
    act(() => {
      result.current.setCurrentTimeMs(8_000);
    });
    act(() => {
      result.current.setSegmentCutMarkOut(segmentId!);
    });
    act(() => {
      result.current.addCutToSegmentFromLocalMarks(segmentId!);
    });

    expect(result.current.sortedSegments).toEqual([]);
    expect(result.current.segmentCutMarks[segmentId!]).toBeUndefined();
    expect(result.current.message).toBe("Segment cut out (00:02.00 - 00:08.00).");
  });

  it("drops local marks when a segment is removed", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });
    act(() => {
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(6_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const [first, second] = result.current.sortedSegments;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(1_500);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(first!.id);
    });
    act(() => {
      result.current.setCurrentTimeMs(4_500);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(second!.id);
    });

    expect(result.current.segmentCutMarks[first!.id]?.markInMs).toBe(1_500);
    expect(result.current.segmentCutMarks[second!.id]?.markInMs).toBe(4_500);

    act(() => {
      result.current.removeSegment(first!.id);
    });

    expect(result.current.segmentCutMarks[first!.id]).toBeUndefined();
    expect(result.current.segmentCutMarks[second!.id]?.markInMs).toBe(4_500);
  });

  it("clears local marks when segments are merged", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });
    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(6_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const [first, second] = result.current.sortedSegments;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(1_500);
      result.current.setSegmentCutMarkIn(first!.id);
      result.current.setCurrentTimeMs(4_500);
      result.current.setSegmentCutMarkIn(second!.id);
      result.current.mergeSegmentWithNext(first!.id);
    });

    expect(result.current.segmentCutMarks[first!.id]).toBeUndefined();
    expect(result.current.segmentCutMarks[second!.id]).toBeUndefined();
  });

  it("clears local marks when a segment is split", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(5_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    const segmentId = result.current.sortedSegments[0]?.id;
    expect(segmentId).toBeDefined();

    act(() => {
      result.current.setCurrentTimeMs(2_000);
    });
    act(() => {
      result.current.setSegmentCutMarkIn(segmentId!);
    });
    act(() => {
      result.current.setCurrentTimeMs(3_000);
    });
    act(() => {
      result.current.splitSegmentAtPlayhead();
    });

    expect(result.current.segmentCutMarks[segmentId!]).toBeUndefined();
    expect(result.current.sortedSegments).toHaveLength(2);
  });

  it("rejects overlapping segments while overlap mode is off", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(false);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(7_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    expect(result.current.sortedSegments).toHaveLength(1);
    expect(result.current.error).toBe("Segments must not overlap.");
  });

  it("adds overlapping segments while overlap mode is on", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(7_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    expect(
      result.current.sortedSegments.map((segment) => [segment.startTimeMs, segment.endTimeMs])
    ).toEqual([
      [1_000, 5_000],
      [3_000, 7_000],
    ]);
    expect(result.current.error).toBeNull();
  });

  it("consumes marks after creating a round so C cannot immediately remove it", async () => {
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => {
      result.current.setDurationMs(10000);
      result.current.setMarkInMs(500);
      result.current.setMarkOutMs(8000);
    });
    act(() => result.current.addSegmentFromMarks());
    act(() => result.current.addCutFromMarks());
    expect(result.current.sortedSegments).toHaveLength(1);
    act(() => result.current.removeSegment(result.current.sortedSegments[0].id));
    act(() => result.current.undo());
    expect(result.current.selectedSegment?.startTimeMs).toBe(500);
  });
  it("targets the latest cut in Trim after normalization and reopening", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([makeInstalledRound("a", { endTime: 10000 })]);
    const { result } = renderHook(() => useConverterState(options));
    await act(async () => result.current.selectRoundAndEdit("a"));
    act(() => result.current.setDurationMs(10000));
    for (const [a, b] of [
      [1000, 2000],
      [5000, 6000],
      [5500, 7000],
    ]) {
      act(() => {
        result.current.setMarkInMs(a);
        result.current.setMarkOutMs(b);
      });
      act(() => result.current.addCutFromMarks());
    }
    const selected = () =>
      result.current.selectedSegment?.cutRanges.find((c) => c.id === result.current.selectedCutId);
    expect(selected()).toMatchObject({ startTimeMs: 5000, endTimeMs: 7000 });
    act(() => result.current.goToSelectStep());
    await act(async () => result.current.selectRoundAndEdit("a"));
    expect(selected()).toMatchObject({ startTimeMs: 5000, endTimeMs: 7000 });
  });
  it("skips cuts while preview playback is running", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const video = {
      currentTime: 0,
      paused: false,
    } as HTMLVideoElement;

    act(() => {
      result.current.videoRef.current = video;
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    act(() => {
      result.current.syncPreviewTimeMs(3_250);
    });

    expect(video.currentTime).toBe(4);
    expect(result.current.currentTimeMs).toBe(4_000);
  });

  it("does not skip cuts in preview when the toggle is disabled", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const video = {
      currentTime: 0,
      paused: false,
    } as HTMLVideoElement;

    act(() => {
      result.current.videoRef.current = video;
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addCutFromMarks();
      result.current.setPreviewSkipsCuts(false);
    });

    act(() => {
      result.current.syncPreviewTimeMs(3_250);
    });

    expect(video.currentTime).toBe(0);
    expect(result.current.currentTimeMs).toBe(3_250);
  });

  it("skips cuts in preview when only a later segment has a cut", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const video = {
      currentTime: 0,
      paused: false,
    } as HTMLVideoElement;

    act(() => {
      result.current.videoRef.current = video;
      result.current.setDurationMs(12_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(6_000);
      result.current.setMarkOutMs(10_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(7_000);
      result.current.setMarkOutMs(8_500);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    act(() => {
      result.current.syncPreviewTimeMs(7_250);
    });

    expect(video.currentTime).toBe(8.5);
    expect(result.current.currentTimeMs).toBe(8_500);
  });

  it("does not auto-skip cuts in preview while paused", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const video = {
      currentTime: 0,
      paused: true,
    } as HTMLVideoElement;

    act(() => {
      result.current.videoRef.current = video;
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(3_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    act(() => {
      result.current.syncPreviewTimeMs(3_250);
    });

    expect(video.currentTime).toBe(0);
    expect(result.current.currentTimeMs).toBe(3_250);
  });

  it("trims the selected segment when a cut reaches its start", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments[0]?.startTimeMs).toBe(3_000);
    expect(result.current.sortedSegments[0]?.endTimeMs).toBe(8_000);
    expect(result.current.sortedSegments[0]?.cutRanges).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  it("removes the selected segment when a cut covers it completely", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments).toEqual([]);
    expect(result.current.message).toBe("Segment cut out (00:02.00 - 00:08.00).");
    expect(result.current.error).toBeNull();
  });

  it("removes only the selected overlapping segment when a cut covers it completely", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(6_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(9_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const remainingSegmentId = result.current.sortedSegments[1]?.id ?? null;

    act(() => {
      result.current.setSelectedSegmentId(result.current.sortedSegments[0]?.id ?? null);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(7_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments).toHaveLength(1);
    expect(result.current.sortedSegments[0]?.id).toBe(remainingSegmentId);
    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 4_000,
      endTimeMs: 9_000,
      cutRanges: [],
    });
    expect(result.current.error).toBeNull();
  });

  it("trims only the selected overlapping segment when a cut reaches its start", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(8_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(9_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const overlappingUntouched = {
      startTimeMs: result.current.sortedSegments[1]?.startTimeMs,
      endTimeMs: result.current.sortedSegments[1]?.endTimeMs,
      cutRanges: result.current.sortedSegments[1]?.cutRanges.map((cut) => ({ ...cut })) ?? [],
    };

    act(() => {
      result.current.setSelectedSegmentId(result.current.sortedSegments[0]?.id ?? null);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addCutFromMarks();
    });

    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 3_000,
      endTimeMs: 8_000,
      cutRanges: [],
    });
    expect(result.current.sortedSegments[1]).toMatchObject(overlappingUntouched);
    expect(result.current.error).toBeNull();
  });

  it("selects the next and previous segment with wrapping", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(2_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(4_000);
      result.current.setMarkOutMs(5_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    const firstId = result.current.sortedSegments[0]?.id ?? null;
    const secondId = result.current.sortedSegments[1]?.id ?? null;
    expect(result.current.selectedSegmentId).toBe(secondId);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n" }));
    });
    expect(result.current.selectedSegmentId).toBe(firstId);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "N", shiftKey: true }));
    });
    expect(result.current.selectedSegmentId).toBe(secondId);
  });

  it("selects the segment under the playhead with p", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setSelectedSegmentId(null);
      result.current.setCurrentTimeMs(2_500);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p" }));
    });

    expect(result.current.selectedSegmentId).toBe(result.current.sortedSegments[0]?.id ?? null);
    expect(result.current.error).toBeNull();
  });

  it("jumps to the selected segment boundaries with home and end", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setCurrentTimeMs(2_500);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    });
    expect(result.current.currentTimeMs).toBe(4_000);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
    });
    expect(result.current.currentTimeMs).toBe(1_000);
  });

  it("moves selected segment boundaries to the playhead with s and e", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setCurrentTimeMs(2_000);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s" }));
    });

    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 2_000,
      endTimeMs: 4_000,
    });

    act(() => {
      result.current.setCurrentTimeMs(3_500);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "e" }));
    });

    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 2_000,
      endTimeMs: 3_500,
    });
  });

  it("allows boundary shortcuts to cross neighboring segments only when overlap mode is on", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(false);
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(5_000);
      result.current.setMarkOutMs(7_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setSelectedSegmentId(result.current.sortedSegments[1]?.id ?? null);
      result.current.setCurrentTimeMs(2_000);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s" }));
    });

    expect(result.current.sortedSegments[1]).toMatchObject({
      startTimeMs: 3_000,
      endTimeMs: 7_000,
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setCurrentTimeMs(2_000);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s" }));
    });

    expect(result.current.sortedSegments[1]).toMatchObject({
      startTimeMs: 2_000,
      endTimeMs: 7_000,
    });
  });

  it("merges the selected segment with the next one when pressing m", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(2_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setMarkInMs(2_000);
      result.current.setMarkOutMs(4_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setSelectedSegmentId(result.current.sortedSegments[0]?.id ?? null);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "m" }));
    });

    expect(result.current.sortedSegments).toHaveLength(1);
    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 1_000,
      endTimeMs: 4_000,
    });
  });

  it("runs and applies auto-detection shortcuts", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({ actions: [{ at: 1000, pos: 50 }] });
    mocks.buildDetectedSegments.mockReturnValue([
      {
        id: "detected-1",
        startTimeMs: 1_000,
        endTimeMs: 3_000,
        type: "Normal",
        bpm: null,
        difficulty: null,
        bpmOverride: false,
        difficultyOverride: false,
      },
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/test.funscript");
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    });

    await waitFor(() => {
      expect(mocks.buildDetectedSegments).toHaveBeenCalled();
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "A", shiftKey: true }));
    });

    expect(result.current.sortedSegments).toHaveLength(1);
  });

  it("passes auto-trim and its allowance to pause detection", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 2_000, pos: 20 },
        { at: 3_000, pos: 80 },
      ],
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });
    expect(result.current.trimAllowanceDraft).toBe("1000");

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/test.funscript");
      result.current.setAutoTrimRounds(true);
      result.current.setTrimAllowanceDraft("1250");
    });

    await act(async () => {
      await result.current.runAutoDetect();
    });

    expect(mocks.buildDetectedSegments).toHaveBeenCalledWith(
      expect.objectContaining({
        autoTrimRounds: true,
        trimAllowanceMs: 1_250,
      })
    );
  });

  it("trims existing sections from the button action", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 2_000, pos: 20 },
        { at: 4_000, pos: 80 },
      ],
    });
    mocks.getActionTrimRange.mockReturnValue({
      startTimeMs: 1_000,
      endTimeMs: 5_000,
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/test.funscript");
      result.current.setMarkInMs(0);
      result.current.setMarkOutMs(10_000);
    });
    act(() => {
      result.current.addSegmentFromMarks();
    });

    await act(async () => {
      await result.current.trimExistingSegmentsToActions();
    });

    expect(mocks.getActionTrimRange).toHaveBeenCalledWith(
      expect.objectContaining({
        startTimeMs: 0,
        endTimeMs: 10_000,
        allowanceMs: 1_000,
      })
    );
    expect(result.current.sortedSegments[0]).toMatchObject({
      startTimeMs: 1_000,
      endTimeMs: 5_000,
    });
    expect(result.current.message).toBe("Trimmed 1 existing section.");
  });

  it("saves converted rounds with ctrl/cmd+s", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setHeroName("Hero");
      result.current.setCurrentTimeMs(0);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => {
      result.current.setVideoUri("file:///tmp/test.mp4");
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
    });

    await waitFor(() => {
      expect(mocks.converterSaveSegments).toHaveBeenCalled();
    });
  });

  it("sends overlap mode when saving", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setAllowOverlappingSegments(true);
      result.current.setDurationMs(10_000);
      result.current.setHeroName("Hero");
      result.current.setVideoUri("file:///tmp/test.mp4");
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    await act(async () => {
      await result.current.saveConvertedRounds();
    });

    const input = mocks.converterSaveSegments.mock.calls.at(-1)?.[0];
    expect(input.allowOverlaps).toBe(true);
  });

  it("sends every loaded hero source round when saving a merged hero edit", async () => {
    mocks.db.hero.findMany.mockResolvedValue([
      { id: "hero-1", name: "Millionaire", author: "Host", description: "Quiz" },
    ]);
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("round-1", {
        heroId: "hero-1",
        hero: { id: "hero-1", name: "Millionaire", author: "Host", description: "Quiz" },
        name: "Round 1",
        startTime: 0,
        endTime: 1_000,
      }),
      makeInstalledRound("round-2", {
        heroId: "hero-1",
        hero: { id: "hero-1", name: "Millionaire", author: "Host", description: "Quiz" },
        name: "Round 2",
        startTime: 1_000,
        endTime: 2_000,
      }),
      makeInstalledRound("round-3", {
        heroId: "hero-1",
        hero: { id: "hero-1", name: "Millionaire", author: "Host", description: "Quiz" },
        name: "Round 3",
        startTime: 2_000,
        endTime: 3_000,
      }),
      makeInstalledRound("round-4", {
        heroId: "hero-1",
        hero: { id: "hero-1", name: "Millionaire", author: "Host", description: "Quiz" },
        name: "Round 4",
        startTime: 3_000,
        endTime: 4_000,
      }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    await act(async () => {
      await result.current.selectHeroAndEdit("hero-1");
    });

    act(() => {
      result.current.setDurationMs(4_000);
    });

    act(() => {
      result.current.mergeSegmentWithNext(result.current.sortedSegments[0]?.id ?? "");
    });

    await act(async () => {
      await result.current.saveConvertedRounds();
    });

    await waitFor(() => {
      expect(mocks.converterSaveSegments).toHaveBeenCalled();
    });
    const input = mocks.converterSaveSegments.mock.calls.at(-1)?.[0];
    expect(input.source.sourceRoundIds).toEqual(["round-1", "round-2", "round-3", "round-4"]);
    expect(input.source.removeSourceRound).toBe(true);
    expect(input.segments).toHaveLength(3);
  });

  it("sends the selected source round when saving a single installed round edit", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("round-1", {
        name: "Standalone Round",
        startTime: 1_000,
        endTime: 3_000,
      }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    await act(async () => {
      await result.current.selectRoundAndEdit("round-1");
    });

    await waitFor(() => {
      expect(result.current.selectedInstalledOption?.id).toBe("round-1");
    });

    act(() => {
      result.current.setDurationMs(3_000);
    });

    await waitFor(() => {
      expect(result.current.canSave).toBe(true);
    });

    await act(async () => {
      await result.current.saveConvertedRounds();
    });

    const input = mocks.converterSaveSegments.mock.calls.at(-1)?.[0];
    expect(input.source.sourceRoundIds).toEqual(["round-1"]);
    expect(input.source.removeSourceRound).toBe(true);
    expect(input.segments[0].cutRanges).toEqual([]);
  });

  it("applies adaptive pause detection only when explicitly requested", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("round-1", {
        name: "Standalone Round",
        startTime: 0,
        endTime: 360_000,
        resources: [
          {
            id: "resource-round-1",
            videoUri: "file:///tmp/source.mp4",
            funscriptUri: "file:///tmp/source.funscript",
            disabled: false,
          },
        ],
      }),
    ]);
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 20 },
        { at: 170_000, pos: 80 },
        { at: 180_000, pos: 20 },
        { at: 350_000, pos: 80 },
      ],
    });
    mocks.findAdaptiveDetectionSettings.mockReturnValue({
      pauseGapMs: 5_000,
      minRoundMs: 120_000,
      evaluations: 10,
      segments: [
        { startTimeMs: 0, endTimeMs: 175_000, type: "Normal" },
        { startTimeMs: 175_000, endTimeMs: 355_000, type: "Normal" },
      ],
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    await act(async () => {
      await result.current.selectRoundAndEdit("round-1");
    });
    act(() => result.current.setDurationMs(360_000));

    expect(mocks.findAdaptiveDetectionSettings).not.toHaveBeenCalled();
    expect(result.current.sortedSegments).toHaveLength(1);

    await act(async () => {
      await result.current.runAdaptiveAutoDetectAndApply();
    });

    await waitFor(() => {
      expect(result.current.sortedSegments).toHaveLength(2);
    });
    expect(result.current.sortedSegments.every((segment) => !segment.excludeFromNumbering)).toBe(
      true
    );
    expect(result.current.message).toBe("Adaptively detected and applied 2 rounds.");
  });

  it("uses linked hero metadata instead of a navigation-prefilled name", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("round-1", {
        name: "Standalone Round",
        heroId: "hero-1",
        hero: {
          id: "hero-1",
          name: "Linked Hero",
          author: "Linked Author",
          description: "Linked Description",
        },
      }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({
        minimumVideoLengthMinutes: 0,
        sourceRoundId: "",
        heroName: "Wrong Prefill",
      })
    );
    await act(async () => {
      await result.current.selectRoundAndEdit("round-1");
    });

    await waitFor(() => expect(result.current.heroName).toBe("Linked Hero"));
    expect(result.current.heroAuthor).toBe("Linked Author");
    expect(result.current.heroDescription).toBe("Linked Description");
  });

  it("loads and saves installed round cuts", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("round-1", {
        name: "Cut Round",
        startTime: 1_000,
        endTime: 9_000,
        cutRangesJson: JSON.stringify([{ startTimeMs: 3_000, endTimeMs: 4_000 }]),
      }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    await act(async () => {
      await result.current.selectRoundAndEdit("round-1");
    });

    await waitFor(() => {
      expect(result.current.selectedInstalledOption?.id).toBe("round-1");
    });

    expect(result.current.sortedSegments[0]?.cutRanges).toMatchObject([
      { startTimeMs: 3_000, endTimeMs: 4_000 },
    ]);

    act(() => {
      result.current.setDurationMs(10_000);
    });

    await waitFor(() => {
      expect(result.current.canSave).toBe(true);
    });

    await act(async () => {
      await result.current.saveConvertedRounds();
    });

    const input = mocks.converterSaveSegments.mock.calls.at(-1)?.[0];
    expect(input.segments[0].cutRanges).toEqual([{ startTimeMs: 3_000, endTimeMs: 4_000 }]);
  });

  it("does not send replacement source rounds for local saves", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setSourceMode("local");
      result.current.setDurationMs(10_000);
      result.current.setHeroName("Local Hero");
      result.current.setVideoUri("file:///tmp/local.mp4");
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(3_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    await act(async () => {
      await result.current.saveConvertedRounds();
    });

    const input = mocks.converterSaveSegments.mock.calls.at(-1)?.[0];
    expect(input.source.sourceRoundIds).toEqual([]);
    expect(input.source.removeSourceRound).toBe(false);
  });

  it("clears overlay, marks, then selection with escape", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(2_000);
    });

    act(() => {
      result.current.addSegmentFromMarks();
    });

    act(() => result.current.showHotkeysOverlay());
    expect(result.current.showHotkeys).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.showHotkeys).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.markInMs).toBeNull();
    expect(result.current.markOutMs).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.selectedSegmentId).toBeNull();
  });

  it("shows and hides the shortcut overlay explicitly and via the toggle shortcut", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => result.current.showHotkeysOverlay());
    expect(result.current.showHotkeys).toBe(true);

    act(() => {
      result.current.hideHotkeysOverlay();
    });
    expect(result.current.showHotkeys).toBe(false);

    act(() => {
      result.current.showHotkeysOverlay();
    });
    expect(result.current.showHotkeys).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
    });
    expect(result.current.showHotkeys).toBe(false);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
    });
    expect(result.current.showHotkeys).toBe(true);
  });

  it("ignores shortcuts while an input is focused", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setMarkInMs(1_000);
      result.current.setMarkOutMs(5_000);
    });

    const input = document.createElement("input");
    document.body.appendChild(input);

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(result.current.sortedSegments).toHaveLength(0);
    input.remove();
  });

  it("loads next and previous unconverted standalone rounds", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("one", { name: "One", heroId: null }),
      makeInstalledRound("hero-round", { name: "Hero Round", heroId: "hero-1" }),
      makeInstalledRound("two", { name: "Two", heroId: null }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.installedSourceOptions).toHaveLength(2);
    });

    await act(async () => {
      await result.current.selectRoundAndEdit("one", { silent: true });
    });

    await act(async () => {
      await result.current.loadNextUnconvertedRound();
    });

    expect(result.current.selectedInstalledId).toBe("two");
    expect(result.current.selectedSourceInfo?.name).toBe("Two");

    await act(async () => {
      await result.current.loadPreviousUnconvertedRound();
    });

    expect(result.current.selectedInstalledId).toBe("one");
    expect(result.current.selectedSourceInfo?.name).toBe("One");
  });

  it.each(["next", "previous"])(
    "continues %s in the filtered queue after replacing its middle source",
    async (direction) => {
      const rounds = ["Lake 10", "Lake 1", "Lake 2", "Pine"].map((name) =>
        makeInstalledRound(name, { name })
      );
      mocks.db.round.findInstalled.mockResolvedValue(rounds);
      mocks.converterSaveSegments.mockResolvedValue({
        removedSourceRound: true,
        rounds: [{ id: "saved" }],
        stats: { created: 1, updated: 0 },
      });
      const { result } = renderHook(() => useConverterState(options));
      await waitFor(() => expect(result.current.installedSourceOptions.length).toBe(4));
      act(() =>
        result.current.setSourceFilters({ query: "lake", script: "missing", order: "match" })
      );
      await act(async () => result.current.selectRoundAndEdit("Lake 2"));
      expect(result.current.unconvertedPositionLabel).toBe("Unconverted 2/3");
      act(() => result.current.setDurationMs(1000));
      mocks.db.round.findInstalled.mockResolvedValue(rounds.filter((row) => row.id !== "Lake 2"));
      await act(async () => result.current.saveConvertedRounds());
      expect(result.current.unconvertedSourceOptions.map((r) => r.id)).toEqual([
        "Lake 1",
        "Lake 10",
      ]);
      await act(async () =>
        direction === "next"
          ? result.current.loadNextUnconvertedRound()
          : result.current.loadPreviousUnconvertedRound()
      );
      expect(result.current.selectedSourceInfo?.id).toBe(
        direction === "next" ? "Lake 10" : "Lake 1"
      );
    }
  );
  it("reports when no unconverted candidates exist", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    await act(async () => {
      await result.current.loadNextUnconvertedRound();
    });

    expect(result.current.error).toBe("No unconverted rounds are available.");
  });

  it("releases stale button focus and blocks repeated or modified activation", () => {
    renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    const button = document.createElement("button");
    document.body.appendChild(button);
    const press = (key: string, options: KeyboardEventInit = {}) =>
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })
      );
    try {
      button.focus();
      expect(press("Enter")).toBe(true);
      expect(press("Enter", { repeat: true })).toBe(false);
      expect(press("Enter", { shiftKey: true })).toBe(false);
      act(() => {
        expect(press(" ", { shiftKey: true })).toBe(false);
      });
      button.focus();
      act(() => {
        press("i");
      });
      expect(document.activeElement).not.toBe(button);
    } finally {
      button.remove();
    }
  });

  it("leaves typing, composing and word navigation alone and lets Escape exit", () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    try {
      for (const options of [
        { key: "ArrowLeft", altKey: true },
        { key: "i" },
        { key: "z", ctrlKey: true },
        { key: "t", altKey: true, isComposing: true },
      ]) {
        expect(
          input.dispatchEvent(
            new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true })
          )
        ).toBe(true);
      }
      expect(result.current.markInMs).toBeNull();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement).not.toBe(input);
    } finally {
      input.remove();
    }
  });
  it("focuses target count with Alt+T even when an input is focused", async () => {
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const focus = vi.fn();
    const select = vi.fn();
    result.current.targetSegmentCountInputRef.current = {
      focus,
      select,
    } as unknown as HTMLInputElement;

    const input = document.createElement("input");
    document.body.appendChild(input);

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "t", altKey: true, bubbles: true }));
    });

    expect(focus).toHaveBeenCalled();
    expect(select).toHaveBeenCalled();
    input.remove();
  });

  it("loads adjacent unconverted rounds with alt arrows while target count is focused", async () => {
    mocks.db.round.findInstalled.mockResolvedValue([
      makeInstalledRound("one", { name: "One", heroId: null }),
      makeInstalledRound("two", { name: "Two", heroId: null }),
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.installedSourceOptions).toHaveLength(2);
    });

    await act(async () => {
      await result.current.selectRoundAndEdit("one", { silent: true });
    });

    const input = document.createElement("input");
    document.body.appendChild(input);
    result.current.targetSegmentCountInputRef.current = input;
    input.focus();

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true })
      );
    });

    await waitFor(() => {
      expect(result.current.selectedInstalledId).toBe("two");
    });

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true })
      );
    });

    await waitFor(() => {
      expect(result.current.selectedInstalledId).toBe("one");
    });

    input.remove();
  });

  it("runs detection action shortcuts while target count is focused", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 20 },
        { at: 5000, pos: 80 },
      ],
    });
    mocks.buildDetectedSegments.mockReturnValue([
      { startTimeMs: 0, endTimeMs: 10_000, type: "Normal" },
    ]);
    mocks.findDetectionSettingsForTargetCount.mockReturnValue({
      status: "success",
      pauseGapMs: 1200,
      minRoundMs: 2000,
      evaluations: 4,
      segments: [
        { startTimeMs: 0, endTimeMs: 5000, type: "Normal" },
        { startTimeMs: 5000, endTimeMs: 10000, type: "Normal" },
      ],
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    const input = document.createElement("input");
    document.body.appendChild(input);
    result.current.targetSegmentCountInputRef.current = input;
    input.focus();

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/source.funscript");
      result.current.setTargetSegmentCountDraft("2");
    });

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    });

    await waitFor(() => {
      expect(result.current.detectedSegments).toHaveLength(1);
    });

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
    });

    await waitFor(() => {
      expect(result.current.detectedSegments).toHaveLength(2);
    });

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "A", shiftKey: true, bubbles: true })
      );
    });

    expect(result.current.sortedSegments).toHaveLength(2);
    input.remove();
  });

  it("sets min round to 60 seconds and applies pause detection from the enter fast path", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 20 },
        { at: 65_000, pos: 80 },
      ],
    });
    mocks.buildDetectedSegments.mockReturnValue([
      { startTimeMs: 0, endTimeMs: 65_000, type: "Normal" },
      { startTimeMs: 65_000, endTimeMs: 130_000, type: "Normal" },
    ]);

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(130_000);
      result.current.setFunscriptUri("file:///tmp/source.funscript");
    });

    await act(async () => {
      await result.current.runThreeMinutePauseDetectAndApply();
    });

    expect(mocks.buildDetectedSegments).toHaveBeenCalledWith(
      expect.objectContaining({ minRoundMs: 60_000 })
    );
    expect(result.current.minRoundDraft).toBe("60000");
    expect(result.current.sortedSegments).toHaveLength(2);
    expect(result.current.message).toBe("Applied 2 detected segments with a 60 second minimum.");
  });

  it("runs target detection from shortcut and updates suggestions on success", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({
      actions: [
        { at: 0, pos: 20 },
        { at: 5000, pos: 80 },
      ],
    });
    mocks.findDetectionSettingsForTargetCount.mockReturnValue({
      status: "success",
      pauseGapMs: 1200,
      minRoundMs: 2000,
      evaluations: 4,
      segments: [
        { startTimeMs: 0, endTimeMs: 5000, type: "Normal" },
        { startTimeMs: 5000, endTimeMs: 10000, type: "Normal" },
      ],
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/source.funscript");
      result.current.setTargetSegmentCountDraft("2");
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    });

    await waitFor(() => {
      expect(result.current.detectedSegments).toHaveLength(2);
    });
    expect(result.current.pauseGapDraft).toBe("1200");
    expect(result.current.minRoundDraft).toBe("2000");
    expect(result.current.message).toBe("Detected exactly 2 target segments after 4 attempts.");
  });

  it("leaves previous target suggestions untouched on failure", async () => {
    mocks.loadFunscriptTimeline.mockResolvedValue({ actions: [] });
    mocks.findDetectionSettingsForTargetCount.mockReturnValueOnce({
      status: "success",
      pauseGapMs: 1200,
      minRoundMs: 2000,
      evaluations: 4,
      segments: [{ startTimeMs: 0, endTimeMs: 10000, type: "Normal" }],
    });

    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    await waitFor(() => {
      expect(result.current.zoomPxPerSec).toBe(MIN_ZOOM_PX_PER_SEC);
    });

    act(() => {
      result.current.setDurationMs(10_000);
      result.current.setFunscriptUri("file:///tmp/source.funscript");
      result.current.setTargetSegmentCountDraft("1");
    });

    await act(async () => {
      await result.current.runTargetCountAutoDetect();
    });

    const previousSuggestions = result.current.detectedSegments;
    mocks.findDetectionSettingsForTargetCount.mockReturnValueOnce({
      status: "failure",
      evaluations: 8,
      closest: { pauseGapMs: 900, minRoundMs: 1000, segmentCount: 2 },
    });

    act(() => {
      result.current.setTargetSegmentCountDraft("3");
    });

    await act(async () => {
      await result.current.runTargetCountAutoDetect();
    });

    expect(result.current.detectedSegments).toBe(previousSuggestions);
    expect(result.current.error).toContain("Could not detect exactly 3 segments");
  });

  it("ignores a superseded round lookup and scopes errors to the source tab", async () => {
    let resolveSlow: (rounds: unknown[]) => void = () => {};
    mocks.db.round.findInstalled.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSlow = resolve))
    );
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    // Slow lookup for a missing round, then a newer hero selection fails fast.
    let slow: Promise<void> = Promise.resolve();
    act(() => {
      slow = result.current.selectRoundAndEdit("missing-round");
    });
    await act(async () => {
      await result.current.selectHeroAndEdit("missing-hero");
    });
    expect(result.current.error).toBe("Hero not found.");

    // The stale round result arrives late and must not replace the newer error.
    await act(async () => {
      resolveSlow([]);
      await slow;
    });
    expect(result.current.error).toBe("Hero not found.");

    // Switching source tabs clears the error.
    act(() => {
      result.current.resetSourceSelection();
    });
    expect(result.current.error).toBeNull();
  });

  it("drops a pending lookup's error after the source tab changes", async () => {
    let resolveSlow: (rounds: unknown[]) => void = () => {};
    mocks.db.round.findInstalled.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSlow = resolve))
    );
    const { result } = renderHook(() =>
      useConverterState({ minimumVideoLengthMinutes: 0, sourceRoundId: "", heroName: "" })
    );

    let slow: Promise<void> = Promise.resolve();
    act(() => {
      slow = result.current.selectRoundAndEdit("missing-round");
    });
    act(() => {
      result.current.resetSourceSelection();
    });
    await act(async () => {
      resolveSlow([]);
      await slow;
    });
    expect(result.current.error).toBeNull();
  });
});
