import {
  Map as MapIcon,
  ListTree,
  Palette,
  Play,
  Maximize,
  Minus,
  Plus,
  Undo2,
  Redo2,
  Save,
} from "lucide-react";
import { BuildOutline } from "../features/map-editor/components/BuildOutline";
import { grantsSkip } from "../game/roundControls";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Trans, useLingui } from "@lingui/react/macro";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { registerMapEditor, type LiveMapEditor } from "../mcp/mapEditorControl";
import { AnimatedBackground } from "../components/AnimatedBackground";
import { PlaylistPackExportDialog } from "../components/PlaylistPackExportDialog";
import { PlaylistExportOverlay } from "../components/PlaylistExportOverlay";
import { PlaylistResolutionModal } from "../components/PlaylistResolutionModal";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { getSinglePlayerAntiPerkPool, getSinglePlayerPerkPool } from "../game/data/perks";
import {
  CURRENT_PLAYLIST_VERSION,
  ZPlaylistConfig,
  type PlaylistConfig,
  type PortableRoundRef,
} from "../game/playlistSchema";
import {
  analyzePlaylistResolution,
  applyPlaylistResolutionMapping,
  type PlaylistResolutionAnalysis,
} from "../game/playlistResolution";
import { resolvePortableRoundRef, toPortableRoundRef } from "../game/playlistRuntime";
import {
  EditorCanvas,
  type ContextMenuTarget,
  type QuickAddTileOption,
} from "../features/map-editor/EditorCanvas";
import {
  createEditorId,
  createHeroNodeChain,
  EMPTY_EDITOR_SELECTION,
  convertEditorGraphToLinearBoardConfig,
  layoutLinearGraphFromPlaylist,
  normalizeGraphBackgroundMedia,
  normalizeRoadPalette,
  ROAD_PALETTE_PRESETS,
  toEditorGraphConfig,
  toGraphBoardConfig,
  type EditorEdge,
  type EditorAutomationRule,
  type EditorGraphConfig,
  type EditorNode,
  type EditorSelectionState,
  type EditorTextAnnotation,
  type HeroChainNodeInput,
  type MapEditorTool,
  type MapRoundBulkAction,
  type ViewportState,
} from "../features/map-editor/EditorState";
import { UndoManager } from "../features/map-editor/UndoManager";
import { buildProgressiveRoundOrder } from "../features/playlist-workshop/roundSelection";
import {
  buildTileHotkeyMap,
  deleteSelectionFromConfig,
  isTextInputElement,
  resolveStartNodeId,
} from "../features/map-editor/editorInteractions";
import {
  computeNodeBounds,
  cloneNodeWithOffset,
  snapPointToGrid,
} from "../features/map-editor/editorGeometry";
import {
  loadTileCatalog,
  type TileCatalog,
  type TileCatalogCategory,
  type TileCatalogTile,
} from "../features/map-editor/tileCatalog";
import {
  clearMapEditorTestSession,
  getMapEditorTestPlaylistId,
  setMapEditorTestOverride,
} from "../features/map-editor/testSession";
import {
  validateGraphConfig,
  type GraphValidationMessage,
} from "../features/map-editor/validateGraphConfig";
import { db, type InstalledRound, type InstalledRoundCatalogEntry } from "../services/db";
import { getInstalledRoundCatalogCached } from "../services/installedRoundsCache";
import {
  playlists,
  type PlaylistExportPackageStatus,
  type StoredPlaylist,
} from "../services/playlists";
import {
  playHoverSound,
  playMapConnectNodesSound,
  playMapInvalidActionSound,
  playMapPlaceNodeSound,
  playMapUndoRedoSound,
  playSelectSound,
} from "../utils/audio";
import { getRoundDurationSec } from "../utils/duration";
import { groupRoundsByHero } from "../utils/heroGrouping";
import { PlaylistPicker } from "../features/playlist-picker/PlaylistPicker";
import { EditorToolbar } from "../features/map-editor/components/EditorToolbar";
import { TileSidebar, type RoundListItem } from "../features/map-editor/components/TileSidebar";
import { NodeInspectorPanel } from "../features/map-editor/components/NodeInspectorPanel";
import { EdgeInspectorPanel } from "../features/map-editor/components/EdgeInspectorPanel";
import { TextInspectorPanel } from "../features/map-editor/components/TextInspectorPanel";
import { GraphSettingsPanel } from "../features/map-editor/components/GraphSettingsPanel";
import { ValidationPanel } from "../features/map-editor/components/ValidationPanel";
import { AutomationPanel } from "../features/map-editor/components/AutomationPanel";
import { buildDefaultAction } from "../features/map-editor/components/automation/ActionStepEditor";
import { EditorStatusBar } from "../features/map-editor/components/EditorStatusBar";
import { getRoundTypeColor } from "../features/map-editor/nodeVisuals";
import {
  createAutomationRule,
  createAutomationTemplate,
} from "../features/map-editor/automationTemplates";
import { realignGraph, type GraphAlignmentStrategy } from "../features/map-editor/graphAlignment";
import { useControllerSurface } from "../controller";
import type { ActionKind } from "../game/automation/registry";
import type { AutomationCondition } from "../game/automation/schema";
import { useCustomRoadPalettes } from "../features/map-editor/useCustomRoadPalettes";
import {
  type HeroLibrarySort,
  type MapEditorDraftSnapshot,
  type MapEditorSaveStatus,
  type MapEditorSidebarTab,
  type RoundLibrarySort,
  type RoundTypeFilter,
} from "../features/map-editor/mapEditorDraft";
import { buildMapEditorTestConfig } from "../features/map-editor/buildMapEditorTestConfig";

const DEFAULT_TILE_CATALOG: TileCatalog = {
  version: 1,
  categories: [],
  tiles: [],
};

const DEFAULT_EDITOR_VIEWPORT: ViewportState = {
  x: 60,
  y: 60,
  zoom: 0.9,
};

// Drafts can contain the entire graph, so keep their serialization and IPC work
// away from active pointer/keyboard input. The idle timeout still guarantees that
// a draft is eventually written when the renderer remains busy.
const EDITOR_AUTOSAVE_DELAY_MS = 1_500;
const EDITOR_AUTOSAVE_IDLE_TIMEOUT_MS = 2_000;
const DEFAULT_TEXT_ANNOTATION_TEXT = "Guidance text";
const DEFAULT_TEXT_ANNOTATION_COLOR = "#f8fafc";
const DEFAULT_TEXT_ANNOTATION_SIZE = 18;

const getFileNameFromPath = (filePath: string): string => {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.split("/").pop() ?? "Map background";
};
type MapEditorInstalledRound = InstalledRound | InstalledRoundCatalogEntry;

type InspectorTab = "node" | "edge" | "text" | "settings" | "automation" | "validation";
type ResolutionModalState =
  | {
      context: "import";
      title: string;
      filePath: string;
      analysis: PlaylistResolutionAnalysis;
    }
  | {
      context: "playlist";
      title: string;
      analysis: PlaylistResolutionAnalysis;
    };
type ImportedPlaylistReview = {
  playlistId: string;
  analysis: PlaylistResolutionAnalysis;
};

function toManualMappingRecord(
  overrides: Record<string, string | null | undefined>
): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined)
  ) as Record<string, string | null>;
}

const getInstalledRounds = async (): Promise<InstalledRoundCatalogEntry[]> => {
  try {
    return await getInstalledRoundCatalogCached();
  } catch (error) {
    console.error("Failed to fetch installed rounds for map editor", error);
    return [];
  }
};

const isMapEditorVisiblePlaylist = (playlist: StoredPlaylist): boolean =>
  !(playlist.config.boardConfig.mode === "endless" && playlist.name === "Endless Run");

const withActivePlaylist = (
  playlistsToShow: StoredPlaylist[],
  activePlaylist: StoredPlaylist | null
): StoredPlaylist[] => {
  const visiblePlaylists = playlistsToShow.filter(isMapEditorVisiblePlaylist);
  if (!activePlaylist) return visiblePlaylists;
  if (!isMapEditorVisiblePlaylist(activePlaylist)) return visiblePlaylists;
  if (visiblePlaylists.some((playlist) => playlist.id === activePlaylist.id)) {
    return visiblePlaylists;
  }
  return [activePlaylist, ...visiblePlaylists];
};

const toEditorConfigFromPlaylist = (playlist: StoredPlaylist): EditorGraphConfig => {
  const board = playlist.config.boardConfig;
  const graphConfig =
    board.mode === "graph"
      ? toEditorGraphConfig(board)
      : layoutLinearGraphFromPlaylist(
          board.mode === "endless"
            ? {
                mode: "linear",
                totalIndices: board.initialBatchSize,
                safePointIndices: [],
                safePointRestMsByIndex: {},
                normalRoundRefsByIndex: {},
                normalRoundOrder: [],
                cumRoundRefs: [],
              }
            : board
        );
  return {
    ...graphConfig,
    perkSelection: {
      optionsPerPick: playlist.config.perkSelection.optionsPerPick,
      triggerChancePerCompletedRound: playlist.config.perkSelection.triggerChancePerCompletedRound,
    },
    perkPool: {
      enabledPerkIds: [...playlist.config.perkPool.enabledPerkIds],
      enabledAntiPerkIds: [...playlist.config.perkPool.enabledAntiPerkIds],
    },
    intermediarySelection: { ...playlist.config.intermediarySelection },
    probabilityScaling: {
      initialIntermediaryProbability:
        playlist.config.probabilityScaling.initialIntermediaryProbability,
      initialAntiPerkProbability: playlist.config.probabilityScaling.initialAntiPerkProbability,
      intermediaryIncreasePerRound: playlist.config.probabilityScaling.intermediaryIncreasePerRound,
      antiPerkIncreasePerRound: playlist.config.probabilityScaling.antiPerkIncreasePerRound,
      maxIntermediaryProbability: playlist.config.probabilityScaling.maxIntermediaryProbability,
      maxAntiPerkProbability: playlist.config.probabilityScaling.maxAntiPerkProbability,
    },
    resetIntermediaryProbabilityAfterTrigger:
      playlist.config.probabilityScaling.resetIntermediaryProbabilityAfterTrigger ?? false,
    resetAntiPerkProbabilityAfterTrigger:
      playlist.config.probabilityScaling.resetAntiPerkProbabilityAfterTrigger ?? false,
    economy: {
      startingMoney: playlist.config.economy.startingMoney,
      scorePerCumRoundSuccess: playlist.config.economy.scorePerCumRoundSuccess,
    },
    dice: { ...playlist.config.dice },
    disableDiceAnimation: playlist.config.disableDiceAnimation ?? false,
    disableInterjectionsDuringCumRounds:
      playlist.config.disableInterjectionsDuringCumRounds ?? true,
    pauseOverflow: playlist.config.pauseOverflow,
    excludeCumRounds: playlist.config.excludeCumRounds,
    allowPausingDuringFinalCumRound: playlist.config.allowPausingDuringFinalCumRound ?? false,
    saveMode: playlist.config.saveMode ?? "none",
    requiredLevel: playlist.config.requiredLevel ?? 1,
    music: {
      tracks: playlist.config.music?.tracks.map((track) => ({ ...track })) ?? [],
      loop: playlist.config.music?.loop ?? true,
    },
    automations: graphConfig.automations ?? [],
  };
};

export const Route = createFileRoute("/map-editor")({
  loader: async () => {
    const [installedRounds, availablePlaylists] = await Promise.all([
      getInstalledRounds(),
      playlists.list(),
    ]);
    const visiblePlaylists = availablePlaylists.filter(isMapEditorVisiblePlaylist);
    const activePlaylist = visiblePlaylists.length > 0 ? await playlists.getActive() : null;
    return {
      installedRounds,
      availablePlaylists: withActivePlaylist(visiblePlaylists, activePlaylist),
      activePlaylist,
    };
  },
  component: MapEditorPage,
});

const makeStartingConfig = (): EditorGraphConfig => ({
  mode: "graph",
  startNodeId: "start",
  nodes: [
    {
      id: "start",
      name: "Start",
      kind: "start",
      styleHint: { x: 120, y: 210, width: 190, height: 84 },
    },
    {
      id: "path-1",
      name: "Path",
      kind: "path",
      styleHint: { x: 430, y: 210, width: 190, height: 84 },
    },
    {
      id: "round-1",
      name: "Round 1",
      kind: "round",
      roundRef: { name: "Round 1" },
      styleHint: { x: 740, y: 210, width: 190, height: 84 },
    },
    {
      id: "end",
      name: "End",
      kind: "end",
      styleHint: { x: 1050, y: 210, width: 190, height: 84 },
    },
  ],
  edges: [
    { id: "edge-start-path-1", fromNodeId: "start", toNodeId: "path-1", gateCost: 0, weight: 1 },
    {
      id: "edge-path-1-round-1",
      fromNodeId: "path-1",
      toNodeId: "round-1",
      gateCost: 0,
      weight: 1,
    },
    { id: "edge-round-1-end", fromNodeId: "round-1", toNodeId: "end", gateCost: 0, weight: 1 },
  ],
  textAnnotations: [],
  randomRoundPools: [],
  cumRoundRefs: [],
  pathChoiceTimeoutMs: 12000,
  perkSelection: {
    optionsPerPick: 3,
    triggerChancePerCompletedRound: 0.35,
  },
  perkPool: {
    enabledPerkIds: getSinglePlayerPerkPool().map((p) => p.id),
    enabledAntiPerkIds: getSinglePlayerAntiPerkPool().map((p) => p.id),
  },
  intermediarySelection: { minPerTriggeredRound: 1, maxPerTriggeredRound: 1 },
  probabilityScaling: {
    initialIntermediaryProbability: 0.1,
    initialAntiPerkProbability: 0.1,
    intermediaryIncreasePerRound: 0.02,
    antiPerkIncreasePerRound: 0.015,
    maxIntermediaryProbability: 1,
    maxAntiPerkProbability: 0.75,
  },
  resetIntermediaryProbabilityAfterTrigger: false,
  resetAntiPerkProbabilityAfterTrigger: false,
  economy: {
    startingMoney: 120,
    scorePerCumRoundSuccess: 120,
  },
  dice: {
    min: 1,
    max: 6,
  },
  disableDiceAnimation: false,
  disableInterjectionsDuringCumRounds: true,
  allowPausingDuringFinalCumRound: false,
  saveMode: "none",
  requiredLevel: 1,
  style: {},
  music: {
    tracks: [],
    loop: true,
  },
  automations: [],
});

const createPlaylistConfigFromEditorConfig = (editorConfig: EditorGraphConfig): PlaylistConfig =>
  ZPlaylistConfig.parse({
    playlistVersion: CURRENT_PLAYLIST_VERSION,
    boardConfig: toGraphBoardConfig(editorConfig),
    saveMode: editorConfig.saveMode,
    requiredLevel: Math.max(1, Math.floor(editorConfig.requiredLevel ?? 1)),
    roundStartDelayMs: 20000,
    disableDiceAnimation: editorConfig.disableDiceAnimation,
    disableInterjectionsDuringCumRounds: editorConfig.disableInterjectionsDuringCumRounds ?? true,
    pauseOverflow: editorConfig.pauseOverflow,
    excludeCumRounds: editorConfig.excludeCumRounds,
    allowPausingDuringFinalCumRound: editorConfig.allowPausingDuringFinalCumRound,
    perkSelection: {
      ...editorConfig.perkSelection,
    },
    perkPool: {
      enabledPerkIds: [...editorConfig.perkPool.enabledPerkIds],
      enabledAntiPerkIds: [...editorConfig.perkPool.enabledAntiPerkIds],
    },
    intermediarySelection: { ...editorConfig.intermediarySelection },
    probabilityScaling: {
      ...editorConfig.probabilityScaling,
      resetIntermediaryProbabilityAfterTrigger:
        editorConfig.resetIntermediaryProbabilityAfterTrigger,
      resetAntiPerkProbabilityAfterTrigger: editorConfig.resetAntiPerkProbabilityAfterTrigger,
    },
    economy: {
      startingMoney: editorConfig.economy.startingMoney,
      moneyPerCompletedRound: 50,
      startingScore: 0,
      scorePerCompletedRound: 100,
      scorePerIntermediary: 30,
      scorePerActiveAntiPerk: 25,
      scorePerCumRoundSuccess: editorConfig.economy.scorePerCumRoundSuccess,
    },
    dice: {
      ...editorConfig.dice,
    },
    music:
      editorConfig.music.tracks.length > 0
        ? {
            tracks: editorConfig.music.tracks.map((track) => ({ ...track })),
            loop: editorConfig.music.loop,
          }
        : undefined,
  });

const toTitleCase = (input: string): string =>
  `${input.slice(0, 1).toUpperCase()}${input.slice(1)}`;

const idsEqual = (left: string[], right: string[]): boolean => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const selectionsEqual = (left: EditorSelectionState, right: EditorSelectionState): boolean =>
  left.primaryNodeId === right.primaryNodeId &&
  left.selectedEdgeId === right.selectedEdgeId &&
  left.selectedTextAnnotationId === right.selectedTextAnnotationId &&
  idsEqual(left.selectedNodeIds, right.selectedNodeIds);

const mapRoundCollator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

const sortMapRoundsByName = (
  rounds: ReadonlyArray<MapEditorInstalledRound>
): MapEditorInstalledRound[] =>
  [...rounds].sort((a, b) => {
    const nameDiff = mapRoundCollator.compare(a.name, b.name);
    if (nameDiff !== 0) return nameDiff;
    return mapRoundCollator.compare(a.author ?? "", b.author ?? "");
  });

const sortMapRoundsByDifficulty = (
  rounds: ReadonlyArray<MapEditorInstalledRound>
): MapEditorInstalledRound[] =>
  [...rounds]
    .map((round, index) => ({ round, index }))
    .sort((a, b) => {
      const difficultyDiff = (a.round.difficulty ?? 0) - (b.round.difficulty ?? 0);
      if (difficultyDiff !== 0) return difficultyDiff;

      const nameDiff = mapRoundCollator.compare(a.round.name, b.round.name);
      if (nameDiff !== 0) return nameDiff;

      return a.index - b.index;
    })
    .map(({ round }) => round);

const createNodeFromTile = ({
  kind,
  x,
  y,
  existingNodes,
  tileDefinition,
  defaultPerkId,
}: {
  kind: EditorNode["kind"];
  x: number;
  y: number;
  existingNodes: ReadonlyArray<EditorNode>;
  tileDefinition?: (TileCatalogTile & { kind: EditorNode["kind"] }) | undefined;
  defaultPerkId?: string | undefined;
}): EditorNode => {
  const width = Math.max(160, Number(tileDefinition?.width ?? 190));
  const height = Math.max(58, Number(tileDefinition?.height ?? 84));
  const baseName = tileDefinition?.defaultName ?? tileDefinition?.label ?? toTitleCase(kind);
  const kindCount = existingNodes.filter((node) => node.kind === kind).length + 1;
  const nextNode: EditorNode = {
    id: createEditorId(kind),
    name: kindCount === 1 ? baseName : `${baseName} ${kindCount}`,
    kind,
    styleHint: {
      x,
      y,
      width,
      height,
      color: tileDefinition?.color,
      icon: tileDefinition?.icon,
      size: tileDefinition?.size,
    },
  };

  if (kind === "round") {
    nextNode.roundRef = { name: `Round ${kindCount}` };
  }
  if (kind === "perk") {
    nextNode.visualId = defaultPerkId;
  }
  if (kind === "catapult") {
    nextNode.catapultForward = 2;
  }

  return nextNode;
};

const shuffleMapRounds = (
  rounds: ReadonlyArray<MapEditorInstalledRound>
): MapEditorInstalledRound[] => {
  const next = [...rounds];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j]!, next[i]!];
  }
  return next;
};

const buildProgressiveMapRoundOrder = (
  rounds: ReadonlyArray<MapEditorInstalledRound>
): MapEditorInstalledRound[] => {
  return buildProgressiveRoundOrder(rounds);
};

const buildRepeatedRoundAssignment = (
  sourceRounds: ReadonlyArray<MapEditorInstalledRound>,
  targetCount: number,
  action: Exclude<MapRoundBulkAction, "difficulty">
): MapEditorInstalledRound[] => {
  if (action === "progressive") {
    const repeated = Array.from(
      { length: targetCount },
      (_, index) => sourceRounds[index % sourceRounds.length]
    ).filter((round): round is MapEditorInstalledRound => Boolean(round));
    return buildProgressiveMapRoundOrder(repeated);
  }

  const assigned: MapEditorInstalledRound[] = [];
  while (assigned.length < targetCount) {
    const ordered =
      action === "order" ? sortMapRoundsByName(sourceRounds) : shuffleMapRounds(sourceRounds);
    assigned.push(...ordered.slice(0, targetCount - assigned.length));
  }
  return assigned;
};

type GraphUpdateFn = (previous: EditorGraphConfig) => EditorGraphConfig;

type HeroPlacementData = {
  heroId: string;
  heroName: string;
  chainNodes: HeroChainNodeInput[];
};

function MapEditorPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { installedRounds, availablePlaylists, activePlaylist } = Route.useLoaderData() as {
    installedRounds: MapEditorInstalledRound[];
    availablePlaylists: StoredPlaylist[];
    activePlaylist: StoredPlaylist | null;
  };
  const [playlistList, setPlaylistList] = useState<StoredPlaylist[]>(
    withActivePlaylist(availablePlaylists, activePlaylist)
  );
  const [activePlaylistId, setActivePlaylistId] = useState(
    activePlaylist && isMapEditorVisiblePlaylist(activePlaylist) ? activePlaylist.id : ""
  );
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playlistNameDraft, setPlaylistNameDraft] = useState("");
  const [playlistDescriptionDraft, setPlaylistDescriptionDraft] = useState("");
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [createPlaylistPending, setCreatePlaylistPending] = useState(false);
  const [managePlaylistPendingId, setManagePlaylistPendingId] = useState<string | null>(null);
  const [playlistPendingAction, setPlaylistPendingAction] = useState<"duplicate" | "delete" | null>(
    null
  );
  const [playlistDeleteTarget, setPlaylistDeleteTarget] = useState<StoredPlaylist | null>(null);
  const [importPending, setImportPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [draftSaveStatus, setDraftSaveStatus] = useState<MapEditorSaveStatus>("saved");
  const [autosaveRevision, setAutosaveRevision] = useState(0);
  const [testMapPending, setTestMapPending] = useState(false);
  const [nodeContextMenu, setNodeContextMenu] = useState<{
    nodeId: string;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<PlaylistExportPackageStatus | null>(null);
  const [showPackExportDialog, setShowPackExportDialog] = useState(false);
  const [showExportOverlay, setShowExportOverlay] = useState(false);
  const [isAbortingExport, setIsAbortingExport] = useState(false);
  const [resolutionModalState, setResolutionModalState] = useState<ResolutionModalState | null>(
    null
  );
  const [importedPlaylistReview, setImportedPlaylistReview] =
    useState<ImportedPlaylistReview | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [roundBulkConfirmAction, setRoundBulkConfirmAction] = useState<MapRoundBulkAction | null>(
    null
  );
  const [linearConversionDialogOpen, setLinearConversionDialogOpen] = useState(false);
  const [discardPlaylistDialogOpen, setDiscardPlaylistDialogOpen] = useState(false);
  const [discardImportDialogOpen, setDiscardImportDialogOpen] = useState(false);
  const [failedSaveExitTarget, setFailedSaveExitTarget] = useState<"home" | "picker" | null>(null);
  const [config, setConfig] = useState<EditorGraphConfig>(makeStartingConfig);
  const [workspace, setWorkspace] = useState<"build" | "design" | "test">("build");
  const [arrange, setArrange] = useState(false);
  const design = workspace === "design";
  const canvasHost = useRef<HTMLDivElement>(null);
  const [previewView, setPreviewView] = useState(DEFAULT_EDITOR_VIEWPORT);
  const configRef = useRef(config);

  const [selection, setSelection] = useState<EditorSelectionState>(EMPTY_EDITOR_SELECTION);
  const [connectFromNodeId, setConnectFromNodeId] = useState<string | null>(null);
  const [tool, setTool] = useState<MapEditorTool>("select");
  const [showGrid, setShowGrid] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [alignmentStrategy, setAlignmentStrategy] =
    useState<GraphAlignmentStrategy>("layeredHorizontal");
  const [viewport, setViewport] = useState<ViewportState>(DEFAULT_EDITOR_VIEWPORT);
  const [spacePanActive, setSpacePanActive] = useState(false);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const [tileCatalog, setTileCatalog] = useState<TileCatalog>(DEFAULT_TILE_CATALOG);
  const [sidebarTab, setSidebarTab] = useState<MapEditorSidebarTab>("tiles");
  const [tileSearch, setTileSearch] = useState("");
  const [roundSearch, setRoundSearch] = useState("");
  const [roundTypeFilter, setRoundTypeFilter] = useState<RoundTypeFilter>("all");
  const [roundSort, setRoundSort] = useState<RoundLibrarySort>("name");
  const [heroSearch, setHeroSearch] = useState("");
  const [heroSort, setHeroSort] = useState<HeroLibrarySort>("name");
  const [activeCategory, setActiveCategory] = useState<TileCatalogCategory["id"] | "all">("all");
  const [activePlacementKind, setActivePlacementKind] = useState<EditorNode["kind"]>("path");
  const [heroPlacementData, setHeroPlacementData] = useState<HeroPlacementData | null>(null);
  const [roundPlacementData, setRoundPlacementData] = useState<{
    roundId: string;
    displayName: string;
    roundRef: PortableRoundRef;
    typeColor: string;
  } | null>(null);

  const [recentlyPlacedNodeIds, setRecentlyPlacedNodeIds] = useState<string[]>([]);
  const [recentlyTouchedEdgeIds, setRecentlyTouchedEdgeIds] = useState<string[]>([]);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("node");
  const [selectedAutomationRuleId, setSelectedAutomationRuleId] = useState<string | null>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const editorScopeRef = useRef<HTMLDivElement | null>(null);
  const selectedPlaylistIdRef = useRef<string | null>(selectedPlaylistId);
  const playlistPickerRevisionRef = useRef(0);
  const draftSaveWorkerRef = useRef<Promise<boolean> | null>(null);
  const draftSaveRequestedRef = useRef(false);
  const skipNextAutosaveRef = useRef(false);

  const [undoManager] = useState(
    () =>
      new UndoManager<EditorGraphConfig>(config, {
        isEqual: (left, right) => JSON.stringify(left) === JSON.stringify(right),
      })
  );

  const dragSessionRef = useRef<{ active: boolean; moved: boolean }>({
    active: false,
    moved: false,
  });

  const {
    customPalettes,
    isLoading: isLoadingCustomPalettes,
    saveCurrentAsCustom: saveCustomPalette,
    updateCustomPalette,
    deleteCustomPalette,
  } = useCustomRoadPalettes();

  const syncHistoryState = useCallback(() => {
    setHistoryState({
      canUndo: undoManager.canUndo(),
      canRedo: undoManager.canRedo(),
    });
  }, [undoManager]);

  const updateGraphConfig = useCallback(
    (updater: GraphUpdateFn, commit = true): boolean => {
      const previous = configRef.current;
      const next = updater(previous);
      if (next === previous) return false;
      configRef.current = next;
      setConfig(next);
      setIsDirty(true);
      setSaveNotice(null);
      if (commit) {
        undoManager.push(next);
        syncHistoryState();
        setAutosaveRevision((revision) => revision + 1);
      }
      return true;
    },
    [syncHistoryState, undoManager]
  );

  const flashPlacedNode = useCallback((nodeId: string) => {
    setRecentlyPlacedNodeIds((previous) =>
      previous.includes(nodeId) ? previous : [...previous, nodeId]
    );
    window.setTimeout(() => {
      setRecentlyPlacedNodeIds((previous) => previous.filter((id) => id !== nodeId));
    }, 220);
  }, []);

  const flashTouchedEdge = useCallback((edgeId: string) => {
    setRecentlyTouchedEdgeIds((previous) =>
      previous.includes(edgeId) ? previous : [...previous, edgeId]
    );
    window.setTimeout(() => {
      setRecentlyTouchedEdgeIds((previous) => previous.filter((id) => id !== edgeId));
    }, 260);
  }, []);

  useEffect(() => {
    let active = true;
    void loadTileCatalog()
      .then((catalog) => {
        if (!active) return;
        setTileCatalog(catalog);
        if (catalog.tiles.length > 0) {
          setActivePlacementKind((previous) =>
            catalog.tiles.some((tile) => tile.kind === previous)
              ? previous
              : (catalog.tiles[0]?.kind ?? previous)
          );
        }
      })
      .catch((error) => {
        console.warn("Failed to load tile catalog", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    const pollExportStatus = async () => {
      try {
        const status = await playlists.getExportPackageStatus();
        if (!mounted) return;
        setExportStatus(status);
        if (status.state !== "running" && !savePending) {
          setShowExportOverlay(false);
          setIsAbortingExport(false);
        }
      } catch (error) {
        console.error("Failed to poll playlist export status in map editor", error);
      }
    };

    void pollExportStatus();
    const interval = window.setInterval(() => {
      void pollExportStatus();
    }, 500);

    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [savePending]);

  useEffect(() => {
    let mounted = true;
    const pollScanStatus = async () => {
      try {
        await db.install.getScanStatus();
        if (mounted) {
          // setScanStatus(status); // Removed as per instruction
        }
      } catch (error) {
        console.error("Failed to poll install scan status", error);
      }
    };
    void pollScanStatus();
    const interval = window.setInterval(() => {
      void pollScanStatus();
    }, 2000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, []);

  // Clear stale targets before painting a changed graph or tool.
  if (
    connectFromNodeId &&
    (tool !== "connect" || !config.nodes.some((node) => node.id === connectFromNodeId))
  ) {
    setConnectFromNodeId(null);
  }
  if (
    selectedAutomationRuleId &&
    !config.automations?.some((rule) => rule.id === selectedAutomationRuleId)
  ) {
    setSelectedAutomationRuleId(null);
  }

  const selectedPlaylist = useMemo(
    () =>
      selectedPlaylistId
        ? (playlistList.find((playlist) => playlist.id === selectedPlaylistId) ?? null)
        : null,
    [playlistList, selectedPlaylistId]
  );
  const draftRevisionRef = useRef(0);
  const draftUiStateRef = useRef({
    name: playlistNameDraft,
    description: playlistDescriptionDraft,
    viewport,
    showGrid,
    snapToGrid,
    sidebarTab,
    activeCategory,
    tileSearch,
    roundSearch,
    roundTypeFilter,
    roundSort,
    heroSearch,
    heroSort,
  });
  useEffect(() => {
    draftUiStateRef.current = {
      name: playlistNameDraft,
      description: playlistDescriptionDraft,
      viewport,
      showGrid,
      snapToGrid,
      sidebarTab,
      activeCategory,
      tileSearch,
      roundSearch,
      roundTypeFilter,
      roundSort,
      heroSearch,
      heroSort,
    };
  }, [
    activeCategory,
    heroSearch,
    heroSort,
    playlistNameDraft,
    playlistDescriptionDraft,
    roundSearch,
    roundSort,
    roundTypeFilter,
    showGrid,
    sidebarTab,
    snapToGrid,
    tileSearch,
    viewport,
  ]);
  const buildDraftSnapshot = useCallback((): MapEditorDraftSnapshot => {
    const draftUi = draftUiStateRef.current;
    return {
      version: 1,
      name: draftUi.name,
      description: draftUi.description,
      config: configRef.current,
      viewport: draftUi.viewport,
      showGrid: draftUi.showGrid,
      snapToGrid: draftUi.snapToGrid,
      sidebar: {
        activeTab: draftUi.sidebarTab,
        activeCategory: draftUi.activeCategory,
        tileSearch: draftUi.tileSearch,
        roundSearch: draftUi.roundSearch,
        roundTypeFilter: draftUi.roundTypeFilter,
        roundSort: draftUi.roundSort,
        heroSearch: draftUi.heroSearch,
        heroSort: draftUi.heroSort,
      },
    };
  }, []);
  const flushEditorDraft = useCallback(async (): Promise<boolean> => {
    if (!selectedPlaylist) return true;
    draftSaveRequestedRef.current = true;

    // A slow database write must not build an unbounded queue of stale, full-graph
    // snapshots. All callers share one worker, which picks up the newest state only.
    if (!draftSaveWorkerRef.current) {
      const playlistId = selectedPlaylist.id;
      draftSaveWorkerRef.current = (async () => {
        while (draftSaveRequestedRef.current) {
          draftSaveRequestedRef.current = false;
          const snapshot = buildDraftSnapshot();
          const revision = draftRevisionRef.current;
          setDraftSaveStatus("saving");
          try {
            await playlists.saveEditorDraft(playlistId, snapshot);
          } catch (error) {
            console.error("Failed to save map editor draft", error);
            draftSaveRequestedRef.current = false;
            setDraftSaveStatus("error");
            setSaveNotice(error instanceof Error ? error.message : "Failed to save editor draft.");
            return false;
          }
          if (draftRevisionRef.current === revision) setDraftSaveStatus("saved");
        }
        return true;
      })().finally(() => {
        draftSaveWorkerRef.current = null;
      });
    }

    return draftSaveWorkerRef.current;
  }, [buildDraftSnapshot, selectedPlaylist]);

  useEffect(() => {
    if (!selectedPlaylist) return;
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    draftRevisionRef.current += 1;
    setDraftSaveStatus((status) => (status === "dirty" ? status : "dirty"));
    let idleCallback: number | null = null;
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idleCallback = window.requestIdleCallback(() => void flushEditorDraft(), {
          timeout: EDITOR_AUTOSAVE_IDLE_TIMEOUT_MS,
        });
      } else {
        void flushEditorDraft();
      }
    }, EDITOR_AUTOSAVE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (idleCallback !== null) window.cancelIdleCallback(idleCallback);
    };
    // Autosave durable editor content and preferences. Viewport and sidebar search
    // changes are included in the next snapshot but intentionally do not trigger a
    // full graph save while the user is panning, zooming, or filtering libraries.
  }, [
    autosaveRevision,
    flushEditorDraft,
    playlistNameDraft,
    playlistDescriptionDraft,
    selectedPlaylist,
    showGrid,
    snapToGrid,
  ]);

  useEffect(() => {
    if (!selectedPlaylist || draftSaveStatus === "saved") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [draftSaveStatus, selectedPlaylist]);
  const normalizedPlaylistNameDraft = playlistNameDraft.trim();
  const hasPlaylistNameChange =
    selectedPlaylist !== null &&
    normalizedPlaylistNameDraft.length > 0 &&
    normalizedPlaylistNameDraft !== selectedPlaylist.name;
  const hasPlaylistDescriptionChange =
    selectedPlaylist !== null &&
    playlistDescriptionDraft.trim() !== (selectedPlaylist.description ?? "");
  const isEditorDirty = isDirty || hasPlaylistNameChange || hasPlaylistDescriptionChange;

  const applyEditorConfig = useCallback(
    (nextConfig: EditorGraphConfig) => {
      setConfig(nextConfig);
      configRef.current = nextConfig;
      undoManager.reset(nextConfig);
      syncHistoryState();
      setSelection(EMPTY_EDITOR_SELECTION);
      setConnectFromNodeId(null);
      setSelectedAutomationRuleId(null);
      setTool("select");
      setViewport(DEFAULT_EDITOR_VIEWPORT);
      setSpacePanActive(false);
      setIsDirty(false);
      setSaveNotice(null);
    },
    [syncHistoryState, undoManager]
  );

  const applyDraftSnapshot = useCallback(
    (snapshot: MapEditorDraftSnapshot, playlist: StoredPlaylist) => {
      applyEditorConfig(snapshot.config);
      setPlaylistNameDraft(snapshot.name);
      setPlaylistDescriptionDraft(snapshot.description ?? playlist.description ?? "");
      setViewport(snapshot.viewport);
      setShowGrid(snapshot.showGrid);
      setSnapToGrid(snapshot.snapToGrid);
      setSidebarTab(snapshot.sidebar.activeTab);
      setActiveCategory(snapshot.sidebar.activeCategory as TileCatalogCategory["id"] | "all");
      setTileSearch(snapshot.sidebar.tileSearch);
      setRoundSearch(snapshot.sidebar.roundSearch);
      setRoundTypeFilter(snapshot.sidebar.roundTypeFilter);
      setRoundSort(snapshot.sidebar.roundSort);
      setHeroSearch(snapshot.sidebar.heroSearch);
      setHeroSort(snapshot.sidebar.heroSort);
    },
    [applyEditorConfig]
  );

  const openPlaylistForEditing = useCallback(
    async (playlist: StoredPlaylist) => {
      playSelectSound();
      skipNextAutosaveRef.current = true;
      setWorkspace("build");
      setArrange(false);
      setSelectedPlaylistId(playlist.id);
      selectedPlaylistIdRef.current = playlist.id;
      setPlaylistNameDraft(playlist.name);
      setPlaylistDescriptionDraft(playlist.description ?? "");
      applyEditorConfig(toEditorConfigFromPlaylist(playlist));
      setDraftSaveStatus("saved");
      try {
        const draft = await playlists.getEditorDraft(playlist.id);
        if (!draft || selectedPlaylistIdRef.current !== playlist.id) return;
        const draftUpdatedAt = new Date(draft.updatedAt).getTime();
        const playlistUpdatedAt = new Date(playlist.updatedAt).getTime();
        if (draftUpdatedAt < playlistUpdatedAt) {
          await playlists.deleteEditorDraft(playlist.id);
          return;
        }
        applyDraftSnapshot(draft.snapshot, playlist);
        const canonicalConfig = toEditorConfigFromPlaylist(playlist);
        setIsDirty(
          draft.snapshot.name !== playlist.name ||
            JSON.stringify(draft.snapshot.config) !== JSON.stringify(canonicalConfig)
        );
      } catch (error) {
        console.error("Failed to restore map editor draft", error);
        setSaveNotice("The saved map opened, but its editor draft could not be restored.");
      }
    },
    [applyDraftSnapshot, applyEditorConfig]
  );

  const updatePlaylistListEntry = useCallback((updated: StoredPlaylist) => {
    if (!isMapEditorVisiblePlaylist(updated)) return;
    playlistPickerRevisionRef.current += 1;
    setPlaylistList((previous) => {
      const hasEntry = previous.some((playlist) => playlist.id === updated.id);
      if (!hasEntry) return [updated, ...previous];
      return previous.map((playlist) => (playlist.id === updated.id ? updated : playlist));
    });
  }, []);

  const refreshPlaylistPickerData = useCallback(async () => {
    const revisionAtStart = playlistPickerRevisionRef.current;
    try {
      const available = (await playlists.list()).filter(isMapEditorVisiblePlaylist);
      const active = available.length > 0 ? await playlists.getActive() : null;
      if (
        playlistPickerRevisionRef.current !== revisionAtStart ||
        selectedPlaylistIdRef.current !== null
      ) {
        return;
      }
      setPlaylistList(withActivePlaylist(available, active));
      setActivePlaylistId(active && isMapEditorVisiblePlaylist(active) ? active.id : "");
    } catch (error) {
      console.error("Failed to refresh map editor playlists", error);
    }
  }, []);

  useEffect(() => {
    if (selectedPlaylistId) return;
    const playlistId = getMapEditorTestPlaylistId();
    if (!playlistId) return;

    let cancelled = false;

    void (async () => {
      try {
        const playlist = await playlists.getById(playlistId);
        if (cancelled || selectedPlaylistIdRef.current !== null) return;

        updatePlaylistListEntry(playlist);
        openPlaylistForEditing(playlist);
      } catch (error) {
        console.error("Failed to reopen tested map in editor", error);
        if (!cancelled) {
          setSaveNotice(error instanceof Error ? error.message : "Failed to reopen tested map.");
        }
      } finally {
        if (!cancelled) {
          clearMapEditorTestSession();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [openPlaylistForEditing, selectedPlaylistId, updatePlaylistListEntry]);

  useEffect(() => {
    if (selectedPlaylistId) return;
    // Let an automatically reopened test playlist take precedence.
    queueMicrotask(() => {
      if (!selectedPlaylistIdRef.current) void refreshPlaylistPickerData();
    });
  }, [refreshPlaylistPickerData, selectedPlaylistId]);

  const perkOptions = useMemo(
    () => getSinglePlayerPerkPool().filter((perk) => !config.pauseOverflow || !grantsSkip(perk)),
    [config.pauseOverflow]
  );
  const antiPerkOptions = useMemo(() => getSinglePlayerAntiPerkPool(), []);
  const normalRounds = useMemo(
    () =>
      installedRounds.filter(
        (round: MapEditorInstalledRound) => (round.type ?? "Normal") === "Normal"
      ),
    [installedRounds]
  );
  const cumRounds = useMemo(
    () => installedRounds.filter((round) => round.type === "Cum"),
    [installedRounds]
  );
  const heroGroups = useMemo(() => groupRoundsByHero(normalRounds), [normalRounds]);
  const paletteRounds = useMemo<RoundListItem[]>(
    () =>
      sortMapRoundsByName(installedRounds).map((round) => ({
        roundId: round.id,
        name: round.name,
        author: round.author ?? null,
        type: round.type ?? null,
        difficulty: round.difficulty ?? null,
        durationSec: getRoundDurationSec(round),
        previewImage:
          "previewImage" in round && typeof round.previewImage === "string"
            ? round.previewImage
            : null,
        startTime:
          typeof round.startTime === "number" && Number.isFinite(round.startTime)
            ? round.startTime
            : null,
        endTime:
          typeof round.endTime === "number" && Number.isFinite(round.endTime)
            ? round.endTime
            : null,
      })),
    [installedRounds]
  );
  const selectedCumRoundIds = useMemo(
    () =>
      config.cumRoundRefs.map(
        (ref) => resolvePortableRoundRef(ref, installedRounds)?.id ?? ref.idHint ?? ""
      ),
    [config.cumRoundRefs, installedRounds]
  );
  const selectedCumRoundIdSet = useMemo(
    () => new Set(selectedCumRoundIds.filter((id) => id.length > 0)),
    [selectedCumRoundIds]
  );
  const validation = useMemo(
    () => validateGraphConfig(config, installedRounds),
    [config, installedRounds]
  );
  const selectedPlaylistResolution = useMemo(
    () =>
      selectedPlaylist
        ? analyzePlaylistResolution(
            {
              ...selectedPlaylist.config,
              boardConfig: toGraphBoardConfig(config),
            },
            installedRounds
          )
        : null,
    [config, installedRounds, selectedPlaylist]
  );
  const selectedImportReview =
    selectedPlaylist && importedPlaylistReview?.playlistId === selectedPlaylist.id
      ? importedPlaylistReview
      : null;
  const selectedResolutionReview =
    selectedPlaylistResolution && selectedPlaylistResolution.issues.length > 0
      ? selectedPlaylistResolution
      : (selectedImportReview?.analysis ?? null);
  const selectedResolutionActionLabel =
    selectedPlaylistResolution && selectedPlaylistResolution.issues.length > 0
      ? selectedPlaylistResolution.counts.missing > 0
        ? "Resolve Missing"
        : "Review Auto-Resolve"
      : selectedImportReview
        ? "Review Auto-Resolve"
        : null;
  const linearConversionDialogMessage = useMemo(() => {
    if (!linearConversionDialogOpen) return "";
    const linearConversionPreview = convertEditorGraphToLinearBoardConfig(config);
    const droppedNodeCount = linearConversionPreview.droppedNodeIds.length;
    const droppedEdgeCount = linearConversionPreview.droppedEdgeIds.length;
    const base = t`This conversion follows the first path from Start. Branches, graph-only nodes, text, gates, labels, and map styling may be lost if the map is complicated.`;
    const counts =
      droppedNodeCount > 0 || droppedEdgeCount > 0
        ? t`This conversion would drop ${droppedNodeCount} nodes and ${droppedEdgeCount} edges.`
        : "";
    return counts ? `${base}\n\n${counts}` : base;
  }, [config, linearConversionDialogOpen, t]);

  const selectedNode = useMemo(
    () =>
      selection.primaryNodeId
        ? (config.nodes.find((node) => node.id === selection.primaryNodeId) ?? null)
        : null,
    [config.nodes, selection.primaryNodeId]
  );

  const selectedEdge = useMemo(
    () =>
      selection.selectedEdgeId
        ? (config.edges.find((edge) => edge.id === selection.selectedEdgeId) ?? null)
        : null,
    [config.edges, selection.selectedEdgeId]
  );

  const selectedTextAnnotation = useMemo(
    () =>
      selection.selectedTextAnnotationId
        ? (config.textAnnotations.find(
            (annotation) => annotation.id === selection.selectedTextAnnotationId
          ) ?? null)
        : null,
    [config.textAnnotations, selection.selectedTextAnnotationId]
  );

  const outgoingEdgesForSelectedNode = useMemo(() => {
    if (!selectedNode) return [];
    return config.edges.filter((edge) => edge.fromNodeId === selectedNode.id);
  }, [config.edges, selectedNode]);
  const fixedRoundNodeCount = useMemo(
    () => config.nodes.filter((node) => node.kind === "round").length,
    [config.nodes]
  );
  const canBulkEditRounds = fixedRoundNodeCount > 0 && normalRounds.length > 0;

  const tilesByKind = useMemo(() => {
    const map = new Map<EditorNode["kind"], TileCatalogTile & { kind: EditorNode["kind"] }>();
    for (const tile of tileCatalog.tiles) {
      if (!map.has(tile.kind)) {
        map.set(tile.kind, tile);
      }
    }
    return map;
  }, [tileCatalog.tiles]);

  const quickAddTileOptions = useMemo<QuickAddTileOption[]>(
    () =>
      tileCatalog.tiles
        .filter((tile) => tile.kind !== "start")
        .map((tile) => ({
          kind: tile.kind,
          label: tile.label,
          icon: tile.icon,
          color: tile.color,
          description: tile.description,
        })),
    [tileCatalog.tiles]
  );

  const filteredTiles = useMemo(() => {
    const query = tileSearch.trim().toLowerCase();
    return tileCatalog.tiles.filter((tile) => {
      if (activeCategory !== "all" && tile.category !== activeCategory) return false;
      if (!query) return true;
      const haystack =
        `${tile.label} ${tile.description ?? ""} ${tile.kind} ${(tile.tags ?? []).join(" ")}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [activeCategory, tileCatalog.tiles, tileSearch]);

  const tileById = useMemo(() => {
    const map = new Map<string, TileCatalogTile & { kind: EditorNode["kind"] }>();
    for (const tile of tileCatalog.tiles) {
      map.set(tile.id, tile);
    }
    return map;
  }, [tileCatalog.tiles]);

  const hotkeyMap = useMemo(() => buildTileHotkeyMap(filteredTiles), [filteredTiles]);

  const activeTile = useMemo(() => {
    return (
      tileCatalog.tiles.find((tile) => tile.kind === activePlacementKind) ??
      filteredTiles[0] ??
      null
    );
  }, [activePlacementKind, filteredTiles, tileCatalog.tiles]);

  const displayNames = useMemo(
    () =>
      new Map(
        config.nodes.map((n) => [n.id, n.kind === "round" ? n.roundRef?.name || n.name : n.name])
      ),
    [config.nodes]
  );
  const selectedEdgeLabel = useMemo(() => {
    if (!selection.selectedEdgeId) return "None";
    const edge = config.edges.find((candidate) => candidate.id === selection.selectedEdgeId);
    if (!edge) return "None";
    return `${displayNames.get(edge.fromNodeId) ?? edge.fromNodeId} → ${displayNames.get(edge.toNodeId) ?? edge.toNodeId}`;
  }, [config.edges, selection.selectedEdgeId, displayNames]);

  const commitSelection = useCallback((next: EditorSelectionState) => {
    setSelection((previous) => (selectionsEqual(previous, next) ? previous : next));
    if (next.selectedTextAnnotationId) setInspectorTab("text");
    else if (next.selectedEdgeId) setInspectorTab("edge");
    else if (next.primaryNodeId) setInspectorTab("node");
  }, []);

  const armTile = useCallback((tile: TileCatalogTile & { kind: EditorNode["kind"] }) => {
    playSelectSound();
    setActivePlacementKind(tile.kind);
    setTool("place");
    setHeroPlacementData(null);
    setRoundPlacementData(null);
  }, []);

  const resolveHeroPlacementData = useCallback(
    (heroId: string): HeroPlacementData | null => {
      const heroGroup = heroGroups.find((group) => group.heroId === heroId);
      if (!heroGroup) return null;
      const chainNodes: HeroChainNodeInput[] = heroGroup.rounds.map((round) => ({
        roundRef: {
          ...(round.id ? { idHint: round.id } : {}),
          name: round.name,
          ...(round.author ? { author: round.author } : {}),
          ...(round.type ? { type: round.type } : {}),
          ...(round.installSourceKey ? { installSourceKeyHint: round.installSourceKey } : {}),
          ...(round.phash ? { phash: round.phash } : {}),
        },
        name: round.name,
      }));
      return { heroId: heroGroup.heroId, heroName: heroGroup.heroName, chainNodes };
    },
    [heroGroups]
  );

  const armHero = useCallback(
    (heroGroupItem: { heroId: string }) => {
      const placementData = resolveHeroPlacementData(heroGroupItem.heroId);
      if (!placementData) return;
      playSelectSound();
      setHeroPlacementData(placementData);
      setRoundPlacementData(null);
      setTool("place");
    },
    [resolveHeroPlacementData]
  );

  const armRound = useCallback(
    (roundItem: RoundListItem) => {
      const round = installedRounds.find((r) => r.id === roundItem.roundId);
      if (!round) return;
      playSelectSound();
      const roundType = round.type ?? "Normal";
      const roundRef: PortableRoundRef = {
        ...(round.id ? { idHint: round.id } : {}),
        name: round.name,
        ...(round.author ? { author: round.author } : {}),
        ...(round.type ? { type: round.type } : {}),
        ...(round.installSourceKey ? { installSourceKeyHint: round.installSourceKey } : {}),
        ...(round.phash ? { phash: round.phash } : {}),
      };
      setRoundPlacementData({
        roundId: round.id,
        displayName: round.name,
        roundRef,
        typeColor: getRoundTypeColor(roundType),
      });
      setHeroPlacementData(null);
      setTool("place");
    },
    [installedRounds]
  );

  const patchNode = useCallback(
    (nodeId: string, patch: Partial<EditorNode>) => {
      updateGraphConfig((previous) => {
        const nextNodes = previous.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          return {
            ...node,
            ...patch,
            styleHint: patch.styleHint ? { ...node.styleHint, ...patch.styleHint } : node.styleHint,
          };
        });
        return {
          ...previous,
          startNodeId: resolveStartNodeId(previous.startNodeId, nextNodes),
          nodes: nextNodes,
        };
      });
    },
    [updateGraphConfig]
  );

  const addAutomationRule = useCallback(
    (rule: EditorAutomationRule) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: [...(previous.automations ?? []), rule],
      }));
      setSelectedAutomationRuleId(rule.id);
      setInspectorTab("automation");
    },
    [updateGraphConfig]
  );

  const patchAutomationRule = useCallback(
    (ruleId: string, patch: Partial<EditorAutomationRule>) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId ? { ...rule, ...patch } : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const patchAutomationTrigger = useCallback(
    (ruleId: string, trigger: EditorAutomationRule["trigger"]) => {
      patchAutomationRule(ruleId, { trigger });
    },
    [patchAutomationRule]
  );

  const patchAutomationConditionsOperator = useCallback(
    (ruleId: string, operator: "all" | "any") => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                conditions: {
                  operator,
                  conditions: rule.conditions?.conditions ?? [],
                },
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const addAutomationCondition = useCallback(
    (ruleId: string, kind: string = "currentNode") => {
      const conditionDefaults: Record<string, AutomationCondition> = {
        currentNode: {
          kind: "currentNode",
          comparator: "is",
          nodeId: configRef.current.startNodeId,
        },
        triggerNode: {
          kind: "triggerNode",
          comparator: "is",
          nodeId: configRef.current.startNodeId,
        },
        hasPerk: { kind: "hasPerk", perkId: "" },
        hasAntiPerk: { kind: "hasAntiPerk", perkId: "" },
        playerMoney: { kind: "playerMoney", comparator: "gt", value: 0 },
        playerScore: { kind: "playerScore", comparator: "gt", value: 0 },
        shieldRounds: { kind: "shieldRounds", comparator: "gt", value: 0 },
        restRemainingMs: { kind: "restRemainingMs", comparator: "gt", value: 0 },
        restState: { kind: "restState", state: "paused" },
        roundState: { kind: "roundState", state: "active" },
        musicState: { kind: "musicState", state: "playing" },
        currentTrack: {
          kind: "currentTrack",
          comparator: "is",
          trackId: configRef.current.music.tracks[0]?.id ?? "",
        },
        background: { kind: "background", comparator: "isSet" },
        ruleCooldown: { kind: "ruleCooldown", state: "active" },
      };
      const newCondition = conditionDefaults[kind] ?? {
        kind: "currentNode",
        comparator: "is",
        nodeId: configRef.current.startNodeId,
      };
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                conditions: {
                  operator: rule.conditions?.operator ?? "all",
                  conditions: [...(rule.conditions?.conditions ?? []), newCondition],
                },
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const patchAutomationCondition = useCallback(
    (ruleId: string, path: number[], patch: Record<string, unknown>) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) => {
          if (rule.id !== ruleId) return rule;
          if (path.length !== 1) return rule;
          const index = path[0]!;
          const conditions = [...(rule.conditions?.conditions ?? [])];
          const current = conditions[index];
          if (!current || "operator" in current) return rule;
          conditions[index] = { ...current, ...patch };
          return {
            ...rule,
            conditions: {
              operator: rule.conditions?.operator ?? "all",
              conditions,
            },
          };
        }),
      }));
    },
    [updateGraphConfig]
  );

  const replaceAutomationConditionKind = useCallback(
    (ruleId: string, path: number[], kind: string) => {
      const conditionDefaults: Record<string, AutomationCondition> = {
        currentNode: {
          kind: "currentNode",
          comparator: "is",
          nodeId: configRef.current.startNodeId,
        },
        triggerNode: {
          kind: "triggerNode",
          comparator: "is",
          nodeId: configRef.current.startNodeId,
        },
        hasPerk: { kind: "hasPerk", perkId: "" },
        hasAntiPerk: { kind: "hasAntiPerk", perkId: "" },
        playerMoney: { kind: "playerMoney", comparator: "gt", value: 0 },
        playerScore: { kind: "playerScore", comparator: "gt", value: 0 },
        shieldRounds: { kind: "shieldRounds", comparator: "gt", value: 0 },
        restRemainingMs: { kind: "restRemainingMs", comparator: "gt", value: 0 },
        restState: { kind: "restState", state: "paused" },
        roundState: { kind: "roundState", state: "active" },
        musicState: { kind: "musicState", state: "playing" },
        currentTrack: {
          kind: "currentTrack",
          comparator: "is",
          trackId: configRef.current.music.tracks[0]?.id ?? "",
        },
        background: { kind: "background", comparator: "isSet" },
        ruleCooldown: { kind: "ruleCooldown", state: "active" },
      };
      const newCondition = conditionDefaults[kind] ?? {
        kind: "currentNode",
        comparator: "is",
        nodeId: configRef.current.startNodeId,
      };
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) => {
          if (rule.id !== ruleId) return rule;
          if (path.length !== 1) return rule;
          const index = path[0]!;
          const conditions = [...(rule.conditions?.conditions ?? [])];
          conditions[index] = newCondition;
          return {
            ...rule,
            conditions: {
              operator: rule.conditions?.operator ?? "all",
              conditions,
            },
          };
        }),
      }));
    },
    [updateGraphConfig]
  );

  const removeAutomationCondition = useCallback(
    (ruleId: string, path: number[]) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) => {
          if (rule.id !== ruleId) return rule;
          if (path.length !== 1) return rule;
          const index = path[0]!;
          return {
            ...rule,
            conditions: {
              operator: rule.conditions?.operator ?? "all",
              conditions: (rule.conditions?.conditions ?? []).filter((_, i) => i !== index),
            },
          };
        }),
      }));
    },
    [updateGraphConfig]
  );

  const addAutomationConditionGroup = useCallback(
    (ruleId: string) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                conditions: {
                  operator: rule.conditions?.operator ?? "all",
                  conditions: [
                    ...(rule.conditions?.conditions ?? []),
                    { operator: "any" as const, conditions: [] },
                  ],
                },
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const addAutomationAction = useCallback(
    (ruleId: string) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                actions: [
                  ...rule.actions,
                  {
                    id: createEditorId("action"),
                    action: { kind: "ui.showToast", message: "Automation fired" },
                  },
                ],
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const patchAutomationAction = useCallback(
    (ruleId: string, actionId: string, patch: Partial<EditorAutomationRule["actions"][number]>) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                actions: rule.actions.map((action) =>
                  action.id === actionId
                    ? {
                        ...action,
                        ...patch,
                      }
                    : action
                ),
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const patchAutomationActionKind = useCallback(
    (ruleId: string, actionId: string, kind: string) => {
      const defaultAction = buildDefaultAction(kind as ActionKind, configRef.current);
      patchAutomationAction(ruleId, actionId, {
        action: defaultAction as EditorAutomationRule["actions"][number]["action"],
      });
    },
    [patchAutomationAction]
  );

  const removeAutomationAction = useCallback(
    (ruleId: string, actionId: string) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).map((rule) =>
          rule.id === ruleId
            ? {
                ...rule,
                actions: rule.actions.filter((action) => action.id !== actionId),
              }
            : rule
        ),
      }));
    },
    [updateGraphConfig]
  );

  const duplicateAutomationRule = useCallback(
    (ruleId: string) => {
      const source = (configRef.current.automations ?? []).find((rule) => rule.id === ruleId);
      if (!source) return;
      const copy: EditorAutomationRule = {
        ...structuredClone(source),
        id: createEditorId("automation"),
        name: `${source.name} Copy`,
        actions: source.actions.map((action) => ({
          ...structuredClone(action),
          id: createEditorId("action"),
        })),
      };
      addAutomationRule(copy);
    },
    [addAutomationRule]
  );

  const disableAllAutomationRules = useCallback(() => {
    updateGraphConfig((previous) => ({
      ...previous,
      automations: (previous.automations ?? []).map((rule) => ({ ...rule, enabled: false })),
    }));
  }, [updateGraphConfig]);

  const deleteAutomationRule = useCallback(
    (ruleId: string) => {
      updateGraphConfig((previous) => ({
        ...previous,
        automations: (previous.automations ?? []).filter((rule) => rule.id !== ruleId),
      }));
      setSelectedAutomationRuleId((previous) => (previous === ruleId ? null : previous));
    },
    [updateGraphConfig]
  );

  const createAutomationForNode = useCallback(
    (nodeId: string) => {
      const rule = createAutomationRule({ kind: "node", nodeId });
      addAutomationRule(rule);
    },
    [addAutomationRule]
  );

  const patchTextAnnotation = useCallback(
    (annotationId: string, patch: Partial<Omit<EditorTextAnnotation, "id">>) => {
      updateGraphConfig((previous) => {
        let changed = false;
        const nextTextAnnotations = previous.textAnnotations.map((annotation) => {
          if (annotation.id !== annotationId) return annotation;
          changed = true;
          return {
            ...annotation,
            ...patch,
            styleHint: patch.styleHint
              ? { ...annotation.styleHint, ...patch.styleHint }
              : annotation.styleHint,
          };
        });
        return changed
          ? {
              ...previous,
              textAnnotations: nextTextAnnotations,
            }
          : previous;
      });
    },
    [updateGraphConfig]
  );

  const toggleCumRound = useCallback(
    (round: MapEditorInstalledRound) => {
      updateGraphConfig((previous) => {
        const nextCumRoundRefs = [...previous.cumRoundRefs];
        const existingIndex = nextCumRoundRefs.findIndex(
          (ref) =>
            resolvePortableRoundRef(ref, installedRounds)?.id === round.id ||
            ref.idHint === round.id
        );
        if (existingIndex >= 0) {
          nextCumRoundRefs.splice(existingIndex, 1);
        } else {
          nextCumRoundRefs.push(toPortableRoundRef(round));
        }
        return {
          ...previous,
          cumRoundRefs: nextCumRoundRefs,
        };
      });
    },
    [installedRounds, updateGraphConfig]
  );

  const moveCumRound = useCallback(
    (roundId: string, direction: -1 | 1) => {
      updateGraphConfig((previous) => {
        const currentIndex = previous.cumRoundRefs.findIndex(
          (ref) =>
            resolvePortableRoundRef(ref, installedRounds)?.id === roundId || ref.idHint === roundId
        );
        if (currentIndex < 0) return previous;
        const nextIndex = currentIndex + direction;
        if (nextIndex < 0 || nextIndex >= previous.cumRoundRefs.length) return previous;
        const nextCumRoundRefs = [...previous.cumRoundRefs];
        const [moved] = nextCumRoundRefs.splice(currentIndex, 1);
        if (!moved) return previous;
        nextCumRoundRefs.splice(nextIndex, 0, moved);
        return {
          ...previous,
          cumRoundRefs: nextCumRoundRefs,
        };
      });
    },
    [installedRounds, updateGraphConfig]
  );

  const removeCumRoundByIndex = useCallback(
    (index: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        cumRoundRefs: previous.cumRoundRefs.filter((_, refIndex) => refIndex !== index),
      }));
    },
    [updateGraphConfig]
  );

  const setPerkTriggerChance = useCallback(
    (value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        perkSelection: {
          ...previous.perkSelection,
          triggerChancePerCompletedRound: Math.max(0, Math.min(1, value)),
        },
      }));
    },
    [updateGraphConfig]
  );

  const setProbabilityScaling = useCallback(
    (key: keyof EditorGraphConfig["probabilityScaling"], value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        probabilityScaling: {
          ...previous.probabilityScaling,
          [key]: Math.max(0, Math.min(1, value)),
        },
      }));
    },
    [updateGraphConfig]
  );

  const setIntermediaryCount = useCallback(
    (key: "minPerTriggeredRound" | "maxPerTriggeredRound", value: number) => {
      updateGraphConfig((previous) => {
        const nextValue = Math.max(1, Math.min(5, Math.floor(value)));
        const intermediarySelection = { ...previous.intermediarySelection, [key]: nextValue };
        if (
          key === "minPerTriggeredRound" &&
          intermediarySelection.minPerTriggeredRound > intermediarySelection.maxPerTriggeredRound
        ) {
          intermediarySelection.maxPerTriggeredRound = intermediarySelection.minPerTriggeredRound;
        } else if (
          key === "maxPerTriggeredRound" &&
          intermediarySelection.maxPerTriggeredRound < intermediarySelection.minPerTriggeredRound
        ) {
          intermediarySelection.minPerTriggeredRound = intermediarySelection.maxPerTriggeredRound;
        }
        return { ...previous, intermediarySelection };
      });
    },
    [updateGraphConfig]
  );

  const setResetIntermediaryProbabilityAfterTrigger = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        resetIntermediaryProbabilityAfterTrigger: value,
      }));
    },
    [updateGraphConfig]
  );

  const setDisableInterjectionsDuringCumRounds = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        disableInterjectionsDuringCumRounds: value,
      }));
    },
    [updateGraphConfig]
  );

  const setAllowPausingDuringFinalCumRound = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        allowPausingDuringFinalCumRound: value,
      }));
    },
    [updateGraphConfig]
  );

  const setResetAntiPerkProbabilityAfterTrigger = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        resetAntiPerkProbabilityAfterTrigger: value,
      }));
    },
    [updateGraphConfig]
  );

  const setCumRoundBonusScore = useCallback(
    (value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        economy: {
          ...previous.economy,
          scorePerCumRoundSuccess: Math.max(0, Math.floor(value)),
        },
      }));
    },
    [updateGraphConfig]
  );

  const setStartingMoney = useCallback(
    (value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        economy: {
          ...previous.economy,
          startingMoney: Math.max(0, Math.floor(value)),
        },
      }));
    },
    [updateGraphConfig]
  );

  const setDiceLimit = useCallback(
    (key: keyof EditorGraphConfig["dice"], value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        dice: {
          ...previous.dice,
          [key]: Math.max(1, Math.min(20, Math.floor(value))),
        },
      }));
    },
    [updateGraphConfig]
  );

  const setDisableDiceAnimation = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        disableDiceAnimation: value,
      }));
    },
    [updateGraphConfig]
  );

  const setSaveMode = useCallback(
    (value: EditorGraphConfig["saveMode"]) => {
      updateGraphConfig((previous) => ({
        ...previous,
        saveMode: value,
      }));
    },
    [updateGraphConfig]
  );

  const setRequiredLevel = useCallback(
    (value: number) => {
      updateGraphConfig((previous) => ({
        ...previous,
        requiredLevel: Math.max(1, Math.min(1_000_000, Math.floor(value))),
      }));
    },
    [updateGraphConfig]
  );

  const setMapBackground = useCallback(
    (background: EditorGraphConfig["style"]["background"] | undefined) => {
      updateGraphConfig((previous) => ({
        ...previous,
        style: {
          ...previous.style,
          background,
        },
      }));
    },
    [updateGraphConfig]
  );

  const patchMapBackground = useCallback(
    (patch: Partial<NonNullable<EditorGraphConfig["style"]["background"]>>) => {
      updateGraphConfig((previous) => {
        const background = normalizeGraphBackgroundMedia({
          ...previous.style.background,
          ...patch,
        });
        return {
          ...previous,
          style: {
            ...previous.style,
            background,
          },
        };
      });
    },
    [updateGraphConfig]
  );

  const chooseMapBackground = useCallback(async () => {
    try {
      const filePath = await window.electronAPI.dialog.selectMapBackgroundFile();
      if (!filePath) return;
      const uri = window.electronAPI.file.convertFileSrc(filePath);
      const background = normalizeGraphBackgroundMedia({
        uri,
        name: getFileNameFromPath(filePath),
      });
      if (!background) {
        playMapInvalidActionSound();
        setSaveNotice("Selected background media is not supported.");
        return;
      }
      setMapBackground(background);
      playSelectSound();
    } catch (error) {
      console.error("Failed to choose map background", error);
      playMapInvalidActionSound();
      setSaveNotice(
        error instanceof Error ? error.message : "Failed to choose map background media."
      );
    }
  }, [setMapBackground]);

  const setRoadPalette = useCallback(
    (palette: EditorGraphConfig["style"]["roadPalette"]) => {
      updateGraphConfig((previous) => ({
        ...previous,
        style: {
          ...previous.style,
          roadPalette: normalizeRoadPalette(palette),
        },
      }));
    },
    [updateGraphConfig]
  );

  const patchRoadPalette = useCallback(
    (patch: Partial<NonNullable<EditorGraphConfig["style"]["roadPalette"]>>) => {
      updateGraphConfig((previous) => ({
        ...previous,
        style: {
          ...previous.style,
          roadPalette: normalizeRoadPalette({
            ...previous.style.roadPalette,
            ...patch,
            presetId: patch.presetId ?? "custom",
          }),
        },
      }));
    },
    [updateGraphConfig]
  );

  const resetRoadPalette = useCallback(() => {
    setRoadPalette({ ...ROAD_PALETTE_PRESETS[0].palette });
  }, [setRoadPalette]);

  const choosePlaylistMusicFiles = useCallback(async () => {
    try {
      const filePaths = await window.electronAPI.dialog.selectMusicFiles();
      if (!filePaths || filePaths.length === 0) return;
      updateGraphConfig((previous) => {
        const existingUris = new Set(previous.music.tracks.map((t) => t.uri));
        const newTracks = filePaths
          .filter((fp) => {
            const uri = window.electronAPI.file.convertFileSrc(fp);
            return !existingUris.has(uri);
          })
          .map((fp) => ({
            id: createEditorId("music"),
            uri: window.electronAPI.file.convertFileSrc(fp),
            name: getFileNameFromPath(fp),
          }));
        if (newTracks.length === 0) return previous;
        return {
          ...previous,
          music: {
            ...previous.music,
            tracks: [...previous.music.tracks, ...newTracks],
          },
        };
      });
      playSelectSound();
    } catch (error) {
      console.error("Failed to choose music files", error);
      playMapInvalidActionSound();
      setSaveNotice(error instanceof Error ? error.message : "Failed to choose music files.");
    }
  }, [updateGraphConfig]);

  const addPlaylistMusicFromUrl = useCallback(
    async ({
      url,
      mode,
    }: {
      url: string;
      mode: "track" | "playlist";
    }): Promise<{ addedCount: number; errorCount: number }> => {
      const trimmed = url.trim();
      if (!trimmed) throw new Error("Please enter a URL");
      try {
        new URL(trimmed);
      } catch {
        throw new Error("Invalid URL format");
      }

      const appendTracks = (
        tracks: Array<{ filePath: string; title: string }>
      ): { addedCount: number } => {
        let addedCount = 0;
        updateGraphConfig((previous) => {
          const existingUris = new Set(previous.music.tracks.map((track) => track.uri));
          const newTracks = tracks.flatMap((track) => {
            const uri = window.electronAPI.file.convertFileSrc(track.filePath);
            if (existingUris.has(uri)) return [];
            existingUris.add(uri);
            addedCount += 1;
            return [
              {
                id: createEditorId("music"),
                uri,
                name: track.title.trim() || getFileNameFromPath(track.filePath),
              },
            ];
          });
          if (newTracks.length === 0) return previous;
          return {
            ...previous,
            music: {
              ...previous.music,
              tracks: [...previous.music.tracks, ...newTracks],
            },
          };
        });
        return { addedCount };
      };

      if (mode === "playlist") {
        const result = await window.electronAPI.dialog.addMusicPlaylistFromUrl(trimmed);
        const { addedCount } = appendTracks(result.tracks);
        if (addedCount > 0) playSelectSound();
        return { addedCount, errorCount: result.errors.length };
      }

      const result = await window.electronAPI.dialog.addMusicFromUrl(trimmed);
      const { addedCount } = appendTracks([{ filePath: result.filePath, title: result.title }]);
      if (addedCount > 0) playSelectSound();
      return { addedCount, errorCount: 0 };
    },
    [updateGraphConfig]
  );

  const removePlaylistMusicTrack = useCallback(
    (trackId: string) => {
      updateGraphConfig((previous) => ({
        ...previous,
        music: {
          ...previous.music,
          tracks: previous.music.tracks.filter((t) => t.id !== trackId),
        },
      }));
    },
    [updateGraphConfig]
  );

  const movePlaylistMusicTrack = useCallback(
    (trackId: string, direction: -1 | 1) => {
      updateGraphConfig((previous) => {
        const tracks = [...previous.music.tracks];
        const index = tracks.findIndex((t) => t.id === trackId);
        if (index < 0) return previous;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= tracks.length) return previous;
        [tracks[index], tracks[targetIndex]] = [tracks[targetIndex], tracks[index]];
        return {
          ...previous,
          music: {
            ...previous.music,
            tracks,
          },
        };
      });
    },
    [updateGraphConfig]
  );

  const clearPlaylistMusicTracks = useCallback(() => {
    updateGraphConfig((previous) => ({
      ...previous,
      music: {
        ...previous.music,
        tracks: [],
      },
    }));
  }, [updateGraphConfig]);

  const setPlaylistMusicLoop = useCallback(
    (value: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        music: {
          ...previous.music,
          loop: value,
        },
      }));
    },
    [updateGraphConfig]
  );

  const togglePerkEnabled = useCallback(
    (perkId: string) => {
      updateGraphConfig((previous) => {
        const enabled = previous.perkPool.enabledPerkIds.includes(perkId);
        return {
          ...previous,
          perkPool: {
            ...previous.perkPool,
            enabledPerkIds: enabled
              ? previous.perkPool.enabledPerkIds.filter((id) => id !== perkId)
              : [...previous.perkPool.enabledPerkIds, perkId],
          },
        };
      });
    },
    [updateGraphConfig]
  );

  const toggleAntiPerkEnabled = useCallback(
    (perkId: string) => {
      updateGraphConfig((previous) => {
        const enabled = previous.perkPool.enabledAntiPerkIds.includes(perkId);
        return {
          ...previous,
          perkPool: {
            ...previous.perkPool,
            enabledAntiPerkIds: enabled
              ? previous.perkPool.enabledAntiPerkIds.filter((id) => id !== perkId)
              : [...previous.perkPool.enabledAntiPerkIds, perkId],
          },
        };
      });
    },
    [updateGraphConfig]
  );

  const setAllPerksEnabled = useCallback(
    (enabled: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        perkPool: {
          ...previous.perkPool,
          enabledPerkIds: enabled ? perkOptions.map((perk) => perk.id) : [],
        },
      }));
    },
    [perkOptions, updateGraphConfig]
  );

  const setAllAntiPerksEnabled = useCallback(
    (enabled: boolean) => {
      updateGraphConfig((previous) => ({
        ...previous,
        perkPool: {
          ...previous.perkPool,
          enabledAntiPerkIds: enabled ? antiPerkOptions.map((perk) => perk.id) : [],
        },
      }));
    },
    [antiPerkOptions, updateGraphConfig]
  );

  const patchEdge = useCallback(
    (edgeId: string, patch: Partial<EditorEdge>) => {
      updateGraphConfig((previous) => {
        const nextEdges = previous.edges.map((edge) =>
          edge.id === edgeId ? { ...edge, ...patch } : edge
        );
        return {
          ...previous,
          edges: nextEdges,
        };
      });
    },
    [updateGraphConfig]
  );

  const createEdge = useCallback(
    (fromNodeId: string, toNodeId: string) => {
      let edgeId: string | null = null;
      const changed = updateGraphConfig((previous) => {
        const sourceNode = previous.nodes.find((node) => node.id === fromNodeId);
        if (sourceNode?.kind === "end") return previous;
        const alreadyConnected = previous.edges.some(
          (edge) => edge.fromNodeId === fromNodeId && edge.toNodeId === toNodeId
        );
        if (alreadyConnected) return previous;
        const nextEdge: EditorEdge = {
          id: createEditorId("edge"),
          fromNodeId,
          toNodeId,
          gateCost: 0,
          weight: 1,
        };
        edgeId = nextEdge.id;
        return {
          ...previous,
          edges: [...previous.edges, nextEdge],
        };
      });

      if (!changed || !edgeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapConnectNodesSound();
      flashTouchedEdge(edgeId);
      commitSelection({
        selectedNodeIds: [toNodeId],
        primaryNodeId: toNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
    },
    [commitSelection, flashTouchedEdge, updateGraphConfig]
  );

  const deleteEdgeBetween = useCallback(
    (fromNodeId: string, toNodeId: string) => {
      let removedEdgeId: string | null = null;
      const changed = updateGraphConfig((previous) => {
        const edge = previous.edges.find(
          (candidate) => candidate.fromNodeId === fromNodeId && candidate.toNodeId === toNodeId
        );
        if (!edge) return previous;
        removedEdgeId = edge.id;
        return {
          ...previous,
          edges: previous.edges.filter((candidate) => candidate.id !== edge.id),
        };
      });

      if (!changed) {
        playMapInvalidActionSound();
        return;
      }
      if (removedEdgeId) {
        flashTouchedEdge(removedEdgeId);
      }
    },
    [flashTouchedEdge, updateGraphConfig]
  );

  const deleteEdgeById = useCallback(
    (edgeId: string) => {
      let removed = false;
      const changed = updateGraphConfig((previous) => {
        const nextEdges = previous.edges.filter((edge) => edge.id !== edgeId);
        removed = nextEdges.length !== previous.edges.length;
        if (!removed) return previous;
        return {
          ...previous,
          edges: nextEdges,
        };
      });

      if (!changed || !removed) {
        playMapInvalidActionSound();
        return;
      }

      flashTouchedEdge(edgeId);
      if (selection.selectedEdgeId === edgeId) {
        commitSelection(EMPTY_EDITOR_SELECTION);
      }
    },
    [commitSelection, flashTouchedEdge, selection.selectedEdgeId, updateGraphConfig]
  );

  const moveNodes = useCallback(
    (nodeIds: string[], deltaWorldX: number, deltaWorldY: number) => {
      if (nodeIds.length === 0) return;
      if (deltaWorldX === 0 && deltaWorldY === 0) return;
      const selectedNodeIds = new Set(nodeIds);
      const changed = updateGraphConfig((previous) => {
        let moved = false;
        const nextNodes = previous.nodes.map((node) => {
          if (!selectedNodeIds.has(node.id)) return node;
          const baseX = Number(node.styleHint?.x ?? 0);
          const baseY = Number(node.styleHint?.y ?? 0);
          const nextPoint = snapToGrid
            ? snapPointToGrid({ x: baseX + deltaWorldX, y: baseY + deltaWorldY })
            : { x: baseX + deltaWorldX, y: baseY + deltaWorldY };
          if (nextPoint.x === baseX && nextPoint.y === baseY) return node;
          moved = true;
          return {
            ...node,
            styleHint: {
              ...node.styleHint,
              x: nextPoint.x,
              y: nextPoint.y,
            },
          };
        });
        return moved
          ? {
              ...previous,
              nodes: nextNodes,
            }
          : previous;
      }, false);

      if (changed) {
        dragSessionRef.current.moved = true;
      }
    },
    [snapToGrid, updateGraphConfig]
  );

  const moveTextAnnotation = useCallback(
    (annotationId: string, deltaWorldX: number, deltaWorldY: number) => {
      if (deltaWorldX === 0 && deltaWorldY === 0) return;
      const changed = updateGraphConfig((previous) => {
        let moved = false;
        const nextTextAnnotations = previous.textAnnotations.map((annotation) => {
          if (annotation.id !== annotationId) return annotation;
          moved = true;
          return {
            ...annotation,
            styleHint: {
              ...annotation.styleHint,
              x: annotation.styleHint.x + deltaWorldX,
              y: annotation.styleHint.y + deltaWorldY,
            },
          };
        });
        return moved
          ? {
              ...previous,
              textAnnotations: nextTextAnnotations,
            }
          : previous;
      }, false);

      if (changed) {
        dragSessionRef.current.moved = true;
      }
    },
    [updateGraphConfig]
  );

  const placeNodeAtWorld = useCallback(
    (kind: EditorNode["kind"], worldX: number, worldY: number) => {
      const tileDefinition = tilesByKind.get(kind);
      let createdNodeId: string | null = null;

      const changed = updateGraphConfig((previous) => {
        const width = Math.max(160, Number(tileDefinition?.width ?? 190));
        const height = Math.max(58, Number(tileDefinition?.height ?? 84));
        const topLeft = snapToGrid
          ? snapPointToGrid({ x: worldX - width / 2, y: worldY - height / 2 })
          : { x: worldX - width / 2, y: worldY - height / 2 };
        const nextNode = createNodeFromTile({
          kind,
          x: topLeft.x,
          y: topLeft.y,
          existingNodes: previous.nodes,
          tileDefinition,
          defaultPerkId: perkOptions[0]?.id,
        });
        createdNodeId = nextNode.id;
        const nextNodes = [...previous.nodes, nextNode];
        return {
          ...previous,
          startNodeId: resolveStartNodeId(previous.startNodeId, nextNodes),
          nodes: nextNodes,
        };
      });

      if (!changed || !createdNodeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      flashPlacedNode(createdNodeId);
      commitSelection({
        selectedNodeIds: [createdNodeId],
        primaryNodeId: createdNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
    },
    [commitSelection, flashPlacedNode, perkOptions, snapToGrid, tilesByKind, updateGraphConfig]
  );

  const quickAddConnectedNode = useCallback(
    (sourceNodeId: string, kind: EditorNode["kind"], worldX: number, worldY: number) => {
      const tileDefinition = tilesByKind.get(kind);
      let createdNodeId: string | null = null;
      let createdEdgeId: string | null = null;

      const changed = updateGraphConfig((previous) => {
        const sourceNode = previous.nodes.find((node) => node.id === sourceNodeId);
        if (!sourceNode || sourceNode.kind === "end") return previous;

        const width = Math.max(160, Number(tileDefinition?.width ?? 190));
        const height = Math.max(58, Number(tileDefinition?.height ?? 84));
        const topLeft = snapToGrid
          ? snapPointToGrid({ x: worldX - width / 2, y: worldY - height / 2 })
          : { x: worldX - width / 2, y: worldY - height / 2 };
        const nextNode = createNodeFromTile({
          kind,
          x: topLeft.x,
          y: topLeft.y,
          existingNodes: previous.nodes,
          tileDefinition,
          defaultPerkId: perkOptions[0]?.id,
        });
        const nextEdge: EditorEdge = {
          id: createEditorId("edge"),
          fromNodeId: sourceNodeId,
          toNodeId: nextNode.id,
          gateCost: 0,
          weight: 1,
        };

        createdNodeId = nextNode.id;
        createdEdgeId = nextEdge.id;
        const nextNodes = [...previous.nodes, nextNode];
        return {
          ...previous,
          startNodeId: resolveStartNodeId(previous.startNodeId, nextNodes),
          nodes: nextNodes,
          edges: [...previous.edges, nextEdge],
        };
      });

      if (!changed || !createdNodeId || !createdEdgeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      playMapConnectNodesSound();
      flashPlacedNode(createdNodeId);
      flashTouchedEdge(createdEdgeId);
      commitSelection({
        selectedNodeIds: [createdNodeId],
        primaryNodeId: createdNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
      setTool("select");
    },
    [
      commitSelection,
      flashPlacedNode,
      flashTouchedEdge,
      perkOptions,
      snapToGrid,
      tilesByKind,
      updateGraphConfig,
    ]
  );

  const duplicateNode = useCallback(
    (nodeId: string, worldX: number, worldY: number) => {
      let createdNodeId: string | null = null;
      const changed = updateGraphConfig((previous) => {
        const sourceNode = previous.nodes.find((node) => node.id === nodeId);
        if (!sourceNode) return previous;
        const cloned = cloneNodeWithOffset(sourceNode, 24, 24, createEditorId);
        const width = Number(cloned.styleHint?.width ?? 190);
        const height = Number(cloned.styleHint?.height ?? 84);
        const topLeft = snapToGrid
          ? snapPointToGrid({ x: worldX - width / 2, y: worldY - height / 2 })
          : { x: worldX - width / 2, y: worldY - height / 2 };
        const nextNode: EditorNode = {
          ...cloned,
          styleHint: {
            ...cloned.styleHint,
            x: topLeft.x,
            y: topLeft.y,
          },
        };
        createdNodeId = nextNode.id;
        const nextNodes = [...previous.nodes, nextNode];
        return {
          ...previous,
          startNodeId: resolveStartNodeId(previous.startNodeId, nextNodes),
          nodes: nextNodes,
        };
      });

      if (!changed || !createdNodeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      flashPlacedNode(createdNodeId);
      commitSelection({
        selectedNodeIds: [createdNodeId],
        primaryNodeId: createdNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
    },
    [commitSelection, flashPlacedNode, snapToGrid, updateGraphConfig]
  );

  const nudgeSelection = useCallback(
    (deltaWorldX: number, deltaWorldY: number) => {
      dragSessionRef.current.moved = false;
      moveNodes(selection.selectedNodeIds, deltaWorldX, deltaWorldY);
      if (dragSessionRef.current.moved) {
        undoManager.push(configRef.current);
        syncHistoryState();
        setAutosaveRevision((revision) => revision + 1);
        dragSessionRef.current.moved = false;
      }
    },
    [moveNodes, selection.selectedNodeIds, syncHistoryState, undoManager]
  );

  const placeHeroChainAtWorld = useCallback(
    (worldX: number, worldY: number, explicitData?: HeroPlacementData) => {
      const data = explicitData ?? heroPlacementData;
      if (!data || data.chainNodes.length === 0) return;

      let firstNodeId: string | null = null;
      let allNodeIds: string[] = [];

      const changed = updateGraphConfig((previous) => {
        const next = createHeroNodeChain(previous, data.chainNodes, worldX, worldY);
        const newNodes = next.nodes.slice(previous.nodes.length);
        allNodeIds = newNodes.map((n) => n.id);
        if (allNodeIds.length > 0) firstNodeId = allNodeIds[0];
        return {
          ...next,
          startNodeId: resolveStartNodeId(previous.startNodeId, next.nodes),
        };
      });

      if (!changed || !firstNodeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      for (const nodeId of allNodeIds) {
        flashPlacedNode(nodeId);
      }
      commitSelection({
        selectedNodeIds: [firstNodeId],
        primaryNodeId: firstNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
      if (!explicitData) {
        setHeroPlacementData(null);
        setTool("select");
      }
    },
    [commitSelection, flashPlacedNode, heroPlacementData, updateGraphConfig]
  );

  const dropHeroAtWorld = useCallback(
    (heroId: string, worldX: number, worldY: number) => {
      const placementData = resolveHeroPlacementData(heroId);
      if (!placementData) return;
      placeHeroChainAtWorld(worldX, worldY, placementData);
    },
    [placeHeroChainAtWorld, resolveHeroPlacementData]
  );

  const placeRoundAtWorld = useCallback(
    (worldX: number, worldY: number, explicitData = roundPlacementData) => {
      const data = explicitData;
      if (!data) return;

      let createdNodeId: string | null = null;
      const changed = updateGraphConfig((previous) => {
        const tileDefinition = tilesByKind.get("round");
        const width = Math.max(160, Number(tileDefinition?.width ?? 190));
        const height = Math.max(58, Number(tileDefinition?.height ?? 84));
        const topLeft = snapToGrid
          ? snapPointToGrid({ x: worldX - width / 2, y: worldY - height / 2 })
          : { x: worldX - width / 2, y: worldY - height / 2 };
        const nextNode: EditorNode = {
          id: createEditorId("round"),
          name: data.displayName,
          kind: "round",
          roundRef: { ...data.roundRef },
          roundPlaylistRefs: [{ ...data.roundRef }],
          styleHint: {
            x: topLeft.x,
            y: topLeft.y,
            width,
            height,
            color: data.typeColor,
            size: tileDefinition?.size,
          },
        };
        createdNodeId = nextNode.id;
        const nextNodes = [...previous.nodes, nextNode];
        return {
          ...previous,
          startNodeId: resolveStartNodeId(previous.startNodeId, nextNodes),
          nodes: nextNodes,
        };
      });

      if (!changed || !createdNodeId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      flashPlacedNode(createdNodeId);
      commitSelection({
        selectedNodeIds: [createdNodeId],
        primaryNodeId: createdNodeId,
        selectedEdgeId: null,
        selectedTextAnnotationId: null,
      });
    },
    [
      commitSelection,
      flashPlacedNode,
      roundPlacementData,
      snapToGrid,
      tilesByKind,
      updateGraphConfig,
    ]
  );

  const dropRoundAtWorld = useCallback(
    (roundId: string, worldX: number, worldY: number) => {
      const round = installedRounds.find((candidate) => candidate.id === roundId);
      if (!round) return;

      const roundType = round.type ?? "Normal";
      const roundRef: PortableRoundRef = {
        idHint: round.id,
        name: round.name,
        ...(round.author ? { author: round.author } : {}),
        ...(round.type ? { type: round.type } : {}),
        ...(round.installSourceKey ? { installSourceKeyHint: round.installSourceKey } : {}),
        ...(round.phash ? { phash: round.phash } : {}),
      };
      placeRoundAtWorld(worldX, worldY, {
        roundId: round.id,
        displayName: round.name,
        roundRef,
        typeColor: getRoundTypeColor(roundType),
      });
    },
    [installedRounds, placeRoundAtWorld]
  );

  const placeTextAtWorld = useCallback(
    (worldX: number, worldY: number) => {
      let createdAnnotationId: string | null = null;
      const changed = updateGraphConfig((previous) => {
        const nextAnnotation: EditorTextAnnotation = {
          id: createEditorId("text"),
          text: DEFAULT_TEXT_ANNOTATION_TEXT,
          styleHint: {
            x: worldX,
            y: worldY,
            color: DEFAULT_TEXT_ANNOTATION_COLOR,
            size: DEFAULT_TEXT_ANNOTATION_SIZE,
          },
        };
        createdAnnotationId = nextAnnotation.id;
        return {
          ...previous,
          textAnnotations: [...previous.textAnnotations, nextAnnotation],
        };
      });

      if (!changed || !createdAnnotationId) {
        playMapInvalidActionSound();
        return;
      }

      playMapPlaceNodeSound();
      commitSelection({
        selectedNodeIds: [],
        primaryNodeId: null,
        selectedEdgeId: null,
        selectedTextAnnotationId: createdAnnotationId,
      });
      setInspectorTab("text");
    },
    [commitSelection, updateGraphConfig]
  );

  const deleteSelection = useCallback(() => {
    const selectedNodeIds = new Set(selection.selectedNodeIds);
    const changed = updateGraphConfig((previous) => deleteSelectionFromConfig(previous, selection));
    if (!changed) {
      return;
    }

    if (connectFromNodeId && selectedNodeIds.has(connectFromNodeId)) {
      setConnectFromNodeId(null);
    }
    commitSelection(EMPTY_EDITOR_SELECTION);
  }, [commitSelection, connectFromNodeId, selection, updateGraphConfig]);

  const handleUndo = useCallback(() => {
    const nextState = undoManager.undo();
    if (!nextState) {
      playMapInvalidActionSound();
      return;
    }
    setConfig(nextState);
    configRef.current = nextState;
    setAutosaveRevision((revision) => revision + 1);
    commitSelection(EMPTY_EDITOR_SELECTION);
    setConnectFromNodeId(null);
    syncHistoryState();
    playMapUndoRedoSound();
  }, [commitSelection, syncHistoryState, undoManager]);

  const handleRedo = useCallback(() => {
    const nextState = undoManager.redo();
    if (!nextState) {
      playMapInvalidActionSound();
      return;
    }
    setConfig(nextState);
    configRef.current = nextState;
    setAutosaveRevision((revision) => revision + 1);
    commitSelection(EMPTY_EDITOR_SELECTION);
    setConnectFromNodeId(null);
    syncHistoryState();
    playMapUndoRedoSound();
  }, [commitSelection, syncHistoryState, undoManager]);

  const handleRealignGraph = useCallback(() => {
    const result = realignGraph(configRef.current, alignmentStrategy);
    if (!result.changed) {
      setSaveNotice("Layout already matches selected strategy.");
      playSelectSound();
      return;
    }

    const changed = updateGraphConfig((previous) => ({
      ...previous,
      nodes: result.nodes,
    }));

    if (!changed) {
      playMapInvalidActionSound();
      return;
    }

    setConnectFromNodeId(null);
    playSelectSound();
  }, [alignmentStrategy, updateGraphConfig]);

  const requestRoundBulkAction = useCallback(
    (action: MapRoundBulkAction) => {
      if (!canBulkEditRounds) {
        playMapInvalidActionSound();
        return;
      }
      setRoundBulkConfirmAction(action);
    },
    [canBulkEditRounds]
  );

  const confirmRoundBulkAction = useCallback(() => {
    const action = roundBulkConfirmAction;
    setRoundBulkConfirmAction(null);
    if (!action) return;

    const changed = updateGraphConfig((previous) => {
      const roundNodes = previous.nodes.filter((node) => node.kind === "round");
      if (roundNodes.length === 0 || normalRounds.length === 0) return previous;

      const assignments =
        action === "difficulty"
          ? sortMapRoundsByDifficulty(
              roundNodes
                .map((node) =>
                  node.roundRef ? resolvePortableRoundRef(node.roundRef, normalRounds) : null
                )
                .filter((round): round is MapEditorInstalledRound => Boolean(round))
            )
          : buildRepeatedRoundAssignment(normalRounds, roundNodes.length, action);

      if (assignments.length === 0) return previous;

      let assignmentIndex = 0;
      const nextNodes = previous.nodes.map((node) => {
        if (node.kind !== "round") return node;
        const assignedRound = assignments[assignmentIndex];
        if (!assignedRound) return node;
        assignmentIndex += 1;
        return {
          ...node,
          roundRef: toPortableRoundRef(assignedRound),
        };
      });

      return {
        ...previous,
        nodes: nextNodes,
      };
    });

    if (!changed) {
      playMapInvalidActionSound();
      return;
    }

    playSelectSound();
  }, [normalRounds, roundBulkConfirmAction, updateGraphConfig]);

  const roundBulkConfirmTitle =
    roundBulkConfirmAction === "order"
      ? t`Reroll rounds in order?`
      : roundBulkConfirmAction === "random"
        ? t`Reroll rounds randomly?`
        : roundBulkConfirmAction === "progressive"
          ? t`Reroll rounds progressively?`
          : t`Reorder rounds by difficulty?`;
  const roundBulkConfirmLabel =
    roundBulkConfirmAction === "order"
      ? t`Apply Order`
      : roundBulkConfirmAction === "random"
        ? t`Reroll Random`
        : roundBulkConfirmAction === "progressive"
          ? t`Apply Progressive`
          : t`Sort by Difficulty`;

  const resetView = useCallback(() => {
    setViewport(DEFAULT_EDITOR_VIEWPORT);
    setSpacePanActive(false);
  }, []);

  const resetGraph = useCallback(() => {
    setResetDialogOpen(true);
  }, []);

  const confirmResetGraph = useCallback(() => {
    setResetDialogOpen(false);
    playSelectSound();
    const nextConfig = makeStartingConfig();
    setConfig(nextConfig);
    configRef.current = nextConfig;
    setAutosaveRevision((revision) => revision + 1);
    undoManager.reset(nextConfig);
    syncHistoryState();
    commitSelection(EMPTY_EDITOR_SELECTION);
    setConnectFromNodeId(null);
    setTool("select");
    resetView();
    setIsDirty(true);
    setSaveNotice(null);
  }, [commitSelection, resetView, syncHistoryState, undoManager]);

  const createUpdatedPlaylistConfig = useCallback((playlist: StoredPlaylist) => {
    return {
      ...playlist.config,
      boardConfig: toGraphBoardConfig(configRef.current),
      perkSelection: {
        ...playlist.config.perkSelection,
        ...configRef.current.perkSelection,
      },
      perkPool: {
        enabledPerkIds: [...configRef.current.perkPool.enabledPerkIds],
        enabledAntiPerkIds: [...configRef.current.perkPool.enabledAntiPerkIds],
      },
      intermediarySelection: { ...configRef.current.intermediarySelection },
      probabilityScaling: {
        ...playlist.config.probabilityScaling,
        ...configRef.current.probabilityScaling,
        resetIntermediaryProbabilityAfterTrigger:
          configRef.current.resetIntermediaryProbabilityAfterTrigger,
        resetAntiPerkProbabilityAfterTrigger:
          configRef.current.resetAntiPerkProbabilityAfterTrigger,
      },
      economy: {
        ...playlist.config.economy,
        ...configRef.current.economy,
      },
      dice: { ...configRef.current.dice },
      disableDiceAnimation: configRef.current.disableDiceAnimation,
      disableInterjectionsDuringCumRounds:
        configRef.current.disableInterjectionsDuringCumRounds ?? true,
      pauseOverflow: configRef.current.pauseOverflow,
      excludeCumRounds: configRef.current.excludeCumRounds,
      allowPausingDuringFinalCumRound: configRef.current.allowPausingDuringFinalCumRound,
      saveMode: configRef.current.saveMode,
      requiredLevel: Math.max(1, Math.floor(configRef.current.requiredLevel ?? 1)),
      music:
        configRef.current.music.tracks.length > 0
          ? {
              tracks: configRef.current.music.tracks.map((track) => ({ ...track })),
              loop: configRef.current.music.loop,
            }
          : undefined,
    };
  }, []);

  const persistEditedPlaylist = useCallback(
    async (playlist: StoredPlaylist): Promise<StoredPlaylist | null> => {
      const nextName = playlistNameDraft.trim();
      if (!nextName) {
        playMapInvalidActionSound();
        setSaveNotice("Cannot continue: Map name cannot be empty.");
        return null;
      }

      const validation = validateGraphConfig(configRef.current, installedRounds);
      if (validation.hardBlocked) {
        playMapInvalidActionSound();
        const firstError = validation.errors[0]?.message ?? "Map contains validation errors.";
        setSaveNotice(`Cannot continue: ${firstError}`);
        return null;
      }

      const updated = await playlists.update({
        playlistId: playlist.id,
        name: nextName,
        description: playlistDescriptionDraft,
        config: createUpdatedPlaylistConfig(playlist),
      });
      updatePlaylistListEntry(updated);
      setPlaylistNameDraft(updated.name);
      setPlaylistDescriptionDraft(updated.description ?? "");
      if (importedPlaylistReview?.playlistId === playlist.id) {
        setImportedPlaylistReview(null);
      }
      setIsDirty(false);
      if (validation.warnings.length > 0) {
        setSaveNotice(`Saved with ${validation.warnings.length} warning(s).`);
      } else {
        setSaveNotice(`Saved "${updated.name}".`);
      }
      return updated;
    },
    [
      createUpdatedPlaylistConfig,
      importedPlaylistReview?.playlistId,
      installedRounds,
      playlistNameDraft,
      playlistDescriptionDraft,
      updatePlaylistListEntry,
    ]
  );

  const handleCreatePlaylist = useCallback(async () => {
    if (createPlaylistPending) return;
    const trimmedName = newPlaylistName.trim();
    const playlistName =
      trimmedName.length > 0 ? trimmedName : `Map Playlist ${playlistList.length + 1}`;
    setCreatePlaylistPending(true);
    setSaveNotice(null);
    try {
      const config = createPlaylistConfigFromEditorConfig(makeStartingConfig());
      const created = await playlists.create({ name: playlistName, config });
      updatePlaylistListEntry(created);
      setNewPlaylistName("");
      openPlaylistForEditing(created);
      setArrange(true);
    } catch (error) {
      console.error("Failed to create playlist from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to create playlist.");
      playMapInvalidActionSound();
    } finally {
      setCreatePlaylistPending(false);
    }
  }, [
    createPlaylistPending,
    newPlaylistName,
    openPlaylistForEditing,
    playlistList.length,
    updatePlaylistListEntry,
  ]);

  const handleDuplicatePlaylist = useCallback(
    async (playlist: StoredPlaylist) => {
      if (managePlaylistPendingId) return;
      playSelectSound();
      setManagePlaylistPendingId(playlist.id);
      setPlaylistPendingAction("duplicate");
      setSaveNotice(null);
      try {
        const duplicated = await playlists.duplicate(playlist.id);
        updatePlaylistListEntry(duplicated);
        openPlaylistForEditing(duplicated);
        setSaveNotice(`Copied "${playlist.name}" to "${duplicated.name}".`);
      } catch (error) {
        console.error("Failed to copy playlist from map editor", error);
        setSaveNotice(error instanceof Error ? error.message : "Failed to copy playlist.");
        playMapInvalidActionSound();
      } finally {
        setManagePlaylistPendingId(null);
        setPlaylistPendingAction(null);
      }
    },
    [managePlaylistPendingId, openPlaylistForEditing, updatePlaylistListEntry]
  );

  const requestDeletePlaylist = useCallback(
    (playlist: StoredPlaylist) => {
      if (managePlaylistPendingId) return;
      playSelectSound();
      setPlaylistDeleteTarget(playlist);
    },
    [managePlaylistPendingId]
  );

  const confirmDeletePlaylist = useCallback(async () => {
    if (!playlistDeleteTarget || managePlaylistPendingId) return;
    setManagePlaylistPendingId(playlistDeleteTarget.id);
    setPlaylistPendingAction("delete");
    setSaveNotice(null);
    try {
      await playlists.remove(playlistDeleteTarget.id);
      playlistPickerRevisionRef.current += 1;
      setPlaylistList((previous) =>
        previous.filter((playlist) => playlist.id !== playlistDeleteTarget.id)
      );
      if (activePlaylistId === playlistDeleteTarget.id) {
        setActivePlaylistId("");
      }
      setSaveNotice(`Deleted "${playlistDeleteTarget.name}".`);
      setPlaylistDeleteTarget(null);
    } catch (error) {
      console.error("Failed to delete playlist from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to delete playlist.");
      playMapInvalidActionSound();
    } finally {
      setManagePlaylistPendingId(null);
      setPlaylistPendingAction(null);
    }
  }, [activePlaylistId, managePlaylistPendingId, playlistDeleteTarget]);

  const handleOpenPlaylistPicker = useCallback(async () => {
    if (!(await flushEditorDraft())) {
      setFailedSaveExitTarget("picker");
      return;
    }
    playSelectSound();
    setSelectedPlaylistId(null);
    selectedPlaylistIdRef.current = null;
    setPlaylistNameDraft("");
    setPlaylistDescriptionDraft("");
    setSaveNotice(null);
    void refreshPlaylistPickerData();
  }, [flushEditorDraft, refreshPlaylistPickerData]);

  const confirmDiscardAndOpenPicker = useCallback(() => {
    setDiscardPlaylistDialogOpen(false);
    playSelectSound();
    setSelectedPlaylistId(null);
    selectedPlaylistIdRef.current = null;
    setPlaylistNameDraft("");
    setPlaylistDescriptionDraft("");
    setSaveNotice(null);
    void refreshPlaylistPickerData();
  }, [refreshPlaylistPickerData]);

  const doImportPlaylist = useCallback(async () => {
    setDiscardImportDialogOpen(false);
    playSelectSound();
    setImportPending(true);
    setSaveNotice(null);
    setIsDirty(false);
    try {
      const filePath = await window.electronAPI.dialog.selectPlaylistImportFile();
      if (!filePath) return;
      const analysis = await playlists.analyzeImportFile(filePath);
      if (analysis.resolution.counts.missing > 0) {
        setResolutionModalState({
          context: "import",
          title: `Import ${analysis.metadata.name}`,
          filePath,
          analysis: analysis.resolution,
        });
        return;
      }
      const imported = await playlists.importFromFile({ filePath });
      updatePlaylistListEntry(imported.playlist);
      setActivePlaylistId(imported.playlist.id);
      openPlaylistForEditing(imported.playlist);
      if (analysis.resolution.issues.length > 0) {
        setImportedPlaylistReview({
          playlistId: imported.playlist.id,
          analysis: analysis.resolution,
        });
      } else {
        setImportedPlaylistReview(null);
      }
      setSaveNotice(
        analysis.resolution.counts.suggested > 0
          ? `Imported "${imported.playlist.name}" with ${analysis.resolution.counts.suggested} auto-resolved ref(s).`
          : `Imported "${imported.playlist.name}".`
      );
    } catch (error) {
      console.error("Failed to import playlist from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to import playlist.");
      playMapInvalidActionSound();
    } finally {
      setImportPending(false);
    }
  }, [openPlaylistForEditing, updatePlaylistListEntry]);

  const handleExportPlaylist = useCallback(async () => {
    if (!selectedPlaylist) return;
    if (importPending || savePending || testMapPending) return;

    playSelectSound();
    setSavePending(true);
    setSaveNotice(null);
    try {
      if (!(await flushEditorDraft())) return;
      const filePath = await window.electronAPI.dialog.selectPlaylistExportPath(
        selectedPlaylist.name
      );
      if (!filePath) return;

      const playlistToExport = isEditorDirty
        ? await persistEditedPlaylist(selectedPlaylist)
        : selectedPlaylist;
      if (!playlistToExport) return;

      await playlists.exportToFile(playlistToExport.id, filePath);
      setSaveNotice(`Exported "${playlistToExport.name}".`);
    } catch (error) {
      console.error("Failed to export playlist from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to export playlist.");
      playMapInvalidActionSound();
    } finally {
      setSavePending(false);
    }
  }, [
    importPending,
    flushEditorDraft,
    isEditorDirty,
    persistEditedPlaylist,
    savePending,
    selectedPlaylist,
    testMapPending,
  ]);

  const handleExportPlaylistPackage = useCallback(async () => {
    if (!selectedPlaylist) return;
    if (importPending || savePending || testMapPending) return;

    playSelectSound();
    setShowPackExportDialog(true);
  }, [importPending, savePending, selectedPlaylist, testMapPending]);

  const handleStartPlaylistPackageExport = useCallback(
    async (input: {
      compressionMode: "copy" | "av1";
      compressionStrength: number;
      audioBitrateKbps: 128 | 192 | 256;
      includeMedia: boolean;
      includeAcquisitionSources: boolean;
      replaceOriginalLinksWithAcquisition: boolean;
      asFpack: boolean;
    }): Promise<boolean> => {
      if (!selectedPlaylist) return false;
      if (importPending || savePending || testMapPending) return false;

      setSavePending(true);
      setSaveNotice(null);
      try {
        if (!(await flushEditorDraft())) return false;
        const directoryPath = await window.electronAPI.dialog.selectPlaylistExportDirectory(
          selectedPlaylist.name
        );
        if (!directoryPath) return false;

        const playlistToExport = isEditorDirty
          ? await persistEditedPlaylist(selectedPlaylist)
          : selectedPlaylist;
        if (!playlistToExport) return false;

        setShowExportOverlay(true);
        void (async () => {
          try {
            const result = await playlists.exportPackage({
              playlistId: playlistToExport.id,
              directoryPath,
              compressionMode: input.compressionMode,
              compressionStrength: input.compressionStrength,
              audioBitrateKbps: input.audioBitrateKbps,
              includeMedia: input.includeMedia,
              includeAcquisitionSources: input.includeAcquisitionSources,
              replaceOriginalLinksWithAcquisition: input.replaceOriginalLinksWithAcquisition,
              asFpack: input.asFpack,
            });
            setSaveNotice(`Exported "${playlistToExport.name}" pack to ${result.exportDir}.`);
          } catch (error) {
            console.error("Failed to export playlist package from map editor", error);
            setSaveNotice(
              error instanceof Error ? error.message : "Failed to export playlist package."
            );
            setShowExportOverlay(false);
            playMapInvalidActionSound();
          } finally {
            setSavePending(false);
          }
        })();

        return true;
      } catch (error) {
        console.error("Failed to export playlist package from map editor", error);
        setSaveNotice(
          error instanceof Error ? error.message : "Failed to export playlist package."
        );
        playMapInvalidActionSound();
        return false;
      }
    },
    [
      importPending,
      flushEditorDraft,
      isEditorDirty,
      persistEditedPlaylist,
      savePending,
      selectedPlaylist,
      testMapPending,
    ]
  );

  const handleAbortPlaylistExport = useCallback(async () => {
    setIsAbortingExport(true);
    try {
      const status = await playlists.abortExportPackage();
      setExportStatus(status);
    } catch (error) {
      console.error("Failed to abort playlist export from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to abort playlist export.");
      setIsAbortingExport(false);
    }
  }, []);

  const handleSavePlaylist = useCallback(async () => {
    if (!selectedPlaylist) return;
    if (importPending || savePending || testMapPending) return;
    setSavePending(true);
    try {
      const draftSaved = await flushEditorDraft();
      if (!draftSaved) return;
      const currentValidation = validateGraphConfig(configRef.current, installedRounds);
      if (!playlistNameDraft.trim() || currentValidation.hardBlocked) {
        const issueCount = currentValidation.errors.length + (playlistNameDraft.trim() ? 0 : 1);
        setSaveNotice(
          `Draft saved — fix ${issueCount} playability issue${issueCount === 1 ? "" : "s"} before exporting.`
        );
        return;
      }
      await persistEditedPlaylist(selectedPlaylist);
    } catch (error) {
      console.error("Failed to save playlist from map editor", error);
      setSaveNotice(error instanceof Error ? error.message : "Failed to save playlist.");
      playMapInvalidActionSound();
    } finally {
      setSavePending(false);
    }
  }, [
    flushEditorDraft,
    importPending,
    installedRounds,
    persistEditedPlaylist,
    playlistNameDraft,
    savePending,
    selectedPlaylist,
    testMapPending,
  ]);

  const liveEditorRef = useRef<LiveMapEditor>(null!);
  const liveEditor: LiveMapEditor = {
    read: () => ({
      playlistId: selectedPlaylistIdRef.current,
      name: playlistNameDraft,
      config: configRef.current,
      selection,
      viewport,
      tool,
      showGrid,
      snapToGrid,
      validation: validateGraphConfig(configRef.current, installedRounds),
      dirty: isDirty,
      draftSaveStatus,
      saveNotice,
      canUndo: undoManager.canUndo(),
      canRedo: undoManager.canRedo(),
      tileCatalog,
    }),
    busy: () => dragSessionRef.current.active || importPending || savePending || testMapPending,
    apply: (next) => {
      updateGraphConfig(() => next, true);
    },
    undo: handleUndo,
    redo: handleRedo,
    saveDraft: flushEditorDraft,
    publish: async () => {
      if (!selectedPlaylist) throw new Error("Choose or create a playlist first.");
      const configBeforeSave = JSON.stringify(configRef.current);
      if (!(await flushEditorDraft())) throw new Error("Draft saving failed.");
      if (
        selectedPlaylistIdRef.current !== selectedPlaylist.id ||
        JSON.stringify(configRef.current) !== configBeforeSave ||
        draftUiStateRef.current.name !== playlistNameDraft ||
        draftUiStateRef.current.description !== playlistDescriptionDraft
      ) {
        throw new Error("The live editor changed while saving. Inspect again before publishing.");
      }
      const updated = await persistEditedPlaylist(selectedPlaylist);
      if (!updated)
        throw new Error("Map cannot be published. Inspect validation and the map name.");
      return { published: true, playlistId: updated.id };
    },
  };
  useLayoutEffect(() => {
    liveEditorRef.current = liveEditor;
  });
  useEffect(() => registerMapEditor(() => liveEditorRef.current), []);

  const handleConfirmLinearConversion = useCallback(async () => {
    setLinearConversionDialogOpen(false);
    if (!selectedPlaylist) {
      setSaveNotice(t`Failed to convert playlist to linear.`);
      playMapInvalidActionSound();
      return;
    }
    if (importPending || savePending || testMapPending) return;

    setSavePending(true);
    setSaveNotice(null);
    try {
      const conversion = convertEditorGraphToLinearBoardConfig(configRef.current);
      const parsedConfig = ZPlaylistConfig.parse({
        ...selectedPlaylist.config,
        boardConfig: conversion.boardConfig,
      });
      const nextName = playlistNameDraft.trim() || selectedPlaylist.name;
      const updated = await playlists.update({
        playlistId: selectedPlaylist.id,
        name: nextName,
        description: playlistDescriptionDraft,
        config: parsedConfig,
      });
      await playlists.setActive(updated.id);
      updatePlaylistListEntry(updated);
      setActivePlaylistId(updated.id);
      setPlaylistNameDraft(updated.name);
      setPlaylistDescriptionDraft(updated.description ?? "");
      if (importedPlaylistReview?.playlistId === selectedPlaylist.id) {
        setImportedPlaylistReview(null);
      }
      setIsDirty(false);
      setSaveNotice(t`Converted "${updated.name}" to a linear playlist.`);
      playSelectSound();
      await navigate({
        to: "/playlist-workshop",
      });
    } catch (error) {
      console.error("Failed to convert playlist to linear", error);
      setSaveNotice(
        error instanceof Error ? error.message : t`Failed to convert playlist to linear.`
      );
      playMapInvalidActionSound();
    } finally {
      setSavePending(false);
    }
  }, [
    importedPlaylistReview,
    importPending,
    navigate,
    playlistNameDraft,
    playlistDescriptionDraft,
    savePending,
    selectedPlaylist,
    t,
    testMapPending,
    updatePlaylistListEntry,
  ]);

  const handleTestMap = useCallback(
    async (testStartNodeId?: string) => {
      if (!selectedPlaylist) return;
      if (importPending || savePending || testMapPending) return;
      setTestMapPending(true);
      try {
        if (!(await flushEditorDraft())) return;
        const candidateConfig = createUpdatedPlaylistConfig(selectedPlaylist);
        const testBuild = buildMapEditorTestConfig(
          configRef.current,
          candidateConfig,
          installedRounds,
          testStartNodeId
        );
        if (!testBuild.ok) {
          setSaveNotice(
            `Cannot test: ${testBuild.blockingIssues[0] ?? "Map cannot be repaired safely."}`
          );
          setInspectorCollapsed(false);
          setInspectorTab("validation");
          playMapInvalidActionSound();
          return;
        }
        const launchNonce = Date.now();
        setMapEditorTestOverride({
          version: 1,
          playlistId: selectedPlaylist.id,
          launchNonce,
          ...(testStartNodeId ? { startNodeId: testStartNodeId } : {}),
          config: testBuild.config,
          repair: testBuild.repair,
        });
        playSelectSound();
        await navigate({
          to: "/game",
          search: {
            playlistId: selectedPlaylist.id,
            launchNonce,
          },
        });
      } catch (error) {
        console.error("Failed to start map test", error);
        setSaveNotice(error instanceof Error ? error.message : "Failed to start map test.");
        playMapInvalidActionSound();
      } finally {
        setTestMapPending(false);
      }
    },
    [
      createUpdatedPlaylistConfig,
      flushEditorDraft,
      importPending,
      installedRounds,
      navigate,
      savePending,
      selectedPlaylist,
      testMapPending,
    ]
  );

  const handleEditorContextMenu = useCallback((target: ContextMenuTarget) => {
    if (target.kind !== "node") {
      setNodeContextMenu(null);
      return;
    }
    setNodeContextMenu({
      nodeId: target.nodeId,
      screenX: target.screenX,
      screenY: target.screenY,
    });
  }, []);

  useEffect(() => {
    if (!nodeContextMenu) return;
    const close = () => setNodeContextMenu(null);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("mousedown", close);
    };
  }, [nodeContextMenu]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isTyping = isTextInputElement(event.target);
      if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
        if (!isTyping) {
          setSpacePanActive(true);
          event.preventDefault();
        }
        return;
      }
      if (isTyping) return;
      if (!selectedPlaylist) return;

      const key = event.key.toLowerCase();
      const usesCommand = event.metaKey || event.ctrlKey;

      if (usesCommand && key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if (usesCommand && key === "y") {
        event.preventDefault();
        handleRedo();
        return;
      }

      if (usesCommand && key === "s") {
        event.preventDefault();
        void handleSavePlaylist();
        return;
      }

      if (!design) return;
      if (!usesCommand && (key === "x" || event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        deleteSelection();
        return;
      }

      if (sidebarTab === "tiles" && event.key >= "1" && event.key <= "9") {
        const tileId = hotkeyMap[event.key];
        if (!tileId) return;
        const tile = tileById.get(tileId);
        if (!tile) return;
        event.preventDefault();
        armTile(tile);
        return;
      }

      if (key === "escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (nodeContextMenu) {
          setNodeContextMenu(null);
          return;
        }
        if (helpOpen) {
          setHelpOpen(false);
          return;
        }
        setConnectFromNodeId(null);
        commitSelection(EMPTY_EDITOR_SELECTION);
        return;
      }

      if (key === "v") {
        event.preventDefault();
        playSelectSound();
        setTool("select");
        return;
      }

      if (key === "p") {
        event.preventDefault();
        playSelectSound();
        setTool("place");
        return;
      }

      if (key === "c") {
        event.preventDefault();
        playSelectSound();
        setTool("connect");
        return;
      }

      if (key === "t") {
        event.preventDefault();
        playSelectSound();
        setTool("text");
        return;
      }

      if (key === "g") {
        event.preventDefault();
        playSelectSound();
        setShowGrid((previous) => !previous);
        return;
      }

      if (key === "l") {
        event.preventDefault();
        handleRealignGraph();
        return;
      }

      if (event.key === "0") {
        event.preventDefault();
        resetView();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        setSpacePanActive(false);
      }
    };

    const onWindowBlur = () => {
      setSpacePanActive(false);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [
    design,
    armTile,
    commitSelection,
    deleteSelection,
    handleRealignGraph,
    handleRedo,
    handleSavePlaylist,
    handleUndo,
    hotkeyMap,
    helpOpen,
    nodeContextMenu,
    resetView,
    selectedPlaylist,
    sidebarTab,
    tileById,
  ]);

  const categoryTabs = useMemo<Array<{ id: TileCatalogCategory["id"] | "all"; label: string }>>(
    () => [{ id: "all", label: t`All` }, ...tileCatalog.categories],
    [t, tileCatalog.categories]
  );

  const inspectorTabs = useMemo<ReadonlyArray<{ id: InspectorTab; label: string }>>(
    () => [
      { id: "node", label: t`Node` },
      { id: "edge", label: t`Edge` },
      { id: "text", label: t`Text` },
      { id: "settings", label: t`Settings` },
      { id: "automation", label: t`Automations` },
      { id: "validation", label: t`Checks` },
    ],
    [t]
  );

  const handleToggleGrid = useCallback(() => {
    playSelectSound();
    setShowGrid((previous) => !previous);
  }, []);

  const handleToggleSnapToGrid = useCallback(() => {
    playSelectSound();
    setSnapToGrid((previous) => !previous);
  }, []);

  const handleSetConnectFromNode = useCallback((nodeId: string) => {
    setConnectFromNodeId(nodeId);
  }, []);

  const handleSetConnectTool = useCallback(() => {
    setTool("connect");
  }, []);

  const handleSelectValidationIssue = useCallback(
    (issue: GraphValidationMessage) => {
      if (issue.nodeId) {
        const node = configRef.current.nodes.find((entry) => entry.id === issue.nodeId);
        commitSelection({
          selectedNodeIds: [issue.nodeId],
          primaryNodeId: issue.nodeId,
          selectedEdgeId: null,
          selectedTextAnnotationId: null,
        });
        setInspectorTab("node");
        if (node?.styleHint) {
          setViewport((previous) => ({
            ...previous,
            x: window.innerWidth * 0.5 - Number(node.styleHint?.x ?? 0) * previous.zoom,
            y: window.innerHeight * 0.45 - Number(node.styleHint?.y ?? 0) * previous.zoom,
          }));
        }
      } else if (issue.edgeId) {
        commitSelection({
          selectedNodeIds: [],
          primaryNodeId: null,
          selectedEdgeId: issue.edgeId,
          selectedTextAnnotationId: null,
        });
        setInspectorTab("edge");
      }
    },
    [commitSelection]
  );

  const navigateBack = useCallback(async () => {
    if (selectedPlaylist && !(await flushEditorDraft())) {
      setFailedSaveExitTarget("home");
      return;
    }
    playSelectSound();
    await navigate({ to: "/" });
  }, [flushEditorDraft, navigate, selectedPlaylist]);

  useControllerSurface({
    id: "map-editor-main-route",
    scopeRef: editorScopeRef,
    priority: 20,
    enabled: Boolean(selectedPlaylist),
    initialFocusId: "map-editor-export-fplay",
    onBack: () => {
      void navigateBack();
      return true;
    },
  });

  const fitPreview = useCallback((overview = false) => {
    const host = canvasHost.current;
    const bounds = computeNodeBounds(configRef.current.nodes, configRef.current.textAnnotations);
    if (!host || !bounds || !host.clientWidth || !host.clientHeight) return;
    const zoom = Math.min(
      1,
      Math.max(
        0.001,
        Math.min(
          (host.clientWidth - 64) / Math.max(1, bounds.maxX - bounds.minX),
          (host.clientHeight - 64) / Math.max(1, bounds.maxY - bounds.minY)
        )
      )
    );
    if (!overview && zoom < 0.5) {
      const start = configRef.current.nodes.find((n) => n.id === configRef.current.startNodeId);
      const { x = 0, y = 0, width = 190, height = 84 } = start?.styleHint ?? {};
      const scale = 0.82;
      const clamp = (v: number, min: number, max: number) =>
        min > max ? (min + max) / 2 : Math.max(min, Math.min(v, max));
      setPreviewView({
        zoom: scale,
        x: clamp(
          host.clientWidth / 2 - (x + width / 2) * scale,
          host.clientWidth - 48 - bounds.maxX * scale,
          48 - bounds.minX * scale
        ),
        y: clamp(
          host.clientHeight / 2 - (y + height / 2) * scale,
          host.clientHeight - 48 - bounds.maxY * scale,
          48 - bounds.minY * scale
        ),
      });
      return;
    }
    setPreviewView({
      zoom,
      x: (host.clientWidth - (bounds.minX + bounds.maxX) * zoom) / 2,
      y: (host.clientHeight - (bounds.minY + bounds.maxY) * zoom) / 2,
    });
  }, []);
  useLayoutEffect(() => {
    if (design || !canvasHost.current) return;
    fitPreview();
    if (typeof ResizeObserver === "undefined") return;
    let width = canvasHost.current.clientWidth,
      height = canvasHost.current.clientHeight;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || (width === entry.contentRect.width && height === entry.contentRect.height))
        return;
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      fitPreview();
    });
    observer.observe(canvasHost.current);
    return () => observer.disconnect();
  }, [design, fitPreview, selectedPlaylistId]);
  useLayoutEffect(() => {
    const host = canvasHost.current;
    if (design || !host || !selectedNode?.styleHint || !host.clientWidth) return;
    const { x = 0, y = 0, width = 190, height = 84 } = selectedNode.styleHint;
    setPreviewView((view) => {
      const cx = x + width / 2,
        cy = y + height / 2;
      const sx = view.x + cx * view.zoom,
        sy = view.y + cy * view.zoom;
      if (
        view.zoom >= 0.35 &&
        sx > 64 &&
        sy > 48 &&
        sx < host.clientWidth - 64 &&
        sy < host.clientHeight - 48
      )
        return view;
      const zoom = Math.max(view.zoom, 0.65);
      return { zoom, x: host.clientWidth / 2 - cx * zoom, y: host.clientHeight / 2 - cy * zoom };
    });
  }, [selectedNode, design, config.nodes.length, config.edges.length]);
  function zoomPreview(factor: number) {
    const host = canvasHost.current;
    if (!host) return;
    const cx = host.clientWidth / 2,
      cy = host.clientHeight / 2;
    setPreviewView((view) => {
      const zoom = Math.min(2, Math.max(0.001, view.zoom * factor));
      return {
        zoom,
        x: cx - ((cx - view.x) * zoom) / view.zoom,
        y: cy - ((cy - view.y) * zoom) / view.zoom,
      };
    });
  }
  const selectStep = useCallback(
    (id: string | null) => {
      setSelectedAutomationRuleId(null);
      commitSelection({
        ...EMPTY_EDITOR_SELECTION,
        primaryNodeId: id,
        selectedNodeIds: id ? [id] : [],
      });
    },
    [commitSelection]
  );
  const showDesign = useCallback(
    (id: string, ruleId?: string) => {
      selectStep(id);
      setWorkspace("design");
      setInspectorCollapsed(false);
      setInspectorTab(ruleId ? "automation" : "node");
      if (ruleId) setSelectedAutomationRuleId(ruleId);
      const node = config.nodes.find((n) => n.id === id);
      if (node)
        setViewport({
          zoom: 0.85,
          x: 80 - (node.styleHint?.x ?? 0) * 0.85,
          y: 120 - (node.styleHint?.y ?? 0) * 0.85,
        });
    },
    [config.nodes, selectStep]
  );
  // Camera movement should not rebuild a potentially long outline.
  const outline = useMemo(
    () => (
      <BuildOutline
        graph={config}
        selected={selection.primaryNodeId}
        selectedEdge={selection.selectedEdgeId}
        rounds={installedRounds}
        tiles={[...tilesByKind.values()]}
        arrange={arrange}
        onArrange={setArrange}
        makeNode={(kind, existingNodes, x, y) =>
          createNodeFromTile({
            kind,
            existingNodes,
            x,
            y,
            tileDefinition: tilesByKind.get(kind),
            defaultPerkId: perkOptions[0]?.id,
          })
        }
        commit={(next, id) => {
          updateGraphConfig(() => next);
          selectStep(id);
        }}
        select={selectStep}
        inspect={(id) => showDesign(id)}
        automate={(id, ruleId) => {
          showDesign(id, ruleId);
          if (!ruleId) createAutomationForNode(id);
        }}
        patchNode={patchNode}
        patchEdge={patchEdge}
      />
    ),
    [
      config,
      selection.primaryNodeId,
      selection.selectedEdgeId,
      installedRounds,
      tilesByKind,
      arrange,
      perkOptions,
      updateGraphConfig,
      selectStep,
      showDesign,
      createAutomationForNode,
      patchNode,
      patchEdge,
    ]
  );
  const testStart =
    selectedNode && selectedNode.kind !== "start" && selectedNode.kind !== "end"
      ? selectedNode
      : null;
  const noticeError =
    !!saveNotice && (/^(Cannot|Failed|Error)/i.test(saveNotice) || draftSaveStatus === "error");
  const busy = savePending || testMapPending || importPending;
  const actionClass =
    "rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40";
  const editorGuidance =
    config.nodes.length === 0
      ? {
          tone: "cyan" as const,
          message: t`Add a start node from the left sidebar or use Place mode.`,
          actionLabel: null,
        }
      : tool === "connect" && !connectFromNodeId
        ? {
            tone: "cyan" as const,
            message: t`Select a node to start connecting.`,
            actionLabel: null,
          }
        : tool === "place" && activeTile
          ? {
              tone: "cyan" as const,
              message: t`Click the canvas to place ${activeTile.label}.`,
              actionLabel: null,
            }
          : null;

  /* ──────────────────────── Playlist picker view ──────────── */

  if (!selectedPlaylist) {
    return (
      <>
        <PlaylistPicker
          context="map-editor"
          playlists={playlistList}
          activePlaylistId={activePlaylistId}
          pendingActionPlaylistId={managePlaylistPendingId}
          notice={saveNotice ? { message: saveNotice } : null}
          newPlaylistName={newPlaylistName}
          createPending={createPlaylistPending}
          onNewPlaylistNameChange={setNewPlaylistName}
          onCreatePlaylist={() => {
            void handleCreatePlaylist();
          }}
          onOpenPlaylist={openPlaylistForEditing}
          onDuplicatePlaylist={(playlist) => {
            void handleDuplicatePlaylist(playlist);
          }}
          onDeletePlaylist={requestDeletePlaylist}
          onNavigateBack={navigateBack}
        />
        <ConfirmDialog
          isOpen={playlistDeleteTarget !== null}
          title={t`Delete Playlist?`}
          message={
            playlistDeleteTarget
              ? t`Delete "${playlistDeleteTarget.name}"? This cannot be undone.`
              : ""
          }
          confirmLabel={t`Delete`}
          variant="danger"
          isPending={playlistPendingAction === "delete"}
          onConfirm={() => {
            void confirmDeletePlaylist();
          }}
          onCancel={() => setPlaylistDeleteTarget(null)}
        />
      </>
    );
  }
  /* ──────────────────────── Main editor view ──────────── */

  return (
    <div ref={editorScopeRef} className="relative h-screen overflow-hidden">
      <AnimatedBackground videoUris={[]} />
      <main className="map-studio relative z-10 flex h-full w-full flex-col">
        {/* ── Header bar ─────────────────── */}
        <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-white/6 bg-black/40 px-4 py-2.5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-3">
            <MapIcon size={28} className="shrink-0 text-cyan-300" />
            <div className="flex min-w-0 flex-wrap items-center gap-x-3">
              <h1 className="hidden text-sm font-semibold tracking-tight text-slate-300 xl:block">
                <Trans>Map Editor</Trans>
              </h1>
              <p className="text-xs text-zinc-500">
                <label className="sr-only" htmlFor="map-editor-name">
                  <Trans>Map name</Trans>
                </label>
                <input
                  id="map-editor-name"
                  type="text"
                  value={playlistNameDraft}
                  onChange={(event) => {
                    setPlaylistNameDraft(event.target.value);
                    setSaveNotice(null);
                  }}
                  className="w-[15vw] min-w-36 rounded-md border border-cyan-500/20 bg-cyan-500/8 px-2.5 py-1 text-sm font-semibold text-cyan-200 outline-none transition focus:border-cyan-400/50 focus:bg-cyan-500/12 focus:text-cyan-100"
                  placeholder={t`Map name`}
                  aria-label={t`Map name`}
                />
                <span
                  className="ml-3 inline-flex items-center gap-2 text-xs text-slate-300"
                  role="status"
                >
                  {draftSaveStatus === "error" ? (
                    <button
                      className="!text-rose-200"
                      onClick={() => {
                        setSaveNotice(null);
                        void flushEditorDraft();
                      }}
                    >{t`Save failed — Retry`}</button>
                  ) : draftSaveStatus === "saving" ? (
                    t`Saving…`
                  ) : draftSaveStatus === "dirty" ? (
                    t`Autosave pending…`
                  ) : isEditorDirty ? (
                    t`Draft saved · Save to publish`
                  ) : (
                    t`Saved`
                  )}
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg border border-emerald-500/45 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-100 transition-colors hover:border-emerald-400/60 hover:bg-emerald-500/20 disabled:opacity-40"
              onMouseEnter={playHoverSound}
              onClick={() => {
                void handleExportPlaylist();
              }}
              disabled={importPending || savePending || testMapPending}
              data-controller-focus-id="map-editor-export-fplay"
              data-controller-initial="true"
            >
              {savePending ? t`Working...` : t`Export Fplay`}
            </button>
            <button
              type="button"
              className="rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-3 py-1.5 text-xs font-medium text-cyan-100 transition-colors hover:border-cyan-400/60 hover:bg-cyan-500/20 disabled:opacity-40"
              onMouseEnter={playHoverSound}
              onClick={() => {
                void handleExportPlaylistPackage();
              }}
              disabled={importPending || savePending || testMapPending}
              data-controller-focus-id="map-editor-export-pack"
            >
              {savePending ? t`Working...` : t`Export Pack`}
            </button>
            {selectedResolutionActionLabel && selectedResolutionReview && (
              <button
                type="button"
                className="rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-3 py-1.5 text-xs font-medium text-cyan-100 transition-colors hover:border-cyan-400/60 hover:bg-cyan-500/20"
                onMouseEnter={playHoverSound}
                onClick={() => {
                  setResolutionModalState({
                    context: "playlist",
                    title: t`Resolve ${selectedPlaylist.name}`,
                    analysis: selectedResolutionReview,
                  });
                }}
                data-controller-focus-id="map-editor-resolve"
              >
                {selectedResolutionActionLabel}
              </button>
            )}
            <button
              type="button"
              className="rounded-lg border border-zinc-700/50 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:border-zinc-500/50 hover:text-zinc-200"
              onMouseEnter={playHoverSound}
              onClick={handleOpenPlaylistPicker}
              data-controller-focus-id="map-editor-switch"
            >
              {t`Switch`}
            </button>
            <button
              type="button"
              className="rounded-lg border border-zinc-700/50 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:border-zinc-500/50 hover:text-zinc-200"
              onMouseEnter={playHoverSound}
              onClick={navigateBack}
              data-controller-focus-id="map-editor-exit"
              data-controller-back="true"
            >
              {t`Exit`}
            </button>
          </div>
        </header>

        {/* ── Save notice ─────────────────── */}
        {saveNotice && (
          <div
            className={`flex-shrink-0 border-b px-4 py-1.5 text-xs ${
              noticeError
                ? "border-rose-500/30 bg-rose-950/30 text-rose-200"
                : "border-slate-500/30 bg-slate-900 text-slate-200"
            }`}
            role={noticeError ? "alert" : "status"}
            aria-live={noticeError ? "assertive" : "polite"}
          >
            {saveNotice}
          </div>
        )}
        {selectedResolutionActionLabel && selectedResolutionReview && (
          <div className="flex-shrink-0 border-b border-cyan-500/20 bg-cyan-950/20 px-4 py-1.5 text-xs text-cyan-200">
            {selectedResolutionReview.counts.missing > 0
              ? t`Missing rounds: ${selectedResolutionReview.counts.missing}. Choose Resolve Missing to match them.`
              : t`Suggested matches: ${selectedResolutionReview.counts.suggested}. Review them before saving.`}
          </div>
        )}

        <nav className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-zinc-950/80 px-4 py-2">
          {(
            [
              ["build", t`Build`],
              ["design", t`Design`],
              ["test", t`Test`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={workspace === id}
              className={
                workspace === id
                  ? "rounded-md bg-cyan-300 px-4 py-1.5 text-xs font-semibold text-zinc-950"
                  : actionClass
              }
              onClick={() => {
                if (id === "design" && !design && selection.primaryNodeId)
                  showDesign(selection.primaryNodeId);
                else setWorkspace(id);
                setTool("select");
                setConnectFromNodeId(null);
                setNodeContextMenu(null);
                setHelpOpen(false);
              }}
            >
              {id === "build" ? (
                <ListTree size={16} />
              ) : id === "design" ? (
                <Palette size={16} />
              ) : (
                <Play size={15} />
              )}{" "}
              {label}
              {id === "test" && validation.errors.length > 0 && (
                <span aria-hidden> · {validation.errors.length}</span>
              )}
            </button>
          ))}
          <span className="flex-1" />

          <button className={actionClass} disabled={!historyState.canUndo} onClick={handleUndo}>
            <Undo2 size={16} />
            {t`Undo`}
          </button>
          <button className={actionClass} disabled={!historyState.canRedo} onClick={handleRedo}>
            <Redo2 size={16} />
            {t`Redo`}
          </button>
          <button
            data-controller-focus-id="map-editor-toolbar-save"
            className="publish-map"
            disabled={busy}
            onClick={() => void handleSavePlaylist()}
          >
            <Save size={16} />
            {t`Save`}
          </button>
        </nav>
        {design && (
          <div className="relative z-30 flex-shrink-0 overflow-visible border-b border-white/6 px-2 py-1.5">
            <EditorToolbar
              tool={tool}
              alignmentStrategy={alignmentStrategy}
              canRealign={config.nodes.length >= 2}
              showGrid={showGrid}
              snapToGrid={snapToGrid}
              savePending={savePending || importPending}
              testMapPending={testMapPending}
              canBulkEditRounds={canBulkEditRounds}
              selectionCount={
                selection.selectedNodeIds.length +
                (selection.selectedEdgeId ? 1 : 0) +
                (selection.selectedTextAnnotationId ? 1 : 0)
              }
              helpOpen={helpOpen}
              onSetTool={setTool}
              onAlignmentStrategyChange={setAlignmentStrategy}
              onRealignGraph={handleRealignGraph}
              onRequestRoundBulkAction={requestRoundBulkAction}
              onToggleGrid={handleToggleGrid}
              onToggleSnapToGrid={handleToggleSnapToGrid}
              onResetView={resetView}
              onDelete={deleteSelection}
              onResetGraph={resetGraph}
              onConvertToLinear={() => setLinearConversionDialogOpen(true)}

              onHelpOpenChange={setHelpOpen}
            />
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {workspace === "build" && outline}
          {workspace === "test" && (
            <aside className="test-map w-80 overflow-auto border-r border-white/10 bg-zinc-950/80">
              <div className="space-y-3 p-4 text-xs text-zinc-300">
                <h2 className="text-base font-semibold text-white">{t`Test this draft`}</h2>
                <p>{t`Try the current route without publishing changes.`}</p>
                <label className="block border-t border-white/10 pt-4">
                  {t`Starting step`}
                  <select
                    value={testStart?.id ?? ""}
                    onChange={(event) => selectStep(event.target.value || null)}
                    className="mt-2 block w-full rounded-md border border-white/20 bg-slate-950 p-2 text-sm text-white"
                  >
                    <option value="">{t`Start`}</option>
                    {config.nodes
                      .filter((n) => n.kind !== "start" && n.kind !== "end")
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {displayNames.get(n.id)}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  className={actionClass + " w-full"}
                  disabled={busy}
                  onClick={() => void handleTestMap(testStart?.id)}
                >
                  <Play size={16} />
                  <span className="truncate">
                    {testStart ? t`Test from ${displayNames.get(testStart.id)}` : t`Test Map`}
                  </span>
                </button>
                <p>{t`Select a step on the map to start there.`}</p>
                {(validation.errors.length > 0 || validation.warnings.length > 0) && (
                  <p>{t`Select an issue to edit it in Design.`}</p>
                )}
              </div>
              <ValidationPanel
                validation={validation}
                onSelectIssue={(issue) => {
                  setWorkspace("design");
                  setSelectedAutomationRuleId(null);
                  setInspectorCollapsed(false);
                  handleSelectValidationIssue(issue);
                  if (issue.nodeId) showDesign(issue.nodeId);
                }}
              />
            </aside>
          )}
          {design && (
            <div
              className={
                inspectorTab === "automation" && !inspectorCollapsed
                  ? "hidden 2xl:block"
                  : "h-full min-h-0 flex-shrink-0"
              }
              data-controller-skip="true"
            >
              <TileSidebar
                activeTab={sidebarTab}
                categoryTabs={categoryTabs}
                activeCategory={activeCategory}
                tileSearch={tileSearch}
                roundSearch={roundSearch}
                roundTypeFilter={roundTypeFilter}
                roundSort={roundSort}
                heroSearch={heroSearch}
                heroSort={heroSort}
                filteredTiles={filteredTiles}
                activePlacementKind={activePlacementKind}
                heroGroups={heroGroups}
                armedHeroId={heroPlacementData?.heroId ?? null}
                isHeroPlacementActive={heroPlacementData !== null}
                rounds={paletteRounds}
                armedRoundId={roundPlacementData?.roundId ?? null}
                isRoundPlacementActive={roundPlacementData !== null}
                onTabChange={setSidebarTab}
                onCategoryChange={setActiveCategory}
                onTileSearchChange={setTileSearch}
                onRoundSearchChange={setRoundSearch}
                onRoundTypeFilterChange={setRoundTypeFilter}
                onRoundSortChange={setRoundSort}
                onHeroSearchChange={setHeroSearch}
                onHeroSortChange={setHeroSort}
                onArmTile={armTile}
                onArmHero={armHero}
                onArmRound={armRound}
              />
            </div>
          )}

          {/* ── Center: Toolbar + Canvas + Status bar ─────────────────── */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              ref={canvasHost}
              className="relative min-h-0 flex-1 bg-black/20"
              data-controller-skip="true"
            >
              {!design && (
                <div className="map-camera">
                  <button aria-label={t`Zoom out`} onClick={() => zoomPreview(0.8)}>
                    <Minus size={16} />
                  </button>
                  <button title={t`Reset zoom`} onClick={() => zoomPreview(1 / previewView.zoom)}>
                    {Math.round(previewView.zoom * 1000) / 10}%
                  </button>
                  <button aria-label={t`Zoom in`} onClick={() => zoomPreview(1.25)}>
                    <Plus size={16} />
                  </button>
                  <button onClick={() => fitPreview(true)}>
                    <Maximize size={15} />
                    {t`Fit map`}
                  </button>
                </div>
              )}
              {design && editorGuidance && (
                <div
                  className="pointer-events-auto absolute left-3 top-3 z-20 max-w-sm rounded-xl border border-cyan-300/35 bg-zinc-950/85 px-4 py-3 text-xs text-cyan-100 shadow-2xl backdrop-blur-xl"
                  role="status"
                  aria-live="polite"
                >
                  <p>{editorGuidance.message}</p>
                  {editorGuidance.actionLabel && (
                    <button
                      type="button"
                      className="mt-2 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 font-semibold text-white transition hover:border-white/40 hover:bg-white/15"
                      onClick={() => {
                        setInspectorCollapsed(false);
                        setInspectorTab("validation");
                      }}
                    >
                      {editorGuidance.actionLabel}
                    </button>
                  )}
                </div>
              )}
              <EditorCanvas
                key={workspace}
                preview={!design}
                enableMinimap={design || (config.nodes.length > 12 && previewView.zoom >= 0.35)}
                config={config}
                selection={selection}
                connectFromNodeId={connectFromNodeId}
                tool={design ? tool : "select"}
                activePlacementKind={activePlacementKind}
                viewport={design ? viewport : previewView}
                showGrid={showGrid}
                snapToGrid={snapToGrid}
                spacePanActive={spacePanActive}
                recentlyPlacedNodeIds={recentlyPlacedNodeIds}
                recentlyTouchedEdgeIds={recentlyTouchedEdgeIds}
                quickAddTileOptions={quickAddTileOptions}
                onViewportChange={design ? setViewport : setPreviewView}
                onSelectionChange={(next) => {
                  setSelectedAutomationRuleId(null);
                  commitSelection(next);
                }}
                onSetConnectFrom={setConnectFromNodeId}
                onMoveNodes={moveNodes}
                onMoveTextAnnotation={moveTextAnnotation}
                onCreateEdge={createEdge}
                onDeleteEdgeBetween={deleteEdgeBetween}
                onDeleteSelection={deleteSelection}
                onPlaceNodeAtWorld={placeNodeAtWorld}
                onPlaceHeroChainAtWorld={placeHeroChainAtWorld}
                onDropHeroAtWorld={dropHeroAtWorld}
                isHeroPlacementActive={heroPlacementData !== null}
                onPlaceRoundAtWorld={placeRoundAtWorld}
                onDropRoundAtWorld={dropRoundAtWorld}
                isRoundPlacementActive={roundPlacementData !== null}
                onPlaceTextAtWorld={placeTextAtWorld}
                onQuickAddConnectedNode={design ? quickAddConnectedNode : undefined}
                onDuplicateNode={duplicateNode}
                onNudgeSelection={nudgeSelection}
                onBeginNodeDrag={() => {
                  dragSessionRef.current.active = true;
                  dragSessionRef.current.moved = false;
                }}
                onEndNodeDrag={() => {
                  if (dragSessionRef.current.active && dragSessionRef.current.moved) {
                    setArrange(false);
                    undoManager.push(configRef.current);
                    syncHistoryState();
                    setAutosaveRevision((revision) => revision + 1);
                  }
                  dragSessionRef.current.active = false;
                  dragSessionRef.current.moved = false;
                }}
                onContextMenu={design ? handleEditorContextMenu : undefined}
              />
              {design && nodeContextMenu && (
                <div
                  role="menu"
                  tabIndex={-1}
                  aria-label={t`Node actions`}
                  className="absolute z-40 min-w-52 rounded-xl border border-cyan-300/30 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-xl"
                  style={{
                    left: Math.max(8, nodeContextMenu.screenX),
                    top: Math.max(8, nodeContextMenu.screenY),
                  }}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={testMapPending || importPending || savePending}
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-semibold text-cyan-100 transition hover:bg-cyan-400/15 focus:bg-cyan-400/15 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => {
                      const nodeId = nodeContextMenu.nodeId;
                      setNodeContextMenu(null);
                      void handleTestMap(nodeId);
                    }}
                  >
                    <Trans>Test map from here</Trans>
                  </button>
                </div>
              )}
            </div>

            {design && (
              <div className="flex-shrink-0 border-t border-white/6">
                <EditorStatusBar
                  tool={tool}
                  nodeCount={config.nodes.length}
                  selectedCount={
                    selection.selectedNodeIds.length + (selection.selectedTextAnnotationId ? 1 : 0)
                  }
                  activeTileLabel={
                    heroPlacementData
                      ? `${heroPlacementData.heroName} (hero chain)`
                      : (roundPlacementData?.displayName ?? activeTile?.label ?? null)
                  }
                  selectedEdgeLabel={selectedEdgeLabel}
                />
              </div>
            )}
          </div>

          {/* ── Right: Collapsible inspector ─────────────────── */}
          {design && (
            <div
              data-controller-skip="true"
              className={`editor-inspector flex flex-shrink-0 flex-col border-l border-white/6 bg-black/30 transition-all duration-200 ${inspectorCollapsed ? "w-10" : inspectorTab === "automation" ? "w-[680px]" : "w-80"}`}
            >
              {/* ── Collapse toggle ─────────────────── */}
              <button
                type="button"
                className="flex flex-shrink-0 items-center justify-center border-b border-white/6 py-2 text-zinc-600 transition-colors hover:text-zinc-300"
                onClick={() => setInspectorCollapsed((previous) => !previous)}
                title={inspectorCollapsed ? "Expand inspector" : "Collapse inspector"}
              >
                <span className="text-xs">{inspectorCollapsed ? "◀" : "▶"}</span>
              </button>

              {!inspectorCollapsed && (
                <>
                  {/* ── Tab bar ─────────────────── */}
                  <div className="grid grid-cols-3 flex-shrink-0 border-b border-white/6">
                    {inspectorTabs.map((tab) => {
                      const isActive = inspectorTab === tab.id;
                      const hasIssue =
                        tab.id === "validation" &&
                        (validation.errors.length > 0 || validation.warnings.length > 0);
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          className={`editor-tab relative flex-1 px-2 py-2 text-[11px] font-medium transition-colors ${
                            isActive ? "text-cyan-300" : "text-zinc-600 hover:text-zinc-400"
                          }`}
                          onClick={() => setInspectorTab(tab.id)}
                        >
                          {tab.label}
                          {hasIssue && (
                            <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-rose-500" />
                          )}
                          {isActive && (
                            <span className="absolute bottom-0 inset-x-1 h-px bg-cyan-400/60" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* ── Tab content ─────────────────── */}
                  <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                    {inspectorTab === "node" && (
                      <NodeInspectorPanel
                        displayNames={displayNames}
                        selectedNode={selectedNode}
                        outgoingEdges={outgoingEdgesForSelectedNode}
                        installedRounds={installedRounds}
                        randomPoolIds={config.randomRoundPools.map((pool) => pool.id)}
                        perkOptions={perkOptions}
                        antiPerkOptions={antiPerkOptions}
                        customPalettes={customPalettes}
                        saveMode={config.saveMode}
                        onPatchNode={patchNode}
                        onCommitSelection={commitSelection}
                        onSetTool={handleSetConnectTool}
                        onSetConnectFrom={handleSetConnectFromNode}
                        onCreateAutomationForNode={createAutomationForNode}
                      />
                    )}
                    {inspectorTab === "edge" && (
                      <EdgeInspectorPanel
                        displayNames={displayNames}
                        selectedEdge={selectedEdge}
                        allEdges={config.edges}
                        onPatchEdge={patchEdge}
                        onDeleteEdge={deleteEdgeById}
                      />
                    )}
                    {inspectorTab === "text" && (
                      <TextInspectorPanel
                        selectedTextAnnotation={selectedTextAnnotation}
                        onPatchTextAnnotation={patchTextAnnotation}
                      />
                    )}
                    {inspectorTab === "settings" && (
                      <>
                        <label
                          htmlFor="map-editor-description"
                          className="mb-4 block text-xs text-zinc-300"
                        >
                          <span className="mb-2 block">{t`Description`}</span>
                          <textarea
                            id="map-editor-description"
                            value={playlistDescriptionDraft}
                            onChange={(event) => {
                              setPlaylistDescriptionDraft(event.target.value);
                              setSaveNotice(null);
                            }}
                            rows={3}
                            className="w-full resize-y rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-cyan-400/50"
                          />
                        </label>
                        <GraphSettingsPanel
                          perkSelection={config.perkSelection}
                          perkPool={config.perkPool}
                          probabilityScaling={config.probabilityScaling}
                          intermediarySelection={config.intermediarySelection}
                          disableInterjectionsDuringCumRounds={
                            config.disableInterjectionsDuringCumRounds ?? true
                          }
                          allowPausingDuringFinalCumRound={config.allowPausingDuringFinalCumRound}
                          resetIntermediaryProbabilityAfterTrigger={
                            config.resetIntermediaryProbabilityAfterTrigger
                          }
                          resetAntiPerkProbabilityAfterTrigger={
                            config.resetAntiPerkProbabilityAfterTrigger
                          }
                          economy={config.economy}
                          dice={config.dice}
                          disableDiceAnimation={config.disableDiceAnimation}
                          saveMode={config.saveMode}
                          requiredLevel={config.requiredLevel ?? 1}
                          style={config.style}
                          perkOptions={perkOptions}
                          antiPerkOptions={antiPerkOptions}
                          pauseOverflow={config.pauseOverflow}
                          excludeCumRounds={config.excludeCumRounds}
                          onChangeRules={(patch) =>
                            updateGraphConfig((prev) => ({ ...prev, ...patch }))
                          }
                          cumRoundRefs={config.cumRoundRefs}
                          cumRounds={cumRounds}
                          installedRounds={installedRounds}
                          selectedCumRoundIdSet={selectedCumRoundIdSet}
                          onSetPerkTriggerChance={setPerkTriggerChance}
                          onSetProbabilityScaling={setProbabilityScaling}
                          onSetIntermediaryCount={setIntermediaryCount}
                          onSetDisableInterjectionsDuringCumRounds={
                            setDisableInterjectionsDuringCumRounds
                          }
                          onSetAllowPausingDuringFinalCumRound={setAllowPausingDuringFinalCumRound}
                          onSetResetIntermediaryProbabilityAfterTrigger={
                            setResetIntermediaryProbabilityAfterTrigger
                          }
                          onSetResetAntiPerkProbabilityAfterTrigger={
                            setResetAntiPerkProbabilityAfterTrigger
                          }
                          onSetDiceLimit={setDiceLimit}
                          onSetDisableDiceAnimation={setDisableDiceAnimation}
                          onSetSaveMode={setSaveMode}
                          onSetRequiredLevel={setRequiredLevel}
                          onSetStartingMoney={setStartingMoney}
                          onSetCumRoundBonusScore={setCumRoundBonusScore}
                          onChooseMapBackground={chooseMapBackground}
                          onSetMapBackground={setMapBackground}
                          onPatchMapBackground={patchMapBackground}
                          onSetRoadPalette={setRoadPalette}
                          onPatchRoadPalette={patchRoadPalette}
                          onResetRoadPalette={resetRoadPalette}
                          customPalettes={customPalettes}
                          isLoadingCustomPalettes={isLoadingCustomPalettes}
                          onSaveCustomPalette={saveCustomPalette}
                          onUpdateCustomPalette={updateCustomPalette}
                          onDeleteCustomPalette={deleteCustomPalette}
                          onTogglePerk={togglePerkEnabled}
                          onToggleAntiPerk={toggleAntiPerkEnabled}
                          onSetAllPerksEnabled={setAllPerksEnabled}
                          onSetAllAntiPerksEnabled={setAllAntiPerksEnabled}
                          onToggleCumRound={toggleCumRound}
                          onMoveCumRound={moveCumRound}
                          onRemoveCumRoundByIndex={removeCumRoundByIndex}
                          music={config.music}
                          onChoosePlaylistMusicFiles={choosePlaylistMusicFiles}
                          onAddPlaylistMusicFromUrl={addPlaylistMusicFromUrl}
                          onRemovePlaylistMusicTrack={removePlaylistMusicTrack}
                          onMovePlaylistMusicTrack={movePlaylistMusicTrack}
                          onClearPlaylistMusicTracks={clearPlaylistMusicTracks}
                          onSetPlaylistMusicLoop={setPlaylistMusicLoop}
                        />
                      </>
                    )}
                    {inspectorTab === "automation" && (
                      <AutomationPanel
                        config={config}
                        selectedRuleId={selectedAutomationRuleId}
                        validationMessages={[...validation.errors, ...validation.warnings]}
                        onSelectRule={setSelectedAutomationRuleId}
                        onCreateRule={() => addAutomationRule(createAutomationRule())}
                        onCreateRuleFromTemplate={(templateId) =>
                          addAutomationRule(
                            createAutomationTemplate(templateId, configRef.current, perkOptions)
                          )
                        }
                        onDuplicateRule={duplicateAutomationRule}
                        onDisableAllRules={disableAllAutomationRules}
                        onDeleteRule={deleteAutomationRule}
                        onPatchRule={patchAutomationRule}
                        onPatchRuleTrigger={patchAutomationTrigger}
                        onPatchRuleConditionsOperator={patchAutomationConditionsOperator}
                        onAddCondition={addAutomationCondition}
                        onPatchCondition={patchAutomationCondition}
                        onReplaceCondition={replaceAutomationConditionKind}
                        onRemoveCondition={removeAutomationCondition}
                        onAddConditionGroup={addAutomationConditionGroup}
                        onPatchConditionGroupOperator={patchAutomationConditionsOperator}
                        onAddAction={addAutomationAction}
                        onPatchAction={patchAutomationAction}
                        onPatchActionKind={patchAutomationActionKind}
                        onRemoveAction={removeAutomationAction}
                      />
                    )}
                    {inspectorTab === "validation" && (
                      <ValidationPanel
                        validation={validation}
                        onSelectIssue={handleSelectValidationIssue}
                      />
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {resolutionModalState && (
        <PlaylistResolutionModal
          open
          title={resolutionModalState.title}
          installedRounds={installedRounds}
          analysis={resolutionModalState.analysis}
          primaryActionLabel={
            resolutionModalState.context === "import"
              ? t`Import with Selected Resolutions`
              : t`Apply Resolutions`
          }
          secondaryActionLabel={
            resolutionModalState.context === "import" ? t`Continue Unresolved` : undefined
          }
          onClose={() => setResolutionModalState(null)}
          onPrimaryAction={(overrides) => {
            void (async () => {
              if (resolutionModalState.context === "import") {
                const imported = await playlists.importFromFile({
                  filePath: resolutionModalState.filePath,
                  manualMappingByRefKey: toManualMappingRecord(overrides),
                });
                updatePlaylistListEntry(imported.playlist);
                setActivePlaylistId(imported.playlist.id);
                openPlaylistForEditing(imported.playlist);
                setImportedPlaylistReview(
                  resolutionModalState.analysis.issues.length > 0
                    ? {
                        playlistId: imported.playlist.id,
                        analysis: resolutionModalState.analysis,
                      }
                    : null
                );
                setSaveNotice(t`Imported "${imported.playlist.name}".`);
                setResolutionModalState(null);
                return;
              }

              if (!selectedPlaylist) return;
              const combinedMapping = {
                ...resolutionModalState.analysis.suggestedMapping,
                ...overrides,
              };
              const nextConfig = applyPlaylistResolutionMapping(
                {
                  ...selectedPlaylist.config,
                  boardConfig: toGraphBoardConfig(config),
                },
                combinedMapping,
                installedRounds
              );
              const updated = await playlists.update({
                playlistId: selectedPlaylist.id,
                config: nextConfig,
              });
              updatePlaylistListEntry(updated);
              openPlaylistForEditing(updated);
              if (importedPlaylistReview?.playlistId === selectedPlaylist.id) {
                setImportedPlaylistReview(null);
              }
              setSaveNotice(t`Applied playlist resolutions to "${updated.name}".`);
              setResolutionModalState(null);
            })();
          }}
          onSecondaryAction={(overrides) => {
            void (async () => {
              if (resolutionModalState.context !== "import") return;
              const imported = await playlists.importFromFile({
                filePath: resolutionModalState.filePath,
                manualMappingByRefKey: toManualMappingRecord(overrides),
              });
              updatePlaylistListEntry(imported.playlist);
              setActivePlaylistId(imported.playlist.id);
              openPlaylistForEditing(imported.playlist);
              setImportedPlaylistReview({
                playlistId: imported.playlist.id,
                analysis: resolutionModalState.analysis,
              });
              setSaveNotice(
                t`Imported "${imported.playlist.name}" with unresolved refs preserved.`
              );
              setResolutionModalState(null);
            })();
          }}
        />
      )}
      {showExportOverlay && (
        <PlaylistExportOverlay
          status={exportStatus}
          aborting={isAbortingExport}
          onAbort={() => {
            void handleAbortPlaylistExport();
          }}
        />
      )}
      {showPackExportDialog && selectedPlaylist && (
        <PlaylistPackExportDialog
          playlistId={selectedPlaylist.id}
          playlistName={selectedPlaylist.name}
          onClose={() => {
            setShowPackExportDialog(false);
          }}
          onSubmit={handleStartPlaylistPackageExport}
        />
      )}
      <ConfirmDialog
        isOpen={resetDialogOpen}
        title={t`Reset Graph?`}
        message={t`Are you sure you want to reset the graph? This will delete all progress made.`}
        confirmLabel={t`Reset Graph`}
        variant="danger"
        onConfirm={confirmResetGraph}
        onCancel={() => setResetDialogOpen(false)}
      />
      <ConfirmDialog
        isOpen={roundBulkConfirmAction !== null}
        title={roundBulkConfirmTitle}
        message={t`This changes every fixed round node in the current map. Continue?`}
        confirmLabel={roundBulkConfirmLabel}
        variant="warning"
        onConfirm={confirmRoundBulkAction}
        onCancel={() => setRoundBulkConfirmAction(null)}
      />
      <ConfirmDialog
        isOpen={linearConversionDialogOpen}
        title={t`Convert to Linear Playlist?`}
        message={linearConversionDialogMessage}
        confirmLabel={t`Convert to Linear`}
        variant="warning"
        isPending={savePending}
        onConfirm={() => {
          void handleConfirmLinearConversion();
        }}
        onCancel={() => setLinearConversionDialogOpen(false)}
      />
      <ConfirmDialog
        isOpen={discardPlaylistDialogOpen}
        title={t`Discard Changes?`}
        message={t`Discard unsaved map changes and choose another playlist?`}
        confirmLabel={t`Discard Changes`}
        variant="warning"
        onConfirm={confirmDiscardAndOpenPicker}
        onCancel={() => setDiscardPlaylistDialogOpen(false)}
      />
      <ConfirmDialog
        isOpen={discardImportDialogOpen}
        title={t`Discard Changes?`}
        message={t`Discard unsaved map changes and import another playlist?`}
        confirmLabel={t`Discard Changes`}
        variant="warning"
        onConfirm={doImportPlaylist}
        onCancel={() => setDiscardImportDialogOpen(false)}
      />
      <ConfirmDialog
        isOpen={failedSaveExitTarget !== null}
        title={t`Draft Save Failed`}
        message={t`The latest editor changes could not be saved. Stay and retry, or exit without saving those changes.`}
        confirmLabel={t`Exit Without Saving`}
        cancelLabel={t`Stay and Retry`}
        variant="danger"
        onConfirm={() => {
          const target = failedSaveExitTarget;
          setFailedSaveExitTarget(null);
          if (target === "home") {
            void navigate({ to: "/" });
            return;
          }
          setSelectedPlaylistId(null);
          selectedPlaylistIdRef.current = null;
          setPlaylistNameDraft("");
          setPlaylistDescriptionDraft("");
          setSaveNotice(null);
          void refreshPlaylistPickerData();
        }}
        onCancel={() => setFailedSaveExitTarget(null)}
      />
    </div>
  );
}
