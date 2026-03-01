import { t } from "@lingui/core/macro";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { SegmentType } from "./types";

export type ConverterShortcutCategory =
  | "Workspace"
  | "Playback"
  | "Marking"
  | "Segment Navigation"
  | "Segment Editing"
  | "Detection & Save";

export type ConverterShortcutDisplay = {
  id: string;
  keysLabel: string;
  description: string;
  category: ConverterShortcutCategory;
};

export type ConverterShortcutContext = {
  runDeskCommand: (id: DeskCommand) => void;
  showHotkeys: boolean;
  toggleHotkeys: () => void;
  clearTransientEditorState: () => void;
  togglePlayback: () => Promise<void> | void;
  setMarkInAtPlayhead: () => void;
  setMarkOutAtPlayhead: () => void;
  addSegmentFromMarks: () => void;
  addCutFromMarks: () => void;
  extractInvasion: () => void;
  deleteSelectedSegment: () => void;
  setSelectedSegmentType: (type: SegmentType) => void;
  seekByMs: (amountMs: number) => void;
  nudgeSelectedSegment: (amountMs: number) => void;
  moveSelectedSegmentStartToPlayhead: () => void;
  moveSelectedSegmentEndToPlayhead: () => void;
  zoomByFactor: (factor: number) => void;
  resetZoom: () => void;
  jumpToRandomPoint: () => void;
  splitSegmentAtPlayhead: () => void;
  selectNextSegment: () => void;
  selectPreviousSegment: () => void;
  selectSegmentAtPlayhead: () => void;
  seekToSelectedSegmentStart: () => void;
  seekToSelectedSegmentEnd: () => void;
  mergeSelectedSegmentWithNext: () => void;
  runAutoDetect: () => Promise<void> | void;
  runTargetCountAutoDetect: () => Promise<void> | void;
  focusTargetSegmentCountInput: () => void;
  loadNextUnconvertedRound: (options?: { focusTargetInput?: boolean }) => Promise<void> | void;
  loadPreviousUnconvertedRound: (options?: { focusTargetInput?: boolean }) => Promise<void> | void;
  applyDetectedSuggestions: () => void;
  saveConvertedRounds: () => Promise<void> | void;
  undo: () => void;
  redo: () => void;
};

type ConverterShortcutBinding = ConverterShortcutDisplay & {
  matches: (event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>) => boolean;
  trigger: (context: ConverterShortcutContext) => void;
};

function keyMatch(
  event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>,
  key: string,
  options?: { shiftKey?: boolean; ctrlOrMeta?: boolean; altKey?: boolean }
): boolean {
  if (event.ctrlKey && event.metaKey) return false;
  const altLetter =
    options?.altKey && /^[a-z]$/i.test(key) && event.code === "Key" + key.toUpperCase();
  const punctuation =
    options?.shiftKey &&
    ((key === "," && (event.key === "<" || event.code === "Comma")) ||
      (key === "." && (event.key === ">" || event.code === "Period")));
  if (!altLetter && !punctuation && event.key.toLowerCase() !== key.toLowerCase()) return false;
  if ((options?.shiftKey ?? false) !== event.shiftKey) return false;
  if ((options?.altKey ?? false) !== event.altKey) return false;
  if ((options?.ctrlOrMeta ?? false) !== (event.ctrlKey || event.metaKey)) return false;
  if (!options?.ctrlOrMeta && (event.ctrlKey || event.metaKey)) return false;
  return true;
}

const commands = [
  [
    "findSources",
    "f",
    "Ctrl/Cmd+F",
    t`Search unconverted rounds and heroes.`,
    "Workspace",
    { ctrlOrMeta: true },
  ],
  [
    "findRounds",
    "f",
    "Ctrl/Cmd+Shift+F",
    t`Find a round in this edit.`,
    "Workspace",
    { ctrlOrMeta: true, shiftKey: true },
  ],
  ["cut", "4", "4", t`Open Cut.`, "Workspace"],
  ["trim", "5", "5", t`Open Trim.`, "Workspace"],
  ["script", "6", "6", t`Open Script.`, "Workspace"],
  ["tabRound", "1", "Alt+1", t`Open Round inspector.`, "Workspace", { altKey: true }],
  ["tabHero", "2", "Alt+2", t`Open Hero inspector.`, "Workspace", { altKey: true }],
  ["tabDetect", "3", "Alt+3", t`Open Detect inspector.`, "Workspace", { altKey: true }],
  ["tabSource", "4", "Alt+4", t`Open Source inspector.`, "Workspace", { altKey: true }],
  ["tabHistory", "5", "Alt+5", t`Open History inspector.`, "Workspace", { altKey: true }],
  ["name", "F2", "F2", t`Rename selected round.`, "Workspace"],
  ["hero", "F2", "Shift+F2", t`Edit hero name.`, "Workspace", { shiftKey: true }],
  ["jump", "g", "G", t`Go to time in seconds or mm:ss.mmm.`, "Playback"],
  ["backFrame", "j", "J", t`Step back one frame.`, "Playback"],
  ["nextFrame", "l", "L", t`Step forward one frame.`, "Playback"],
  ["slower", "j", "Shift+J", t`Decrease playback speed.`, "Playback", { shiftKey: true }],
  ["faster", "l", "Shift+L", t`Increase playback speed.`, "Playback", { shiftKey: true }],
  ["mute", "m", "Shift+M", t`Toggle mute.`, "Playback", { shiftKey: true }],
  ["fullscreen", "f", "F", t`Toggle fullscreen viewer.`, "Playback"],
  ["skip", "v", "V", t`Toggle skipping cuts outside Trim.`, "Playback"],
  ["loop", " ", "Shift+Space", t`Loop or stop the join in Trim.`, "Playback", { shiftKey: true }],
  ["compare", "v", "Shift+V", t`Compare both sides in Trim.`, "Playback", { shiftKey: true }],
  ["start", "Home", "Ctrl/Cmd+Home", t`Go to source start.`, "Playback", { ctrlOrMeta: true }],
  ["end", "End", "Ctrl/Cmd+End", t`Go to source end.`, "Playback", { ctrlOrMeta: true }],
  ["in", "i", "Shift+I", t`Go to In mark.`, "Marking", { shiftKey: true }],
  ["out", "o", "Shift+O", t`Go to Out mark.`, "Marking", { shiftKey: true }],
  ["prevPoint", "ArrowUp", "↑", t`Previous script point.`, "Marking"],
  ["nextPoint", "ArrowDown", "↓", t`Next script point.`, "Marking"],
  ["snap", "x", "X", t`Toggle snapping to script points.`, "Marking"],
  ["fit", "z", "Z", t`Fit the whole source.`, "Marking"],
  ["overlap", "b", "B", t`Toggle overlapping rounds.`, "Segment Editing"],
  [
    "cycle",
    "p",
    "Shift+P",
    t`Cycle overlapping rounds at playhead.`,
    "Segment Navigation",
    { shiftKey: true },
  ],
  ["prevCut", "PageUp", "Page Up", t`Open previous cut in Trim.`, "Segment Navigation"],
  ["nextCut", "PageDown", "Page Down", t`Open next cut in Trim.`, "Segment Navigation"],
  [
    "earlier",
    ",",
    "Shift+,",
    t`Move start earlier by 100 ms or cut start by one frame in Trim.`,
    "Segment Editing",
    { shiftKey: true },
  ],
  [
    "later",
    ".",
    "Shift+.",
    t`Move start later by 100 ms or cut start by one frame in Trim.`,
    "Segment Editing",
    { shiftKey: true },
  ],
  [
    "restore",
    "Delete",
    "Shift+Delete",
    t`Restore the selected cut in Trim.`,
    "Segment Editing",
    { shiftKey: true },
  ],
  [
    "backup",
    "s",
    "Ctrl/Cmd+Shift+S",
    t`Export a draft backup.`,
    "Detection & Save",
    { ctrlOrMeta: true, shiftKey: true },
  ],
  ["nextRegion", "F6", "F6", t`Focus next editor region.`, "Workspace"],
  [
    "previousRegion",
    "F6",
    "Shift+F6",
    t`Focus previous editor region.`,
    "Workspace",
    { shiftKey: true },
  ],
  [
    "adaptive",
    "d",
    "Alt+D",
    t`Detect adaptively and apply rounds.`,
    "Detection & Save",
    { altKey: true },
  ],
  [
    "pauses",
    "d",
    "Alt+Shift+D",
    t`Detect three-minute pauses and apply.`,
    "Detection & Save",
    { altKey: true, shiftKey: true },
  ],
  [
    "trimExisting",
    "t",
    "Alt+Shift+T",
    t`Trim existing rounds to script actions.`,
    "Detection & Save",
    { altKey: true, shiftKey: true },
  ],
  ["search", "g", "Shift+G", t`Search for a script.`, "Workspace", { shiftKey: true }],
  ["playlist", "w", "Alt+W", t`Open playlist workshop.`, "Workspace", { altKey: true }],
  ["sources", "u", "Alt+U", t`Return to Sources.`, "Workspace", { altKey: true }],
  ["attach", "s", "Alt+S", t`Attach a funscript.`, "Detection & Save", { altKey: true }],
] as const;
export type DeskCommand = (typeof commands)[number][0];
export const CONVERTER_SHORTCUTS: readonly ConverterShortcutBinding[] = [
  ...commands.map<ConverterShortcutBinding>(
    ([id, key, keysLabel, description, category, options]) => ({
      id,
      keysLabel,
      description,
      category,
      matches: (event) => keyMatch(event, key, options),
      trigger: (context) => context.runDeskCommand(id),
    })
  ),
  {
    id: "toggle-hotkeys",
    keysLabel: "?",
    description: t`Show or hide the shortcut overlay.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "?", { shiftKey: event.shiftKey }),
    trigger: (context) => context.toggleHotkeys(),
  },
  {
    id: "play-pause",
    keysLabel: "Space",
    description: t`Play or pause the source video.`,
    category: "Playback",
    matches: (event) => keyMatch(event, " "),
    trigger: (context) => {
      void context.togglePlayback();
    },
  },
  {
    id: "mark-in",
    keysLabel: "I",
    description: t`Set the IN marker at the current time.`,
    category: "Marking",
    matches: (event) => keyMatch(event, "i"),
    trigger: (context) => context.setMarkInAtPlayhead(),
  },
  {
    id: "mark-out",
    keysLabel: "O",
    description: t`Set the OUT marker at the current time.`,
    category: "Marking",
    matches: (event) => keyMatch(event, "o"),
    trigger: (context) => context.setMarkOutAtPlayhead(),
  },
  {
    id: "add-segment",
    keysLabel: "Enter",
    description: t`Create a segment from the current IN and OUT markers.`,
    category: "Marking",
    matches: (event) => keyMatch(event, "Enter"),
    trigger: (context) => context.addSegmentFromMarks(),
  },
  {
    id: "add-cut",
    keysLabel: "C",
    description: t`Create a cut from the global IN and OUT markers on the selected timeline segment.`,
    category: "Marking",
    matches: (event) => keyMatch(event, "c"),
    trigger: (context) => context.addCutFromMarks(),
  },
  {
    id: "extract-invasion",
    keysLabel: "Shift+C",
    description: t`Cut out the marked range and add it as an invasion (Interjection) on the next lane.`,
    category: "Marking",
    matches: (event) => keyMatch(event, "c", { shiftKey: true }),
    trigger: (context) => context.extractInvasion(),
  },
  {
    id: "delete-segment",
    keysLabel: "Delete / Backspace",
    description: t`Delete selected round outside Trim.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "Delete") || keyMatch(event, "Backspace"),
    trigger: (context) => context.deleteSelectedSegment(),
  },
  {
    id: "set-type-normal",
    keysLabel: "1",
    description: t`Set the selected segment type to Normal.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "1"),
    trigger: (context) => context.setSelectedSegmentType("Normal"),
  },
  {
    id: "set-type-interjection",
    keysLabel: "2",
    description: t`Set the selected segment type to Interjection.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "2"),
    trigger: (context) => context.setSelectedSegmentType("Interjection"),
  },
  {
    id: "set-type-cum",
    keysLabel: "3",
    description: t`Set the selected segment type to Cum.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "3"),
    trigger: (context) => context.setSelectedSegmentType("Cum"),
  },
  {
    id: "seek-backward",
    keysLabel: "Left",
    description: t`Seek backward by 1 second.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "ArrowLeft"),
    trigger: (context) => context.seekByMs(-1000),
  },
  {
    id: "seek-forward",
    keysLabel: "Right",
    description: t`Seek forward by 1 second.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "ArrowRight"),
    trigger: (context) => context.seekByMs(1000),
  },
  {
    id: "seek-backward-fast",
    keysLabel: "Shift+Left",
    description: t`Seek backward by 5 seconds.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "ArrowLeft", { shiftKey: true }),
    trigger: (context) => context.seekByMs(-5000),
  },
  {
    id: "seek-forward-fast",
    keysLabel: "Shift+Right",
    description: t`Seek forward by 5 seconds.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "ArrowRight", { shiftKey: true }),
    trigger: (context) => context.seekByMs(5000),
  },
  {
    id: "nudge-end-backward",
    keysLabel: ",",
    description: t`Move end earlier by 100 ms or cut end by one frame in Trim.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, ","),
    trigger: (context) => context.nudgeSelectedSegment(-100),
  },
  {
    id: "nudge-end-forward",
    keysLabel: ".",
    description: t`Move end later by 100 ms or cut end by one frame in Trim.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "."),
    trigger: (context) => context.nudgeSelectedSegment(100),
  },
  {
    id: "move-start-to-playhead",
    keysLabel: "S",
    description: t`Move the selected segment start to the playhead.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "s"),
    trigger: (context) => context.moveSelectedSegmentStartToPlayhead(),
  },
  {
    id: "move-end-to-playhead",
    keysLabel: "E",
    description: t`Move the selected segment end to the playhead.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "e"),
    trigger: (context) => context.moveSelectedSegmentEndToPlayhead(),
  },
  {
    id: "snap-start",
    keysLabel: "[",
    description: t`Snap the selected segment start to the playhead.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "["),
    trigger: (context) => context.moveSelectedSegmentStartToPlayhead(),
  },
  {
    id: "snap-end",
    keysLabel: "]",
    description: t`Snap the selected segment end to the playhead.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "]"),
    trigger: (context) => context.moveSelectedSegmentEndToPlayhead(),
  },
  {
    id: "zoom-in",
    keysLabel: "= / +",
    description: t`Zoom the converter timeline in.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "=") || keyMatch(event, "+", { shiftKey: event.shiftKey }),
    trigger: (context) => context.zoomByFactor(1.1),
  },
  {
    id: "zoom-out",
    keysLabel: "-",
    description: t`Zoom the converter timeline out.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "-"),
    trigger: (context) => context.zoomByFactor(0.9),
  },
  {
    id: "zoom-reset",
    keysLabel: "0",
    description: t`Reset the converter timeline zoom.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "0"),
    trigger: (context) => context.resetZoom(),
  },
  {
    id: "random-jump",
    keysLabel: "R",
    description: t`Jump to a random point in the source video.`,
    category: "Playback",
    matches: (event) => keyMatch(event, "r"),
    trigger: (context) => context.jumpToRandomPoint(),
  },
  {
    id: "split-segment",
    keysLabel: "K",
    description: t`Split the segment under the playhead into two segments.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "k"),
    trigger: (context) => context.splitSegmentAtPlayhead(),
  },
  {
    id: "select-next-segment",
    keysLabel: "N",
    description: t`Select the next segment.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "n"),
    trigger: (context) => context.selectNextSegment(),
  },
  {
    id: "select-previous-segment",
    keysLabel: "Shift+N",
    description: t`Select the previous segment.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "N", { shiftKey: true }),
    trigger: (context) => context.selectPreviousSegment(),
  },
  {
    id: "previous-unconverted-round",
    keysLabel: "Alt+Left",
    description: t`Load the previous unconverted round and focus target count.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "ArrowLeft", { altKey: true }),
    trigger: (context) => {
      void context.loadPreviousUnconvertedRound({ focusTargetInput: true });
    },
  },
  {
    id: "next-unconverted-round",
    keysLabel: "Alt+Right",
    description: t`Load the next unconverted round and focus target count.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "ArrowRight", { altKey: true }),
    trigger: (context) => {
      void context.loadNextUnconvertedRound({ focusTargetInput: true });
    },
  },
  {
    id: "select-at-playhead",
    keysLabel: "P",
    description: t`Select the segment under the playhead.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "p"),
    trigger: (context) => context.selectSegmentAtPlayhead(),
  },
  {
    id: "seek-selected-start",
    keysLabel: "Home",
    description: t`Jump the playhead to the selected segment start.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "Home"),
    trigger: (context) => context.seekToSelectedSegmentStart(),
  },
  {
    id: "seek-selected-end",
    keysLabel: "End",
    description: t`Jump the playhead to the selected segment end.`,
    category: "Segment Navigation",
    matches: (event) => keyMatch(event, "End"),
    trigger: (context) => context.seekToSelectedSegmentEnd(),
  },
  {
    id: "merge-next",
    keysLabel: "M",
    description: t`Merge the selected segment with the next segment.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "m"),
    trigger: (context) => context.mergeSelectedSegmentWithNext(),
  },
  {
    id: "clear-transient-state",
    keysLabel: "Esc",
    description: t`Hide shortcuts, clear marks, or clear selection.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "Escape"),
    trigger: (context) => context.clearTransientEditorState(),
  },
  {
    id: "undo",
    keysLabel: "Ctrl/Cmd+Z",
    description: t`Undo the last segment edit.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "z", { ctrlOrMeta: true }) && !event.shiftKey,
    trigger: (context) => context.undo(),
  },
  {
    id: "redo",
    keysLabel: "Ctrl/Cmd+Shift+Z",
    description: t`Redo the last undone segment edit.`,
    category: "Segment Editing",
    matches: (event) => keyMatch(event, "Z", { ctrlOrMeta: true, shiftKey: true }),
    trigger: (context) => context.redo(),
  },
  {
    id: "run-auto-detect",
    keysLabel: "A",
    description: t`Run auto-detection on the current funscript.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "a"),
    trigger: (context) => {
      void context.runAutoDetect();
    },
  },
  {
    id: "focus-target-count",
    keysLabel: "Alt+T",
    description: t`Focus the target segment count field.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "t", { altKey: true }),
    trigger: (context) => context.focusTargetSegmentCountInput(),
  },
  {
    id: "run-target-detect",
    keysLabel: "T",
    description: t`Detect pause settings that match the target segment count.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "t"),
    trigger: (context) => {
      void context.runTargetCountAutoDetect();
    },
  },
  {
    id: "apply-auto-detect",
    keysLabel: "Shift+A",
    description: t`Apply the current auto-detection suggestions.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "A", { shiftKey: true }),
    trigger: (context) => context.applyDetectedSuggestions(),
  },
  {
    id: "save",
    keysLabel: "Ctrl/Cmd+S",
    description: t`Save converted rounds to the current hero.`,
    category: "Detection & Save",
    matches: (event) => keyMatch(event, "s", { ctrlOrMeta: true }),
    trigger: (context) => {
      void context.saveConvertedRounds();
    },
  },
] as const;

export const CONVERTER_SHORTCUT_CATEGORIES: readonly ConverterShortcutCategory[] = [
  "Workspace",
  "Playback",
  "Marking",
  "Segment Navigation",
  "Segment Editing",
  "Detection & Save",
] as const;

export function getConverterShortcutGroups(): Array<{
  category: ConverterShortcutCategory;
  shortcuts: ConverterShortcutDisplay[];
}> {
  return CONVERTER_SHORTCUT_CATEGORIES.map((category) => ({
    category,
    shortcuts: CONVERTER_SHORTCUTS.filter((shortcut) => shortcut.category === category),
  })).filter((group) => group.shortcuts.length > 0);
}
