import { useLayoutEffect, useRef, useState } from "react";
import type { SelectedSourceInfo } from "./useConverterState";
import type { SegmentDraft, SegmentCutMarkDraft } from "./types";

export type CutDraft = {
  source: NonNullable<SelectedSourceInfo>;
  sourceRoundIdsToReplace: string[];
  videoUri: string;
  funscriptUri: string | null;
  funscriptOffsetMs?: number | null;
  invertFunscript?: boolean;
  heroName: string;
  heroAuthor: string;
  heroDescription: string;
  segments: SegmentDraft[];
  selectedCutId?: string | null;
  selectedSegmentId: string | null;
  markInMs: number | null;
  markOutMs: number | null;
  segmentCutMarks: Record<string, SegmentCutMarkDraft>;
  allowOverlappingSegments: boolean;
  deleteSourceRound: boolean;
  detectedSegments: SegmentDraft[];
};
type Revision = { at: number; draft: CutDraft };
const prefix = "converter.v1:";
type Journal = { current: Revision; history: Revision[]; baseline?: string };

// Ignore generated identities, selection and derived metadata when comparing library edits.
function content(d: CutDraft) {
  return JSON.stringify([
    d.heroName,
    d.heroAuthor,
    d.heroDescription,
    d.funscriptUri,
    // Preserve baseline comparisons for older drafts with default timing.
    ...(d.funscriptOffsetMs != null || d.invertFunscript
      ? [d.funscriptOffsetMs ?? null, d.invertFunscript ?? false]
      : []),
    d.sourceRoundIdsToReplace,
    d.deleteSourceRound,
    d.markInMs,
    d.markOutMs,
    d.segmentCutMarks,
    d.detectedSegments,
    d.segments.map((s) => [
      s.startTimeMs,
      s.endTimeMs,
      s.type,
      s.customName,
      s.excludeFromNumbering,
      s.bpmOverride ? s.bpm : null,
      s.difficultyOverride ? s.difficulty : null,
      s.cutRanges.map((c) => [c.startTimeMs, c.endTimeMs]),
    ]),
  ]);
}
function validRevision(r: Revision) {
  const d = r?.draft;
  const validSegment = (s: SegmentDraft) =>
    typeof s?.id === "string" &&
    Number.isFinite(s.startTimeMs) &&
    Number.isFinite(s.endTimeMs) &&
    Array.isArray(s.cutRanges) &&
    s.cutRanges.every((c) => Number.isFinite(c?.startTimeMs) && Number.isFinite(c.endTimeMs));
  return (
    typeof d?.source?.id === "string" &&
    typeof d.source.name === "string" &&
    (d.sourceRoundIdsToReplace === undefined ||
      (Array.isArray(d.sourceRoundIdsToReplace) &&
        d.sourceRoundIdsToReplace.every((id) => typeof id === "string"))) &&
    typeof d.heroAuthor === "string" &&
    typeof d.heroDescription === "string" &&
    (d.funscriptUri === null || typeof d.funscriptUri === "string") &&
    typeof d.videoUri === "string" &&
    typeof d.heroName === "string" &&
    d.segmentCutMarks &&
    Array.isArray(d.segments) &&
    d.segments.every(validSegment) &&
    Array.isArray(d.detectedSegments) &&
    d.detectedSegments.every(validSegment)
  );
}
export function readJournal(key: string): Journal | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const data: Journal = JSON.parse(raw);
  if (
    !validRevision(data.current) ||
    !Array.isArray(data.history) ||
    !data.history.every(validRevision)
  )
    throw new Error("Unreadable draft");
  return data;
}
export function recentDrafts() {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(prefix))
      .flatMap((k) => {
        try {
          const item = readJournal(k);
          return item ? [item.current] : [];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

// Synchronous commit per edit, independent of media events. Playback only updates a small cursor.
export function useCutDraft(
  draft: CutDraft | null,
  time: number,
  restore: (d: CutDraft, history: Revision[], cursor: number) => void,
  fromLibrary = false
) {
  const key = draft
    ? prefix + JSON.stringify([draft.source.kind, draft.source.id, draft.videoUri])
    : "";
  const active = useRef<string | null>(null);
  const journal = useRef<Journal | null>(null);
  const [versions, setVersions] = useState<Revision[]>([]);
  const [cursorFailed, setCursorFailed] = useState(false);
  const [editStatus, setStatus] = useState<"saved" | "failed" | "unreadable">("saved");
  const status = cursorFailed ? "failed" : editStatus;
  const [retry, setRetry] = useState(0);
  const last = useRef("");
  const cursor = useRef(-1);
  const unreadable = useRef<{ key: string; initial: string; attempt: number } | null>(null);
  const hydrated = useRef(false);
  useLayoutEffect(() => {
    if (!key || !draft) {
      active.current = null;
      unreadable.current = null;
      return;
    }
    try {
      if (active.current !== key) {
        const failure = unreadable.current;
        if (failure?.key === key && failure.attempt === retry) return;
        let saved: Journal | null;
        try {
          saved = readJournal(key);
        } catch (error) {
          if (failure?.key !== key) {
            unreadable.current = { key, initial: content(draft), attempt: retry };
            // eslint-disable-next-line react-hooks/set-state-in-effect -- hide the previous source’s history before paint
            setVersions([]);
            throw error;
          }
          // On explicit retry, preserve damaged bytes before allowing a fresh journal.
          const raw = localStorage.getItem(key);
          if (raw !== null) localStorage.setItem("damaged:" + Date.now() + ":" + key, raw);
          saved = null;
        }
        const keepEdits = failure?.key === key && failure.initial !== content(draft);
        unreadable.current = null;
        const fresh =
          fromLibrary &&
          saved?.baseline !== undefined &&
          saved.baseline !== content(draft) &&
          saved.baseline === content(saved.current.draft);
        if (fresh && saved) saved.baseline = content(draft);
        const position =
          saved && !fresh && !keepEdits ? Number(localStorage.getItem("cursor:" + key)) || 0 : 0;
        active.current = key;
        journal.current = saved;
        // The recovered revision must be visible before the editor paints the new source.
        setVersions(saved?.history ?? []);
        last.current = "";
        cursor.current = -1;
        hydrated.current = false;
        setStatus("saved");
        if (saved && !keepEdits && !fresh) {
          last.current = JSON.stringify(saved.current.draft);

          hydrated.current = true;
          cursor.current = position;
          restore(saved.current.draft, saved.history, position);
          return;
        }
      }
      const serialized = JSON.stringify(draft);
      if (serialized === last.current) {
        setStatus("saved");
        return;
      }
      const prev = journal.current;
      const current = { at: Date.now(), draft };
      const baseline = prev?.baseline ?? (!prev && fromLibrary ? content(draft) : undefined);
      const coalesce =
        prev &&
        current.at - prev.current.at < 600 &&
        prev.current.draft.segments === draft.segments &&
        prev.current.draft.markInMs === draft.markInMs &&
        prev.current.draft.markOutMs === draft.markOutMs &&
        prev.history.length > 0;
      const history = prev
        ? coalesce
          ? [...prev.history]
          : [prev.current, ...prev.history].slice(0, 20)
        : [];
      while (true) {
        try {
          localStorage.setItem(key, JSON.stringify({ current, history, baseline }));
          break;
        } catch (error) {
          if (!history.length) throw error;
          history.pop();
        }
      }
      last.current = serialized;
      journal.current = { current, history, baseline };
      setVersions(history);
      setStatus("saved");
    } catch {
      setStatus(active.current === key ? "failed" : "unreadable");
    }
  }, [key, draft, restore, retry, fromLibrary]);
  useLayoutEffect(() => {
    if (hydrated.current) {
      hydrated.current = false;
      return;
    }
    if (!key || active.current !== key) return;
    if (cursor.current === time) {
      setCursorFailed(false);
      return;
    }
    try {
      localStorage.setItem("cursor:" + key, String(time));
      cursor.current = time;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- unblock navigation only after the external write succeeds
      setCursorFailed(false);
    } catch {
      setCursorFailed(true);
    }
  }, [key, time, retry]);
  return {
    status,
    retry: () => setRetry((n) => n + 1),
    history: versions,
    exportDraft: () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(draft)], { type: "application/json" }));
      a.download = "cut-draft.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  };
}
