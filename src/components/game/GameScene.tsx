import type { RoundRecovery } from "../../game/crashRecovery";
import { buildBoardRenderProjection, visibleBoardProgress } from "./boardProjection";
/** The Pixi stage owns input, tokens and HUD. Its optional 3D underlay uses the same board transform. */
import { useBoardAppearance } from "./useBoardAppearance";
import { AntiPerkAlert, AntiPerkHistory } from "./AntiPerkAlert";
import { BoardAppearance } from "./BoardAppearance";
import {
  fitBoard,
  gateOpening,
  moveRemote,
  remotePosition,
  type BoardSurface,
  type BoardSkin,
  type RemoteMotion,
} from "./boardPresentation";
import "pixi.js/browser";
import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Rectangle, Text, TextStyle } from "pixi.js";
import "pixi.js/events";
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useControllerSurface } from "../../controller";
import {
  CONTROLLER_SUPPORT_ENABLED_EVENT,
  CONTROLLER_SUPPORT_ENABLED_KEY,
  normalizeControllerSupportEnabled,
} from "../../constants/experimentalFeatures";
import { useHandy } from "../../contexts/HandyContext";
import {
  getPerkById,
  getPerkDisplayName,
  getPerkDescription,
  getSinglePlayerAntiPerkPool,
  getSinglePlayerPerkPool,
} from "../../game/data/perks";
import {
  DICE_RESULT_REVEAL_DURATION,
  DICE_ROLL_DURATION,
  LANDING_DURATION,
  PERK_REVEAL_DURATION,
  STEP_DURATION,
  type AnimPhase,
  useGameAnimation,
} from "../../game/useGameAnimation";
import type {
  BoardField,
  GameState,
  MapTextAnnotation,
  PlayerState,
  RoadPalette,
} from "../../game/types";
import { PERK_RARITY_META, resolvePerkRarity, getRarityLabel } from "../../game/data/perkRarity";
import type { InstalledRound } from "../../services/db";
import type { RoundPlaybackTelemetryEvent } from "../../game/gameplayTelemetry";
import { trpc } from "../../services/trpc";
import { getInstalledRoundPlaybackEntriesCached } from "../../services/installedRoundsCache";
import { grantsSkip } from "../../game/roundControls";
import { eligibleCumRounds, describePerkEffects, endEndlessRun } from "../../game/engine";
import { useSfwMode } from "../../hooks/useSfwMode";
import { i18n } from "../../i18n";
import { THEHANDY_OFFSET_FINE_STEP_MS, THEHANDY_OFFSET_STEP_MS } from "../../constants/theHandy";
import { playRoundRewardSound, playRoundRewardTickSound } from "../../utils/audio";

import { formatDurationLabel } from "../../utils/duration";
import {
  RoundVideoOverlay,
  type RoundOverlayDifficultyControl,
  type RoundOverlayOptionsAction,
} from "./RoundVideoOverlay";
import { buildGameplayRoundVideoOverlayProps } from "./buildRoundVideoOverlayProps";
import { FinalRoundChoice } from "./FinalRoundChoice";
import { LiveRoundStartTransition } from "./LiveRoundStartTransition";
import { getPerkIconGlyph } from "./PerkIcon";
import { InventoryDockButton } from "./InventoryDockButton";
import { PerkInventoryPanel } from "./PerkInventoryPanel";
import { buildTileDurationLabelByFieldId } from "./tileDurationLabels";
import { buildPixiLayoutKey } from "./gameSceneLayoutKey";
import { useModalFocusScope } from "./useModalFocusScope";
import { computeBottomDockLayout } from "./bottomDockLayout";
import {
  ClearableGraphics,
  RedrawGate,
  createAvatarToken,
  createBoardSweep,
  createConnectorFlow,
  createConstellationBackground,
  createTwinklingStars,
  createIsolatedLayer,
  type AvatarToken,
} from "./boardPixiLayers";
import { readableButtonColors } from "./buttonContrast";
import { getInputModality } from "./inputModality";
import { getNodeScale, parseHexColorToNumber } from "../../features/map-editor/nodeVisuals";
import { normalizeRoadPalette } from "../../features/map-editor/EditorState";
import { resolveEffectiveRestPauseMs } from "../../game/restPause";
import { MapBackgroundMedia } from "../MapBackgroundMedia";
import ControllerHints from "./ControllerHints";

// ─── Map zoom ─────────────────────────────────────────────────────────────────
const MAP_ZOOM_STORE_KEY = "game.board.mapZoom";
const MAP_ZOOM_MIN = 0.5;
const MAP_ZOOM_MAX = 2.0;
const MAP_ZOOM_STEP = 0.1;
const MAP_ZOOM_DEFAULT = 1.0;

// ─── Board layout strategy ────────────────────────────────────────────────────
// Switch ACTIVE_LAYOUT to change how the board positions tiles.
// "vertical" = single column, tile 0 at bottom, ascending upward.
// "snake"    = multi-column snaking grid (classic board game).
type BoardLayout = "vertical" | "snake";
const ACTIVE_LAYOUT: BoardLayout = "snake";

// ─── Tile geometry ────────────────────────────────────────────────────────────
const TILE_W = 108;
const TILE_H = 108;
// Tile titles are counter-scaled against the board zoom so they stay readable on screen.
const TILE_TITLE_FONT_PX = 15;
const TILE_TITLE_MIN_SCREEN_PX = 15;
const TILE_TITLE_MAX_SCALE = 2.4;
// Below this scale a long title switches to a compact form / ellipsis instead of shrinking.
const TILE_TITLE_MIN_SCALE = 0.8;
// One-line title band inside the visible tile face (drawTile insets the face by 8/10px
// and its inner panel by a further 4px), above the centre icon.
const TILE_TITLE_TOP = 17;
const TILE_TITLE_MAX_H = 24;
const TILE_TITLE_SIDE_INSET = 15;
// The token sits in the lower part of the tile; titles render above it regardless.
const TOKEN_TILE_OFFSET_Y = 14;
/** Short tile title for generated tiles, so the number survives on narrow tiles. */
function buildCompactTileTitle(field: BoardField): string | null {
  const numbered = /(\d+)\s*$/.exec(field.name);
  if (field.kind === "safePoint" && numbered) {
    return i18n._({
      id: "gameboard.tile.safePointCompact",
      message: "Safe {number}",
      values: { number: numbered[1] },
    });
  }
  return null;
}

/**
 * Longest "prefix… 25" form of `title` that fits `maxWidth`, keeping any trailing number.
 * Uses a binary search over the prefix length (one measurement per step).
 */
function fitTileTitleWithEllipsis(
  title: string,
  maxWidth: number,
  widthOf: (text: string) => number
): string {
  if (widthOf(title) <= maxWidth) return title;
  const match = /^(.*?)(\s*\d+)$/.exec(title);
  const prefix = match ? match[1]! : title;
  const suffix = match ? match[2]!.trim() : "";
  const build = (length: number) =>
    `${prefix.slice(0, length).trimEnd()}…${suffix ? ` ${suffix}` : ""}`;
  let low = 0;
  let high = prefix.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (widthOf(build(mid)) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  const result = low === 0 && suffix ? suffix : build(low);
  widthOf(result);
  return result;
}

// Kind / duration labels hide once they would render smaller than this on screen.
const TILE_SECONDARY_MIN_SCREEN_PX = 5.5;
const PERK_CARD_W = 240;
const PERK_CARD_H = 164;
const PERK_CARD_GAP = 24;
const PERK_CARD_PADDING_X = 18;
const PERK_NAME_FONT_SIZE = 17;
const PERK_DESC_FONT_SIZE = 13;
const PERK_EFFECT_FONT_SIZE = 12;
const PERK_BADGE_FONT_SIZE = 10;
const PERK_HEADER_FONT_SIZE = 23;
const PERK_SKIP_FONT_SIZE = 14;
const PERK_SKIP_BTN_W = 340;
const PERK_SKIP_BTN_H = 50;
const PERK_MIN_CARD_SCALE = 0.86;
const PERK_VIEWPORT_SIDE_PAD = 64;

// Vertical layout spacing
const TILE_STEP_V = 122;
const BOARD_PAD_H = 48;
const BOARD_PAD_VX = 44;

// Snake layout spacing
const COL_COUNT = 4;
const GAP_X_SN = 168;
const GAP_Y_SN = 146;
const PAD_X_SN = 74;
const PAD_Y_SN = 78;
const GRAPH_PAD_X = 90;
const GRAPH_PAD_Y = 90;

// ─── Colour palette ───────────────────────────────────────────────────────────

type TileC = {
  /** Main bright accent colour used for text, highlights */
  accent: number;
  /** Darker variant for fills */
  dark: number;
  /** Outer glow / border ring colour */
  glow: number;
  /** Very dark base (tile body background) */
  base: number;
};

const TILE_COLOURS: Record<string, TileC> = {
  start: { accent: 0x6ef4ff, dark: 0x1f7b98, glow: 0x8de6ff, base: 0x071523 },
  path: { accent: 0x4c87ff, dark: 0x2c4aa5, glow: 0x7a9dff, base: 0x090f21 },
  safePoint: { accent: 0x67f08c, dark: 0x1d7f40, glow: 0x98f6b1, base: 0x081a0d },
  campfire: { accent: 0xffb15c, dark: 0xa5481f, glow: 0xffc078, base: 0x241007 },
  round: { accent: 0x8cf4ff, dark: 0x1d8e9d, glow: 0x9ff8ff, base: 0x082028 },
  randomRound: { accent: 0xffd05a, dark: 0xa06d13, glow: 0xffe38f, base: 0x221804 },
  event: { accent: 0xff5d8d, dark: 0xaa2859, glow: 0xff78a5, base: 0x220913 },
  perk: { accent: 0xf266ff, dark: 0x8c2cb8, glow: 0xf7a3ff, base: 0x1d0a2a },
  end: { accent: 0xff8d5d, dark: 0x9b3e21, glow: 0xffb48f, base: 0x231108 },
  catapult: { accent: 0x71efff, dark: 0x137b8c, glow: 0x9cf4ff, base: 0x07191d },
};

const PLAYER_COLOURS = [0x6ef4ff, 0xffcf61, 0xaf99ff, 0x6ff2bf, 0xff9763, 0xf390f7] as const;

type RuntimeRoadPalette = {
  body: number;
  railA: number;
  railB: number;
  glow: number;
  center: number;
  gate: number;
  marker: number;
};

type RuntimeUiPalette = {
  panelBg: number;
  panelBorder: number;
  panelRim: number;
  primary: number;
  secondary: number;
  glow: number;
  text: number;
  mutedText: number;
  danger: number;
  progress: number;
  money: number;
  buttonBg: number;
  buttonBgHover: number;
  buttonBgPressed: number;
};

// ─── Layout helpers ───────────────────────────────────────────────────────────

/** Vertical layout: tile 0 at bottom, ascending upward. */
function indexToVertical(i: number, total: number): { x: number; y: number } {
  // row 0 = bottom; row (total-1) = top
  const y = BOARD_PAD_H + (total - 1 - i) * TILE_STEP_V;
  return { x: BOARD_PAD_VX, y };
}

/** Snake layout (kept for future configs). */
function indexToSnake(i: number, total: number): { x: number; y: number } {
  const row = Math.floor(i / COL_COUNT);
  const col = row % 2 === 0 ? i % COL_COUNT : COL_COUNT - 1 - (i % COL_COUNT);
  const flippedRow = Math.floor((total - 1) / COL_COUNT) - row;
  return {
    x: PAD_X_SN + col * GAP_X_SN,
    y: PAD_Y_SN + flippedRow * GAP_Y_SN,
  };
}

type TileLayout = {
  origins: Array<{ x: number; y: number }>;
  dimensions: Array<{ width: number; height: number }>;
  centres: Array<{ x: number; y: number }>;
  textAnnotationOriginsById: Record<string, { x: number; y: number }>;
  width: number;
  height: number;
};

type Point = { x: number; y: number };
type PathPreviewSegment = { edgeId: string; from: Point; to: Point };

function hasFiniteStyleHintXY(field: BoardField): boolean {
  const x = field.styleHint?.x;
  const y = field.styleHint?.y;
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y);
}

function getFieldTileWidth(field: BoardField): number {
  return TILE_W * getNodeScale(field);
}

function getFieldTileHeight(field: BoardField): number {
  return TILE_H * getNodeScale(field);
}

function buildFallbackTileOrigins(total: number): Array<{ x: number; y: number }> {
  return Array.from({ length: total }, (_, index) => {
    if (ACTIVE_LAYOUT === "vertical") return indexToVertical(index, total);
    return indexToSnake(index, total);
  });
}

function estimateTextAnnotationBounds(annotation: MapTextAnnotation): {
  width: number;
  height: number;
} {
  const fontSize = annotation.styleHint.size ?? 18;
  const lines = annotation.text.split("\n");
  const maxLineLength = lines.reduce((max, line) => Math.max(max, line.length), 1);
  return {
    width: Math.max(24, maxLineLength * fontSize * 0.65),
    height: Math.max(fontSize, lines.length * fontSize * 1.25),
  };
}

function buildTileLayout(
  board: BoardField[],
  textAnnotations: ReadonlyArray<MapTextAnnotation> = []
): TileLayout {
  if (board.length === 0) {
    return {
      origins: [],
      dimensions: [],
      centres: [],
      textAnnotationOriginsById: {},
      width: TILE_W + GRAPH_PAD_X * 2,
      height: TILE_H + GRAPH_PAD_Y * 2,
    };
  }

  const fallbackOrigins = buildFallbackTileOrigins(board.length);
  const dimensions = board.map((field) => ({
    width: getFieldTileWidth(field),
    height: getFieldTileHeight(field),
  }));
  const hasGraphCoords = board.some(hasFiniteStyleHintXY) || textAnnotations.length > 0;
  if (hasGraphCoords) {
    const graphOrigins = board.map((field, index) =>
      hasFiniteStyleHintXY(field)
        ? {
            x: field.styleHint!.x as number,
            y: field.styleHint!.y as number,
          }
        : fallbackOrigins[index]!
    );
    const textOrigins = textAnnotations.map((annotation) => ({
      id: annotation.id,
      x: annotation.styleHint.x,
      y: annotation.styleHint.y,
      bounds: estimateTextAnnotationBounds(annotation),
    }));
    const xs = [...graphOrigins.map((point) => point.x), ...textOrigins.map((point) => point.x)];
    const ys = [...graphOrigins.map((point) => point.y), ...textOrigins.map((point) => point.y)];
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    Math.max(...xs);
    Math.max(...ys);
    const normalizedOrigins = graphOrigins.map((point) => ({
      x: point.x - minX + GRAPH_PAD_X,
      y: point.y - minY + GRAPH_PAD_Y,
    }));
    const maxRight = normalizedOrigins.reduce(
      (max, point, index) => Math.max(max, point.x + (dimensions[index]?.width ?? TILE_W)),
      0
    );
    const maxBottom = normalizedOrigins.reduce(
      (max, point, index) => Math.max(max, point.y + (dimensions[index]?.height ?? TILE_H)),
      0
    );
    const centres = normalizedOrigins.map((point, index) => ({
      x: point.x + (dimensions[index]?.width ?? TILE_W) / 2,
      y: point.y + (dimensions[index]?.height ?? TILE_H) / 2,
    }));
    const textAnnotationOriginsById = textOrigins.reduce<Record<string, { x: number; y: number }>>(
      (acc, annotation) => {
        acc[annotation.id] = {
          x: annotation.x - minX + GRAPH_PAD_X,
          y: annotation.y - minY + GRAPH_PAD_Y,
        };
        return acc;
      },
      {}
    );
    const maxTextRight = textOrigins.reduce(
      (max, annotation) =>
        Math.max(max, annotation.x - minX + GRAPH_PAD_X + annotation.bounds.width),
      0
    );
    const maxTextBottom = textOrigins.reduce(
      (max, annotation) =>
        Math.max(max, annotation.y - minY + GRAPH_PAD_Y + annotation.bounds.height),
      0
    );
    return {
      origins: normalizedOrigins,
      dimensions,
      centres,
      textAnnotationOriginsById,
      width: Math.max(maxRight, maxTextRight) + GRAPH_PAD_X,
      height: Math.max(maxBottom, maxTextBottom) + GRAPH_PAD_Y,
    };
  }

  const origins = fallbackOrigins;
  const centres = origins.map((point, index) => ({
    x: point.x + (dimensions[index]?.width ?? TILE_W) / 2,
    y: point.y + (dimensions[index]?.height ?? TILE_H) / 2,
  }));
  const maxRight = origins.reduce(
    (max, point, index) => Math.max(max, point.x + (dimensions[index]?.width ?? TILE_W)),
    0
  );
  const maxBottom = origins.reduce(
    (max, point, index) => Math.max(max, point.y + (dimensions[index]?.height ?? TILE_H)),
    0
  );
  if (ACTIVE_LAYOUT === "vertical") {
    return {
      origins,
      dimensions,
      centres,
      textAnnotationOriginsById: {},
      width: Math.max(BOARD_PAD_VX * 2 + TILE_W, maxRight + BOARD_PAD_VX),
      height: Math.max(
        BOARD_PAD_H * 2 + (board.length - 1) * TILE_STEP_V + TILE_H,
        maxBottom + BOARD_PAD_H
      ),
    };
  }
  return {
    origins,
    dimensions,
    centres,
    textAnnotationOriginsById: {},
    width: Math.max(PAD_X_SN * 2 + (COL_COUNT - 1) * GAP_X_SN + TILE_W, maxRight + PAD_X_SN),
    height: Math.max(PAD_Y_SN * 2 + TILE_H, maxBottom + PAD_Y_SN),
  };
}

function resolveEffectiveRestPauseSec(state: GameState): number {
  return resolveEffectiveRestPauseMs(state) / 1000;
}

function tileOrigin(layout: TileLayout, index: number): { x: number; y: number } {
  const total = layout.origins.length;
  if (total === 0) return { x: GRAPH_PAD_X, y: GRAPH_PAD_Y };
  return layout.origins[wrapIndex(index, total)] ?? layout.origins[0]!;
}

function tileDimensions(layout: TileLayout, index: number): { width: number; height: number } {
  const total = layout.dimensions.length;
  if (total === 0) return { width: TILE_W, height: TILE_H };
  return (
    layout.dimensions[wrapIndex(index, total)] ??
    layout.dimensions[0] ?? { width: TILE_W, height: TILE_H }
  );
}

function tileCentre(layout: TileLayout, index: number): { x: number; y: number } {
  const { x, y } = tileOrigin(layout, index);
  const { width, height } = tileDimensions(layout, index);
  return { x: x + width / 2, y: y + height / 2 };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapIndex(i: number, total: number): number {
  const mod = i % total;
  return mod < 0 ? mod + total : mod;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** Smooth S-curve ease for XY translation */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Deceleration curve — fast at start, slow at end */
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function blendColor(a: number, b: number, t: number): number {
  const lerpc = (c1: number, c2: number) => Math.round(c1 + (c2 - c1) * t);
  const r = lerpc((a >> 16) & 0xff, (b >> 16) & 0xff);
  const g = lerpc((a >> 8) & 0xff, (b >> 8) & 0xff);
  const bl = lerpc(a & 0xff, b & 0xff);
  return (r << 16) | (g << 8) | bl;
}

function relativeColorLuminance(color: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** The video overlay asks "did you finish as instructed?" itself on these rounds. */
function overlayOwnsCumOutcome(state: GameState): boolean {
  const phaseKind = state.activeRound?.phaseKind;
  if (phaseKind === "cumPoint") return true;
  return (
    state.sessionPhase === "cum" &&
    phaseKind === "cum" &&
    state.nextCumRoundIndex >= state.config.singlePlayer.cumRoundIds.length
  );
}

/**
 * The board's bottom dock owns Space / Enter / A unless the user navigated to a real DOM
 * control (Tab / D-pad to Options, Perks, Force Stop Handy…): then that control gets them.
 * Focus left on a button by a mouse click does not take input away from the dock.
 */
function isBoardOwningKeyboard(board: HTMLElement | null): boolean {
  if (typeof document === "undefined") return true;
  const active = document.activeElement;
  if (!active || active === document.body || active === board) return true;
  return getInputModality() === "pointer";
}

function ensureReadableOnDark(color: number, minLuminance = 0.58): number {
  const luminance = relativeColorLuminance(color);
  if (luminance >= minLuminance) return color;
  const amount = clampNum((minLuminance - luminance) / minLuminance, 0, 1);
  return blendColor(color, 0xffffff, 0.25 + amount * 0.55);
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampBoardOffset(
  viewportSize: number,
  boardSize: number,
  preferredOffset: number,
  margin: number,
  // Space reserved at the far edge (e.g. the bottom action dock); defaults to `margin`.
  farMargin = margin
): number {
  if (boardSize + margin + farMargin <= viewportSize) {
    return (viewportSize - boardSize + margin - farMargin) / 2;
  }
  const minOffset = viewportSize - boardSize - farMargin;
  const maxOffset = margin;
  return clampNum(preferredOffset, minOffset, maxOffset);
}

function resolveTileColours(field: BoardField): TileC {
  const customColor = parseHexColorToNumber(field.styleHint?.color);
  if (customColor === null) {
    return TILE_COLOURS[field.kind] ?? TILE_COLOURS.path;
  }
  return {
    accent: customColor,
    dark: blendColor(customColor, 0x000000, 0.38),
    glow: blendColor(customColor, 0xffffff, 0.24),
    base: blendColor(customColor, 0x050816, 0.84),
  };
}

function resolveRoadPalette(palette: RoadPalette | undefined): RuntimeRoadPalette {
  const normalized = normalizeRoadPalette(palette);
  return {
    body: parseHexColorToNumber(normalized.body) ?? 0x151a2a,
    railA: parseHexColorToNumber(normalized.railA) ?? 0x79ddff,
    railB: parseHexColorToNumber(normalized.railB) ?? 0xff71ca,
    glow: parseHexColorToNumber(normalized.glow) ?? 0x8a4dff,
    center: parseHexColorToNumber(normalized.center) ?? 0xb0baff,
    gate: parseHexColorToNumber(normalized.gate) ?? 0xff79b4,
    marker: parseHexColorToNumber(normalized.marker) ?? 0xdce7ff,
  };
}

function resolveUiPalette(roadPalette: RuntimeRoadPalette): RuntimeUiPalette {
  const panelBg = blendColor(roadPalette.body, 0x000000, 0.42);
  const buttonBg = blendColor(roadPalette.body, roadPalette.glow, 0.32);
  const mutedCandidate = blendColor(roadPalette.center, 0x000000, 0.18);

  return {
    panelBg,
    panelBorder: blendColor(roadPalette.glow, roadPalette.center, 0.45),
    panelRim: ensureReadableOnDark(blendColor(roadPalette.center, 0xffffff, 0.32), 0.52),
    primary: roadPalette.railA,
    secondary: roadPalette.railB,
    glow: roadPalette.glow,
    text: ensureReadableOnDark(blendColor(roadPalette.marker, 0xffffff, 0.35), 0.7),
    mutedText: ensureReadableOnDark(mutedCandidate, 0.42),
    danger: blendColor(roadPalette.gate, 0xff2f5f, 0.42),
    progress: roadPalette.center,
    money: roadPalette.gate,
    buttonBg,
    buttonBgHover: blendColor(buttonBg, roadPalette.railA, 0.28),
    buttonBgPressed: blendColor(buttonBg, 0x000000, 0.28),
  };
}

function buildPendingPathPreviewSegments(
  state: GameState,
  edgeId: string,
  projection: ReturnType<typeof buildBoardRenderProjection>,
  centres: readonly Point[]
): PathPreviewSegment[] {
  const pending = state.pendingPathChoice;
  if (!pending) return [];

  const graph = state.config.runtimeGraph;
  const segments: PathPreviewSegment[] = [];
  const displayNodeIdByNodeId = projection.displayNodeIdByNodeId;
  const displayIndexByNodeId = projection.nodeIndexById;

  let selectedEdge = graph.edgesById[edgeId];
  let currentNodeId = pending.fromNodeId;
  let remainingSteps = pending.remainingSteps;
  let remainingMoney = state.players[state.currentPlayerIndex]?.money ?? 0;
  let safety = Math.max(4, remainingSteps + 4);

  while (selectedEdge && remainingSteps > 0 && safety > 0) {
    safety -= 1;
    if (selectedEdge.fromNodeId !== currentNodeId || remainingMoney < selectedEdge.gateCost) break;

    const fromIndex = displayIndexByNodeId[displayNodeIdByNodeId[selectedEdge.fromNodeId] ?? ""];
    const toIndex = displayIndexByNodeId[displayNodeIdByNodeId[selectedEdge.toNodeId] ?? ""];
    const from = typeof fromIndex === "number" ? centres[fromIndex] : undefined;
    const to = typeof toIndex === "number" ? centres[toIndex] : undefined;
    if (from && to) {
      segments.push({ edgeId: selectedEdge.id, from, to });
    }

    remainingMoney -= selectedEdge.gateCost;
    currentNodeId = selectedEdge.toNodeId;
    remainingSteps -= 1;
    if (remainingSteps <= 0) break;

    const currentField = state.config.board[graph.nodeIndexById[currentNodeId] ?? -1];
    if (!currentField) break;
    if (
      currentField.kind === "catapult" &&
      !currentField.catapultLandingOnly &&
      typeof currentField.catapultForward === "number" &&
      currentField.catapultForward > 0
    ) {
      remainingSteps += currentField.catapultForward;
    }
    if (
      currentField.forceStop ||
      currentField.kind === "safePoint" ||
      currentField.kind === "end"
    ) {
      break;
    }

    const outgoing = (graph.outgoingEdgeIdsByNodeId[currentNodeId] ?? [])
      .map((candidateEdgeId) => graph.edgesById[candidateEdgeId])
      .filter((edge): edge is NonNullable<typeof edge> => Boolean(edge))
      .filter((edge) => remainingMoney >= edge.gateCost);
    if (outgoing.length !== 1) break;
    selectedEdge = outgoing[0];
  }

  return segments;
}

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/**
 * Futuristic board tile with glass body and neon accent strips.
 */
function drawTile(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  field: BoardField,
  isActive: boolean,
  isHighlighted: boolean,
  phase: number
): void {
  const c = resolveTileColours(field);
  const pulse = 0.5 + 0.5 * Math.sin(phase * 2.1);
  const outerX = x + 8;
  const outerY = y + 10;
  const outerW = Math.max(28, width - 16);
  const outerH = Math.max(28, height - 18);
  const innerX = outerX + 4;
  const innerY = outerY + 4;
  const innerW = outerW - 8;
  const innerH = outerH - 8;
  const bevel = 14;

  g.roundRect(outerX + 1, outerY + outerH - 4, outerW - 2, 12, 6);
  g.fill({ color: 0x000000, alpha: 0.28 });

  if (isActive || isHighlighted) {
    g.roundRect(outerX - 10, outerY - 10, outerW + 20, outerH + 20, bevel + 6);
    g.fill({ color: c.glow, alpha: isActive ? 0.22 + 0.18 * pulse : 0.14 });
  }

  g.roundRect(outerX, outerY, outerW, outerH, bevel);
  g.fill({ color: blendColor(c.base, 0x000000, 0.26), alpha: 0.95 });
  g.stroke({
    color: isActive ? 0xffffff : c.dark,
    alpha: isActive ? 0.95 : 0.72,
    width: isActive ? 2.4 : 1.7,
  });

  g.roundRect(innerX, innerY, innerW, innerH * 0.7, bevel - 4);
  g.fill({ color: blendColor(c.base, c.accent, 0.18), alpha: 0.78 });

  g.roundRect(innerX + 2, innerY + 2, innerW - 4, innerH * 0.28, bevel - 6);
  g.fill({ color: 0xffffff, alpha: 0.08 + 0.05 * pulse });

  g.roundRect(innerX + 5, outerY + outerH - 20, innerW - 10, 8, 4);
  g.fill({ color: c.accent, alpha: 0.38 + pulse * 0.24 });

  const cx = x + width / 2;
  const cy = y + height / 2 + 5;
  if (field.kind === "start") {
    g.poly([cx - 7, cy - 7, cx + 8, cy, cx - 7, cy + 7]);
    g.fill({ color: 0xe9fbff, alpha: 0.95 });
  } else if (field.kind === "event") {
    g.poly([
      cx,
      cy - 9,
      cx + 8,
      cy - 1,
      cx + 2,
      cy - 1,
      cx + 6,
      cy + 8,
      cx - 3,
      cy + 2,
      cx + 1,
      cy + 2,
    ]);
    g.fill({ color: 0xffd7e5, alpha: 0.93 });
  } else if (field.kind === "perk") {
    g.poly([cx, cy - 10, cx + 9, cy, cx, cy + 10, cx - 9, cy]);
    g.fill({ color: 0xf5d4ff, alpha: 0.95 });
    g.circle(cx, cy, 2.2);
    g.fill({ color: c.accent, alpha: 1 });
  } else if (field.kind === "catapult") {
    g.poly([
      cx - 4,
      cy + 8,
      cx - 4,
      cy - 2,
      cx - 8,
      cy - 2,
      cx,
      cy - 10,
      cx + 8,
      cy - 2,
      cx + 4,
      cy - 2,
      cx + 4,
      cy + 8,
    ]);
    g.fill({ color: 0x67e8f9, alpha: 0.95 });
  } else {
    g.circle(cx - 5.5, cy, 3);
    g.fill({ color: 0xd6e5ff, alpha: 0.9 });
    g.circle(cx + 5.5, cy, 3);
    g.fill({ color: 0xd6e5ff, alpha: 0.9 });
  }
}

function drawTileHighlight(
  g: Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  color: number,
  alpha: number
): void {
  g.roundRect(x - 6, y - 6, width + 12, height + 12, 18);
  g.fill({ color, alpha: alpha * 0.18 });
  g.roundRect(x - 1, y - 1, width + 2, height + 2, 12);
  g.stroke({ color, alpha: alpha * 0.85, width: 2.2 });
}

/**
 * Futuristic road segment connecting spaces.
 */
function drawNeonRoadConnector(
  g: Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
  palette: RuntimeRoadPalette
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  const nx = -dy / len;
  const ny = dx / len;
  const edgeOffset = 12;
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);

  // Soft outer glow
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke({ color: palette.glow, alpha: 0.08 + pulse * 0.06, width: 42 });

  // Asphalt / lane body
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke({ color: palette.body, alpha: 0.95, width: 26 });

  // Neon edge rails
  g.moveTo(x1 + nx * edgeOffset, y1 + ny * edgeOffset);
  g.lineTo(x2 + nx * edgeOffset, y2 + ny * edgeOffset);
  g.stroke({ color: palette.railA, alpha: 0.78 + pulse * 0.16, width: 2.4 });

  g.moveTo(x1 - nx * edgeOffset, y1 - ny * edgeOffset);
  g.lineTo(x2 - nx * edgeOffset, y2 - ny * edgeOffset);
  g.stroke({ color: palette.railB, alpha: 0.72 + pulse * 0.16, width: 2.2 });

  // Center lane accent
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke({ color: palette.center, alpha: 0.28, width: 2.6 });

  // Traveling marker lights for movement
  for (let i = 0; i < 4; i++) {
    const p = (t * 0.34 + i * 0.25) % 1;
    const mx = x1 + dx * p;
    const my = y1 + dy * p;
    g.circle(mx, my, 2.1);
    g.fill({ color: palette.marker, alpha: 0.7 });
  }
}

// A toll's frame and label stay fixed. Only the two doors, scan and ripple move.
function createGateLights(parent: Container, x: number, y: number, tint: number) {
  const group = new Container();
  group.position.set(x, y);
  parent.addChild(group);
  const doors = [-1, 1].map((side) => {
    const door = new Graphics();
    door.roundRect(0, -7, 10, 18, 2).fill({ color: 0xffffff, alpha: 0.36 });
    door.moveTo(0, -6).lineTo(0, 10).stroke({ color: 0xffffff, width: 2, cap: "round" });
    door.pivot.set(-1, 0);
    group.addChild(door);
    return { door, side };
  });
  const lamps = new Graphics();
  for (const side of [-1, 1]) {
    lamps.circle(side * 16, -12, 4).fill({ color: tint, alpha: 0.38 });
    lamps.circle(side * 16, -12, 1.8).fill(0xffffff);
  }
  const scan = new Graphics();
  scan.moveTo(-10, 0).lineTo(10, 0).stroke({ color: 0xfff3cf, width: 1.5, alpha: 0.8 });
  const ripple = new Graphics();
  ripple.circle(0, 0, 20).stroke({ color: 0x92ffec, width: 2 });
  group.addChild(lamps, scan, ripple);
  return (time: number, step: number) => {
    const opening = gateOpening(step);
    const pulse = 0.5 + 0.5 * Math.sin(time * 3 + x * 0.02 + y * 0.01);
    const color = blendColor(tint, 0x92ffec, opening);
    for (const { door, side } of doors) {
      door.scale.x = side * (1 - opening);
      door.x = side * 11 * opening;
      door.tint = color;
      door.alpha = 0.65 + pulse * 0.35;
    }
    lamps.alpha = 0.6 + pulse * 0.4;
    scan.y = -6 + 16 * pulse;
    scan.alpha = 1 - opening;
    ripple.alpha = opening * (1 - step);
    if (opening) ripple.scale.set(0.75 + step * 1.15);
  };
}

function drawRoadGate(
  g: Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  palette: RuntimeRoadPalette
): { x: number; y: number; normalX: number; normalY: number } | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const gateX = x1 + dx * 0.5;
  const gateY = y1 + dy * 0.5;

  const frameWidth = 38;
  const frameHeight = 32;
  const pillarWidth = 8;
  const lintelHeight = 7;
  const innerWidth = 24;
  const innerHeight = 20;
  const pillarRadius = 3;

  g.circle(gateX, gateY + 2, 28);
  g.fill({ color: palette.gate, alpha: 0.07 });

  g.roundRect(
    gateX - frameWidth / 2,
    gateY - frameHeight / 2,
    pillarWidth,
    frameHeight,
    pillarRadius
  );
  g.fill({ color: 0x182235, alpha: 0.98 });
  g.stroke({ color: palette.railA, alpha: 0.55, width: 1.1 });

  g.roundRect(
    gateX + frameWidth / 2 - pillarWidth,
    gateY - frameHeight / 2,
    pillarWidth,
    frameHeight,
    pillarRadius
  );
  g.fill({ color: 0x182235, alpha: 0.98 });
  g.stroke({ color: palette.railA, alpha: 0.55, width: 1.1 });

  g.roundRect(gateX - frameWidth / 2 - 3, gateY + frameHeight / 2 - 5, pillarWidth + 6, 6, 3);
  g.fill({ color: 0x0d1322, alpha: 0.94 });
  g.roundRect(
    gateX + frameWidth / 2 - pillarWidth - 3,
    gateY + frameHeight / 2 - 5,
    pillarWidth + 6,
    6,
    3
  );
  g.fill({ color: 0x0d1322, alpha: 0.94 });

  g.roundRect(gateX - frameWidth / 2, gateY - frameHeight / 2, frameWidth, lintelHeight, 4);
  g.fill({ color: 0x243651, alpha: 0.98 });
  g.stroke({ color: palette.railA, alpha: 0.7, width: 1.2 });

  g.roundRect(gateX - innerWidth / 2, gateY - innerHeight / 2 + 2, innerWidth, innerHeight, 4);
  g.fill({ color: 0x0f1728, alpha: 0.96 });
  g.stroke({ color: palette.gate, alpha: 0.8, width: 1.3 });

  return { x: gateX, y: gateY, normalX: nx, normalY: ny };
}

function drawTileBeacon(
  g: Graphics,
  cx: number,
  cy: number,
  color: number,
  t: number,
  alpha = 1
): void {
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
  for (let i = 0; i < 3; i++) {
    const radius = 34 + i * 15 + pulse * (8 + i * 3);
    g.circle(cx, cy, radius);
    g.stroke({
      color,
      alpha: (0.24 - i * 0.06) * alpha,
      width: 2 - i * 0.35,
    });
  }

  for (let i = 0; i < 5; i++) {
    const ang = t * 1.5 + i * ((Math.PI * 2) / 5);
    const orbit = 24 + pulse * 6;
    const px = cx + Math.cos(ang) * orbit;
    const py = cy + Math.sin(ang) * orbit;
    g.circle(px, py, 2.4);
    g.fill({ color: 0xf4fbff, alpha: 0.8 * alpha });
  }
}

function drawTokenTrail(
  g: Graphics,
  from: { x: number; y: number },
  to: { x: number; y: number },
  color: number,
  progress: number
): void {
  const clamped = clampNum(progress, 0, 1);
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  for (let i = 0; i < 6; i++) {
    const step = clampNum(clamped - i * 0.09, 0, 1);
    const px = from.x + dx * step;
    const py = from.y + dy * step - Math.sin(step * Math.PI) * 18;
    const alpha = (0.26 - i * 0.035) * clamped;
    if (alpha <= 0) continue;
    g.circle(px, py, 18 - i * 2.2);
    g.fill({ color, alpha });
  }
}

function drawDiceFrame(
  g: Graphics,
  cx: number,
  cy: number,
  value: number,
  pulse: number,
  scale: number,
  accent: number,
  uiPalette: RuntimeUiPalette
): void {
  const w = 190 * scale;
  const h = 190 * scale;
  const x = cx - w / 2;
  const y = cy - h / 2;

  g.roundRect(x - 12, y - 12, w + 24, h + 24, 24);
  g.fill({ color: accent, alpha: 0.15 + pulse * 0.1 });
  g.roundRect(x, y, w, h, 20);
  g.fill({ color: uiPalette.panelBg, alpha: 0.96 });
  g.stroke({ color: blendColor(accent, 0xffffff, 0.2), alpha: 0.95, width: 2.2 });

  g.roundRect(x + 10, y + 10, w - 20, h - 20, 14);
  g.stroke({ color: uiPalette.panelRim, alpha: 0.45 + pulse * 0.2, width: 1.3 });

  const dots = getDiceDots(value);
  dots.forEach(([dx, dy]: [number, number]) => {
    const px = x + w * dx;
    const py = y + h * dy;
    g.circle(px, py, 12 * scale);
    g.fill({ color: accent, alpha: 0.17 + pulse * 0.1 });
    g.circle(px, py, 7 * scale);
    g.fill({ color: uiPalette.text, alpha: 0.95 });
  });
}

function drawDiceOverlay(
  g: Graphics,
  cx: number,
  cy: number,
  value: number,
  t: number,
  w: number,
  h: number,
  uiPalette: RuntimeUiPalette
): void {
  const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 8);
  const settle = easeOutBack(Math.min(1, t * 1.3));

  g.rect(0, 0, w, h);
  g.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.35), alpha: 0.66 });

  for (let i = 0; i < 4; i++) {
    const ringR = 114 + i * 30 + Math.sin(t * Math.PI * 6 + i) * 9;
    g.circle(cx, cy, ringR);
    g.stroke({
      color: i % 2 === 0 ? uiPalette.primary : uiPalette.secondary,
      alpha: 0.25 - i * 0.04 + pulse * 0.1,
      width: 2.4 - i * 0.4,
    });
  }

  drawDiceFrame(g, cx, cy, value, pulse, 0.95 + settle * 0.12, uiPalette.primary, uiPalette);
}

function drawDiceResultOverlay(
  g: Graphics,
  cx: number,
  cy: number,
  value: number,
  t: number,
  w: number,
  h: number,
  uiPalette: RuntimeUiPalette
): void {
  const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 10);
  const entry = easeOutBack(Math.min(1, t * 1.45));

  g.rect(0, 0, w, h);
  g.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.35), alpha: 0.64 });

  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2;
    const r1 = 62 + entry * 20;
    const r2 = 138 + entry * 28;
    g.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    g.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
    g.stroke({
      color: i % 2 === 0 ? uiPalette.secondary : uiPalette.primary,
      alpha: 0.24 + pulse * 0.28,
      width: 2.5,
    });
  }

  drawDiceFrame(g, cx, cy, value, pulse, 1.02 + entry * 0.1, uiPalette.secondary, uiPalette);
}

/** Returns normalised [0..1] dot positions for a standard dice face */
function getDiceDots(value: number): [number, number][] {
  const m = 0.22;
  const c = 0.5;
  const map: Record<number, [number, number][]> = {
    1: [[c, c]],
    2: [
      [m, m],
      [1 - m, 1 - m],
    ],
    3: [
      [m, m],
      [c, c],
      [1 - m, 1 - m],
    ],
    4: [
      [m, m],
      [1 - m, m],
      [m, 1 - m],
      [1 - m, 1 - m],
    ],
    5: [
      [m, m],
      [1 - m, m],
      [c, c],
      [m, 1 - m],
      [1 - m, 1 - m],
    ],
    6: [
      [m, m],
      [1 - m, m],
      [m, c],
      [1 - m, c],
      [m, 1 - m],
      [1 - m, 1 - m],
    ],
  };
  return map[Math.min(6, Math.max(1, value))] ?? map[1]!;
}

/**
 * Empty static grid (now drawn dynamically in drawBackground context)
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function drawGrid(_g: Graphics, _w: number, _h: number): void {
  // Dynamic grid implementation moved to drawBackground for animation sync
}

const HUD_W = 348;
const HUD_MARGIN = 16;
// Active-effects box: a header line plus at most HUD_EFFECTS_MAX_LINES lines
// (the last one becomes "+N more" on overflow), all fully inside the box.
const HUD_EFFECTS_LINE_H = 14;
const HUD_EFFECTS_MAX_LINES = 3;
const HUD_EFFECTS_PAD_Y = 8;
const HUD_EFFECTS_BOX_H = HUD_EFFECTS_PAD_Y * 2 + HUD_EFFECTS_LINE_H * (HUD_EFFECTS_MAX_LINES + 1);
const HUD_EFFECTS_MAX_CHARS = 40;
// Two rows (label above its bar) for intermediary and anti-perk odds.
const HUD_PROB_BOX_H = 54;
const HUD_PROB_LABEL_1_Y = 7;
const HUD_PROB_BAR_1_Y = 23;
const HUD_PROB_LABEL_2_Y = 29;
const HUD_PROB_BAR_2_Y = 45;
// Offsets relative to the panel top: header (16) + progress (75) + stats (60) + 70.
const HUD_EFFECTS_TOP = 16 + 75 + 60 + 70;
const HUD_PROB_TOP = HUD_EFFECTS_TOP + HUD_EFFECTS_BOX_H + 10;
const HUD_H = HUD_PROB_TOP + HUD_PROB_BOX_H + 16;
// Compact HUD for tiny windows: header, progress and score / money only (effects and odds
// collapse) so the bottom dock can fit underneath it.
const HUD_COMPACT_H = 16 + 75 + 60 + 56 + 14;

function formatHudDurationRounds(rounds: number | null | undefined): string {
  if (rounds === null) return i18n._({ id: "hud.duration.perm", message: "perm" });
  if (typeof rounds !== "number" || !Number.isFinite(rounds) || rounds <= 0)
    return i18n._({ id: "hud.duration.active", message: "active" });
  return `${rounds}r`;
}

function buildHudActiveEffectLines(player: PlayerState | undefined): string[] {
  if (!player) return [];

  const entries: string[] = [];
  const seenIds = new Set<string>();

  for (const effect of player.activePerkEffects) {
    const name = effect.name ?? getPerkById(effect.id)?.name ?? effect.id;
    entries.push(`${name} (${formatHudDurationRounds(effect.remainingRounds)})`);
    seenIds.add(effect.id);
  }

  for (const antiPerkId of player.antiPerks) {
    if (seenIds.has(antiPerkId)) continue;
    const antiPerk = getPerkById(antiPerkId);
    entries.push(
      `${antiPerk ? getPerkDisplayName(antiPerk.id) : antiPerkId} (${i18n._({ id: "hud.effect.active", message: "active" })})`
    );
  }

  if ((player.shieldRoundsRemaining ?? 0) > 0) {
    entries.push(
      `${i18n._({ id: "hud.shield", message: "Shield" })} (${player.shieldRoundsRemaining}r)`
    );
  }
  if ((player.pendingRollMultiplier ?? 0) > 0) {
    entries.push(
      `${i18n._({ id: "hud.nextRollMultiplier", message: "Next roll" })} x${player.pendingRollMultiplier}`
    );
  }
  if ((player.pendingRollCeiling ?? 0) > 0) {
    entries.push(
      `${i18n._({ id: "hud.rollCap", message: "Roll cap" })} ${player.pendingRollCeiling}`
    );
  }
  if ((player.pendingIntensityCap ?? 0) > 0) {
    const pct = Math.round((player.pendingIntensityCap ?? 0) * 100);
    entries.push(`${i18n._({ id: "hud.intensityCap", message: "Intensity <=" })} ${pct}%`);
  }

  const pauseCharges = Math.max(0, player.roundControl?.pauseCharges ?? 0);
  const skipCharges = Math.max(0, player.roundControl?.skipCharges ?? 0);
  if (pauseCharges > 0 || skipCharges > 0) {
    entries.push(
      i18n._({
        id: "hud.controls.charges",
        message: "Pauses {pauses} · Skips {skips}",
        values: { pauses: pauseCharges, skips: skipCharges },
      })
    );
  }

  return entries;
}

function formatHudActiveEffects(player: PlayerState | undefined): string {
  const entries = buildHudActiveEffectLines(player);
  if (entries.length === 0)
    return `${i18n._({ id: "hud.activeEffects", message: "ACTIVE EFFECTS" })}\n${i18n._({ id: "hud.none", message: "None" })}`;

  const truncate = (line: string) =>
    line.length > HUD_EFFECTS_MAX_CHARS ? `${line.slice(0, HUD_EFFECTS_MAX_CHARS - 1)}…` : line;
  const overflow = entries.length > HUD_EFFECTS_MAX_LINES;
  const visible = entries
    .slice(0, overflow ? HUD_EFFECTS_MAX_LINES - 1 : HUD_EFFECTS_MAX_LINES)
    .map(truncate);
  if (overflow) {
    visible.push(
      `+${entries.length - visible.length} ${i18n._({ id: "hud.more", message: "more" })}`
    );
  }
  return `${i18n._({ id: "hud.activeEffects", message: "ACTIVE EFFECTS" })} ${entries.length}\n${visible.join("\n")}`;
}

/** "FIELD 25 · Safe Point" — the field number once, even when the tile name repeats it. */
function formatHudFieldLine(fieldNumber: number, fieldName: string): string {
  const label = i18n._({ id: "hud.field", message: "FIELD" });
  const trimmedName = fieldName.replace(new RegExp(`(^|\\s)#?${fieldNumber}\\s*$`), "").trim();
  return trimmedName ? `${label} ${fieldNumber} · ${trimmedName}` : `${label} ${fieldNumber}`;
}

function formatHudDiceMeta(player: PlayerState | undefined): string {
  if (!player) return `${i18n._({ id: "hud.range", message: "RANGE" })} 1-6`;

  const parts = [
    `${i18n._({ id: "hud.range", message: "RANGE" })} ${player.stats.diceMin}-${player.stats.diceMax}`,
  ];
  if ((player.pendingRollMultiplier ?? 0) > 0) {
    parts.push(`${i18n._({ id: "hud.next", message: "NEXT" })} x${player.pendingRollMultiplier}`);
  }
  if ((player.pendingRollCeiling ?? 0) > 0) {
    parts.push(`${i18n._({ id: "hud.cap", message: "CAP" })} ${player.pendingRollCeiling}`);
  }

  return parts.join("  ");
}
const ROUND_REWARD_FX_DURATION = 2.25;

type HudPanelValues = {
  boardProgress: number;
  scoreRatio: number;
  moneyRatio: number;
  intermediaryRatio: number;
  antiRatio: number;
};

function computeHudPanelValues(state: GameState, boardProgress: number): HudPanelValues {
  const player = state.players[state.currentPlayerIndex];
  const score = player?.score ?? 0;
  const money = player?.money ?? 0;
  const highscore = Math.max(1, state.highscore, score);
  const moneyCap = Math.max(1, state.config.economy.startingMoney * 2);
  return {
    boardProgress,
    scoreRatio: Math.max(0, Math.min(1, score / highscore)),
    moneyRatio: Math.max(0, Math.min(1, money / moneyCap)),
    intermediaryRatio: Math.max(0, Math.min(1, state.intermediaryProbability)),
    antiRatio: Math.max(0, Math.min(1, state.antiPerkProbability)),
  };
}

/**
 * The HUD panel without its pulsing parts (outer glow, header accent line, progress dot),
 * which createHudLayer() animates as separate shapes.
 */
function drawHudPanel(
  hudG: Graphics,
  values: HudPanelValues,
  w: number,
  uiPalette: RuntimeUiPalette,
  rewardPulse = 0,
  compact = false
): void {
  const hudH = compact ? HUD_COMPACT_H : HUD_H;
  const px = w - HUD_W - HUD_MARGIN;
  const py = 12;
  const { boardProgress, scoreRatio, moneyRatio, intermediaryRatio, antiRatio } = values;

  // Main dark glass background
  hudG.roundRect(px, py, HUD_W, hudH, 20);
  hudG.fill({ color: uiPalette.panelBg, alpha: 0.85 });

  // Sleek inner border
  hudG.stroke({ color: uiPalette.panelBorder, alpha: 0.8, width: 2 });

  // Top bright highlight edge (glass rim)
  hudG.roundRect(px + 1, py + 1, HUD_W - 2, hudH - 2, 18);
  hudG.stroke({ color: uiPalette.panelRim, alpha: 0.4, width: 1 });

  const headerX = px + 16;
  const headerY = py + 16;
  const headerW = HUD_W - 32;

  const section2Y = headerY + 75;

  // Track background for Board Progress
  const progressBarX = headerX;
  const progressBarY = section2Y + 28;
  const progressBarW = headerW;

  hudG.roundRect(progressBarX, progressBarY, progressBarW, 6, 3);
  hudG.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.18), alpha: 0.9 });

  // Progress fill (Cyan)
  hudG.roundRect(progressBarX, progressBarY, progressBarW * boardProgress, 6, 3);
  hudG.fill({ color: uiPalette.progress, alpha: 0.95 });

  const statCardY = section2Y + 60;
  const statW = (HUD_W - 40) / 2;
  const scoreX = headerX;
  const moneyX = headerX + statW + 8;

  if (rewardPulse > 0) {
    const rewardGlow = rewardPulse * 0.25;
    hudG.roundRect(scoreX - 4, statCardY - 4, statW + 8, 48 + 8, 12);
    hudG.fill({ color: uiPalette.primary, alpha: rewardGlow });
    hudG.roundRect(moneyX - 4, statCardY - 4, statW + 8, 48 + 8, 12);
    hudG.fill({ color: uiPalette.money, alpha: rewardGlow });
  }

  // Score Box
  hudG.roundRect(scoreX, statCardY, statW, 56, 10);
  hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.primary, 0.1), alpha: 0.8 });
  hudG.stroke({
    color: blendColor(uiPalette.panelBorder, uiPalette.primary, 0.2),
    alpha: 0.6,
    width: 1,
  });

  const scoreBarY = statCardY + 44;
  hudG.roundRect(scoreX + 8, scoreBarY, statW - 16, 4, 2);
  hudG.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.1), alpha: 1 });
  hudG.roundRect(scoreX + 8, scoreBarY, (statW - 16) * scoreRatio, 4, 2);
  hudG.fill({ color: uiPalette.primary, alpha: 0.9 });

  // Money Box
  hudG.roundRect(moneyX, statCardY, statW, 56, 10);
  hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.money, 0.1), alpha: 0.8 });
  hudG.stroke({
    color: blendColor(uiPalette.panelBorder, uiPalette.money, 0.2),
    alpha: 0.6,
    width: 1,
  });

  const moneyBarY = statCardY + 44;
  hudG.roundRect(moneyX + 8, moneyBarY, statW - 16, 4, 2);
  hudG.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.1), alpha: 1 });
  hudG.roundRect(moneyX + 8, moneyBarY, (statW - 16) * moneyRatio, 4, 2);
  hudG.fill({ color: uiPalette.money, alpha: 0.9 });

  if (compact) {
    hudG.roundRect(px + HUD_W - 86, py + 16, 70, 18, 6);
    hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.glow, 0.16), alpha: 0.85 });
    hudG.stroke({ color: uiPalette.panelBorder, alpha: 0.7, width: 1 });
    return;
  }

  // Effects Area
  const effectsY = py + HUD_EFFECTS_TOP;
  hudG.roundRect(headerX, effectsY, headerW, HUD_EFFECTS_BOX_H, 8);
  hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.glow, 0.07), alpha: 0.7 });
  hudG.stroke({ color: uiPalette.glow, alpha: 0.5, width: 1 });

  // Probabilities Area
  const probY = py + HUD_PROB_TOP;
  hudG.roundRect(headerX, probY, headerW, HUD_PROB_BOX_H, 8);
  hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.secondary, 0.07), alpha: 0.7 });
  hudG.stroke({ color: uiPalette.secondary, alpha: 0.5, width: 1 });

  const probBarW = headerW - 24;
  const interBarY = probY + HUD_PROB_BAR_1_Y;
  const antiBarY = probY + HUD_PROB_BAR_2_Y;

  hudG.roundRect(headerX + 12, interBarY, probBarW, 4, 2);
  hudG.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.1), alpha: 1 });
  hudG.roundRect(headerX + 12, interBarY, probBarW * intermediaryRatio, 4, 2);
  hudG.fill({ color: uiPalette.danger, alpha: 0.9 });

  hudG.roundRect(headerX + 12, antiBarY, probBarW, 4, 2);
  hudG.fill({ color: blendColor(uiPalette.panelBg, 0x000000, 0.1), alpha: 1 });
  hudG.roundRect(headerX + 12, antiBarY, probBarW * antiRatio, 4, 2);
  hudG.fill({ color: uiPalette.secondary, alpha: 0.9 });

  hudG.roundRect(px + HUD_W - 86, py + 16, 70, 18, 6);
  hudG.fill({ color: blendColor(uiPalette.panelBg, uiPalette.glow, 0.16), alpha: 0.85 });
  hudG.stroke({ color: uiPalette.panelBorder, alpha: 0.7, width: 1 });
}

const HUD_PROGRESS_DOT_BASE_R = 6;

/**
 * Builds the HUD key that decides whether the panel geometry must be rebuilt. The reward
 * glow is quantised to 1 % so its fade does not rebuild the panel for invisible steps.
 */
function hudPanelKey(
  values: HudPanelValues,
  w: number,
  compact: boolean,
  rewardPulse: number
): string {
  return [
    w,
    compact ? 1 : 0,
    values.boardProgress,
    values.scoreRatio,
    values.moneyRatio,
    values.intermediaryRatio,
    values.antiRatio,
    Math.round(rewardPulse * 100),
  ].join("|");
}

/**
 * HUD backdrop in layers: an optional full-screen dim (perk modal), the pulsing outer glow,
 * the static panel (rebuilt only when its values change), and the pulsing header accent line
 * and progress dot. The pulsing shapes are built once and only faded / scaled per frame.
 */
function createHudLayer() {
  const container = new Container();
  container.interactiveChildren = false;
  const dimG = new Graphics();
  const glowG = new Graphics();
  const panelG = new Graphics();
  const accentG = new Graphics();
  const dotG = new Graphics();
  container.addChild(dimG, glowG, panelG, accentG, dotG);
  const dimGate = new RedrawGate();
  const frameGate = new RedrawGate();
  let panelKey: string | null = null;

  return {
    container,
    /** True when the panel geometry is out of date for these inputs. */
    needsPanelRedraw(values: HudPanelValues, w: number, compact: boolean, rewardPulse: number) {
      return hudPanelKey(values, w, compact, rewardPulse) !== panelKey;
    },
    redrawPanel(
      values: HudPanelValues,
      w: number,
      uiPalette: RuntimeUiPalette,
      rewardPulse: number,
      compact: boolean
    ) {
      panelKey = hudPanelKey(values, w, compact, rewardPulse);
      panelG.clear();
      drawHudPanel(panelG, values, w, uiPalette, Math.round(rewardPulse * 100) / 100, compact);
      const hudH = compact ? HUD_COMPACT_H : HUD_H;
      const px = w - HUD_W - HUD_MARGIN;
      const py = 12;
      const headerX = px + 16;
      const headerY = py + 16;
      const headerW = HUD_W - 32;
      frameGate.run(`${w}|${hudH}`, () => {
        glowG.clear();
        glowG.roundRect(px - 6, py - 6, HUD_W + 12, hudH + 12, 28);
        glowG.fill({ color: uiPalette.glow, alpha: 1 });
        accentG.clear();
        accentG.moveTo(headerX, headerY + 61);
        accentG.lineTo(headerX + headerW, headerY + 61);
        accentG.stroke({ color: uiPalette.secondary, alpha: 1, width: 1.5 });
        dotG.clear();
        dotG.circle(0, 0, HUD_PROGRESS_DOT_BASE_R);
        dotG.fill({ color: uiPalette.progress, alpha: 0.6 });
      });
      dotG.visible = values.boardProgress > 0;
      dotG.position.set(headerX + headerW * values.boardProgress, headerY + 75 + 28 + 3);
    },
    /** Per-frame pulse of the glow, accent line and progress dot. */
    updatePulse(pulse: number) {
      glowG.alpha = 0.05 + pulse * 0.03;
      accentG.alpha = 0.35 + pulse * 0.15;
      dotG.scale.set((5 + pulse * 2) / HUD_PROGRESS_DOT_BASE_R);
    },
    setDim(dim: boolean, w: number, h: number) {
      dimG.visible = dim;
      if (!dim) return;
      dimGate.run(`${w}x${h}`, () => {
        dimG.clear();
        dimG.rect(0, 0, w, h);
        dimG.fill({ color: 0x000000, alpha: 0.45 });
      });
    },
  };
}

function drawRoundRewardOverlay(g: Graphics, w: number, h: number, elapsed: number): void {
  const progress = clampNum(elapsed / ROUND_REWARD_FX_DURATION, 0, 1);
  const fadeIn = clampNum(progress / 0.16, 0, 1);
  const fadeOut = clampNum((1 - progress) / 0.35, 0, 1);
  const alpha = Math.min(fadeIn, fadeOut);
  const pulse = 0.5 + 0.5 * Math.sin(progress * Math.PI * 14);
  const cx = w / 2;
  const cy = h * 0.42;

  g.rect(0, 0, w, h);
  g.fill({ color: 0x07090f, alpha: alpha * 0.24 });

  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2 + progress * 2.4;
    const inner = 78 + pulse * 16;
    const outer = 240 + Math.sin(progress * 10 + i) * 26;
    g.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    g.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    g.stroke({
      color: i % 2 === 0 ? 0x7fe8ff : 0x89ffd8,
      alpha: (0.2 + pulse * 0.28) * alpha,
      width: 2.4,
    });
  }

  g.circle(cx, cy, 108 + pulse * 18);
  g.fill({ color: 0x66f2ff, alpha: alpha * 0.13 });
  g.circle(cx, cy, 80 + pulse * 10);
  g.fill({ color: 0xa3ffd6, alpha: alpha * 0.19 });
}

// ─── Star field (generated once) ─────────────────────────────────────────────

function generateStars(w: number, h: number, count: number) {
  return Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: Math.random() * 1.5 + 0.3,
    twinkle: Math.random() * 2 + 0.5,
  }));
}

function setTextIfChanged(textNode: Text, nextText: string): void {
  if (textNode.text !== nextText) {
    textNode.text = nextText;
  }
}

// The round video overlay's root while it fully covers the screen with an opaque background
// (it is transparent for board-only anti-perk sequences and the missing-video notice).
const OPAQUE_ROUND_OVERLAY_SELECTOR = '[data-board-cover="opaque"]';

function isOpaqueRoundOverlayMounted(): boolean {
  if (typeof document === "undefined") return false;
  // The marker is only set while the overlay is opaque, so presence is enough. No layout
  // query here: this runs every frame.
  return document.querySelector(OPAQUE_ROUND_OVERLAY_SELECTOR) !== null;
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface GameSceneProps {
  roundRecovery?: RoundRecovery;
  initialState: GameState;
  sessionStartedAtMs: number;
  installedRounds: InstalledRound[];
  onGiveUp: () => void;
  giveUpLabel?: string;
  /** Ask "Abandon run?" before calling onGiveUp. Disable for non-destructive exits (e.g. editor test runs). */
  confirmGiveUp?: boolean;
  /** A save snapshot exists for this run (loaded or written), so giving up can be resumed later. */
  hasRunSave?: boolean;
  optionsActions?: Array<{
    id: string;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    tone?: "default" | "danger";
  }>;
  allowDebugRoundControls?: boolean;
  allowTestSkip?: boolean;
  showDevPerkMenu?: boolean;
  onHighscoreChange?: (highscore: number) => void;
  onRoundPlayed?: (payload: { roundId: string; nodeId: string; poolId: string | null }) => void;
  onPlaybackTelemetry?: (event: RoundPlaybackTelemetryEvent) => void;
  onStateChange?: (state: GameState) => void;
  /**
   * Receives a getter for the live game state. `onStateChange` only fires on game events,
   * so the automation clock in its state can lag; read this getter when saving.
   */
  liveStateGetterRef?: { current: (() => GameState) | null };
  onPrepareCumPoint?: (resumeState: GameState) => Promise<boolean>;
  multiplayerRemotePlayers?: Array<{
    id: string;
    name: string;
    position: number;
  }>;
  showMultiplayerPlayerNames?: boolean;
  externalAntiPerkEvent?: {
    eventId: string;
    targetPlayerId: string;
    perkId: string;
    sourcePlayerName?: string;
  } | null;
  externalMoneyAdjustment?: {
    adjustmentId: string;
    playerId: string;
    delta: number;
    reason?: string;
  } | null;
  externalInventoryAction?: {
    actionId: string;
    type: "applySelf" | "consume";
    playerId: string;
    itemId: string;
    reason?: string;
  } | null;
  onExternalAntiPerkEventHandled?: (eventId: string) => void;
  onExternalMoneyAdjustmentHandled?: (adjustmentId: string) => void;
  onExternalInventoryActionHandled?: (actionId: string) => void;
  applyPerkDirectly?: boolean;
  onApplyPerkDirectlyChange?: (value: boolean) => void;
  onRoundOverlayUiVisibilityChange?: (visible: boolean) => void;
  externalNotification?: { nonce: number; message: string } | null;
  intermediaryLoadingPrompt: string;
  intermediaryLoadingDurationSec: number;
  intermediaryReturnPauseSec: number;
  initialShowProgressBarAlways?: boolean;
  initialShowAntiPerkBeatbar?: boolean;
  initialShowDisconnectedHapticsStatus?: boolean;
  hideInventoryButton?: boolean;
  onOpenInventory?: () => void;
  lobbyPanel?: { scopeRef: React.RefObject<HTMLElement | null>; dismiss: () => void };
  controllerSupportEnabled?: boolean;
  endlessMode?: boolean;
  onReady?: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export const GameScene = memo(function GameScene({
  roundRecovery,
  initialState,
  sessionStartedAtMs,
  installedRounds,
  onGiveUp,
  giveUpLabel = undefined,
  confirmGiveUp = true,
  hasRunSave = false,
  optionsActions = [],
  allowDebugRoundControls = false,
  allowTestSkip = false,
  showDevPerkMenu = false,
  onHighscoreChange,
  onRoundPlayed,
  onPlaybackTelemetry,
  onStateChange,
  liveStateGetterRef,
  onPrepareCumPoint,
  multiplayerRemotePlayers = [],
  externalAntiPerkEvent,
  externalMoneyAdjustment,
  externalInventoryAction,
  onExternalAntiPerkEventHandled,
  onExternalMoneyAdjustmentHandled,
  onExternalInventoryActionHandled,
  applyPerkDirectly = false,
  onApplyPerkDirectlyChange,
  onRoundOverlayUiVisibilityChange,
  externalNotification = null,
  intermediaryLoadingPrompt,
  intermediaryLoadingDurationSec,
  intermediaryReturnPauseSec,
  initialShowProgressBarAlways = false,
  initialShowAntiPerkBeatbar = true,
  initialShowDisconnectedHapticsStatus = true,
  showMultiplayerPlayerNames = false,
  hideInventoryButton = false,
  onOpenInventory,
  lobbyPanel,
  controllerSupportEnabled: initialControllerSupportEnabled = false,
  endlessMode = false,
  onReady,
}: GameSceneProps) {
  const { t } = useLingui();
  const sfwMode = useSfwMode();
  const containerRef = useRef<HTMLDivElement>(null);
  // DOM controls beside the canvas bottom dock: Perks pill (left) and Cum / Options /
  // Handy (right). Their edges are cached for the Pixi dock layout and kept current by a
  // ResizeObserver plus window resize, instead of measuring every frame.
  const rightControlsRef = useRef<HTMLDivElement | null>(null);
  const leftControlsRef = useRef<HTMLButtonElement | null>(null);
  const dockEdgesRef = useRef<{ left: number | null; right: number | null }>({
    left: null,
    right: null,
  });
  const dockObserverRef = useRef<ResizeObserver | null>(null);
  const measureDockEdges = useCallback(() => {
    const host = containerRef.current;
    const hostRect = host?.getBoundingClientRect();
    const hostLeft = hostRect?.left ?? 0;
    const hostMidX = hostLeft + (hostRect?.width || window.innerWidth) / 2;
    const leftRect = leftControlsRef.current?.getBoundingClientRect();
    const rightRect = rightControlsRef.current?.getBoundingClientRect();
    dockEdgesRef.current = {
      // The Perks pill moves to the right during board sequences; only count it on the left.
      left:
        leftRect && leftRect.width > 0 && leftRect.left < hostMidX
          ? leftRect.right - hostLeft
          : null,
      right: rightRect && rightRect.width > 0 ? rightRect.left - hostLeft : null,
    };
  }, []);
  const trackDockElement = useCallback(
    <T extends HTMLElement>(ref: { current: T | null }, element: T | null) => {
      const observer = dockObserverRef.current;
      if (ref.current && ref.current !== element) observer?.unobserve?.(ref.current);
      ref.current = element;
      if (element) observer?.observe(element);
      measureDockEdges();
    },
    [measureDockEdges]
  );
  const setRightControlsElement = useCallback(
    (element: HTMLDivElement | null) => trackDockElement(rightControlsRef, element),
    [trackDockElement]
  );
  const setLeftControlsElement = useCallback(
    (element: HTMLButtonElement | null) => trackDockElement(leftControlsRef, element),
    [trackDockElement]
  );
  useEffect(() => {
    window.addEventListener("resize", measureDockEdges);
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => measureDockEdges());
      dockObserverRef.current = observer;
      for (const element of [leftControlsRef.current, rightControlsRef.current]) {
        if (element) observer.observe(element);
      }
    }
    measureDockEdges();
    return () => {
      window.removeEventListener("resize", measureDockEdges);
      dockObserverRef.current?.disconnect();
      dockObserverRef.current = null;
    };
  }, [measureDockEdges]);
  const appRef = useRef<Application | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const {
    connected: handyConnected,
    manuallyStopped: handyManuallyStopped,
    adjustOffset,
    resetOffset,
    offsetMs,
    toggleManualStop,
    forceStop,
  } = useHandy();

  const {
    state,
    stateRef: liveStateRef,
    recentAntiPerkHits = [],
    animPhase,
    getAnimPhase,
    subscribeAnimPhase,
    nextAutoRollInSec,
    nextAutoRollInSecRef,
    pathChoiceRemainingMs,
    handleRoll,
    handleStartQueuedRound,
    handleFinalRoundChoice,
    handleCompleteRound,
    handleSelectPathEdge,
    handleSelectPerk,
    handleSkipPerk,
    handleApplyInventoryItemToSelf,
    handleConsumeInventoryItem,
    handleApplyExternalPerk,
    handleAdjustPlayerMoney,
    handleUseRoundControl,
    handleConsumeAntiPerkById,
    handleAcceptCumPoint,
    handleDeclineCumPoint,
    tickAnim,
  } = useGameAnimation(initialState, installedRounds);
  const [hydratedRoundsById, setHydratedRoundsById] = useState<Map<string, InstalledRound>>(
    () => new Map()
  );

  // Stable refs for RAF. The live state ref is updated on every tick (it is never older
  // than `state`); React only re-renders on game events.
  const stateRef = liveStateRef;
  useEffect(() => {
    if (!liveStateGetterRef) return;
    liveStateGetterRef.current = () => liveStateRef.current;
    return () => {
      liveStateGetterRef.current = null;
    };
  }, [liveStateGetterRef, liveStateRef]);
  const handleRollRef = useRef(handleRoll);
  handleRollRef.current = handleRoll;
  const handleCompleteRoundRef = useRef(handleCompleteRound);
  handleCompleteRoundRef.current = handleCompleteRound;
  const handleStartQueuedRoundRef = useRef(handleStartQueuedRound);
  handleStartQueuedRoundRef.current = handleStartQueuedRound;
  const handleSelectPathEdgeRef = useRef(handleSelectPathEdge);
  handleSelectPathEdgeRef.current = handleSelectPathEdge;
  const handleSelectPerkRef = useRef(handleSelectPerk);
  handleSelectPerkRef.current = handleSelectPerk;
  const handleSkipPerkRef = useRef(handleSkipPerk);
  handleSkipPerkRef.current = handleSkipPerk;
  const handleApplyInventoryItemToSelfRef = useRef(handleApplyInventoryItemToSelf);
  handleApplyInventoryItemToSelfRef.current = handleApplyInventoryItemToSelf;
  const handleConsumeInventoryItemRef = useRef(handleConsumeInventoryItem);
  handleConsumeInventoryItemRef.current = handleConsumeInventoryItem;
  const handleApplyExternalPerkRef = useRef(handleApplyExternalPerk);
  handleApplyExternalPerkRef.current = handleApplyExternalPerk;
  const handleAdjustPlayerMoneyRef = useRef(handleAdjustPlayerMoney);
  handleAdjustPlayerMoneyRef.current = handleAdjustPlayerMoney;
  const tickAnimRef = useRef(tickAnim);
  tickAnimRef.current = tickAnim;
  const multiplayerRemotePlayersRef = useRef(multiplayerRemotePlayers);
  multiplayerRemotePlayersRef.current = multiplayerRemotePlayers;
  const showMultiplayerPlayerNamesRef = useRef(showMultiplayerPlayerNames);
  showMultiplayerPlayerNamesRef.current = showMultiplayerPlayerNames;
  const applyPerkDirectlyRef = useRef(applyPerkDirectly);
  applyPerkDirectlyRef.current = applyPerkDirectly;
  const appearance = useBoardAppearance();
  const choicePanel = useRef<HTMLDivElement>(null);
  const [mapZoomMultiplier, setMapZoomMultiplier] = useState(MAP_ZOOM_DEFAULT);
  const mapZoomMultiplierRef = useRef(MAP_ZOOM_DEFAULT);
  mapZoomMultiplierRef.current = mapZoomMultiplier;
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [confirmingGiveUp, setConfirmingGiveUp] = useState(false);
  const confirmingGiveUpRef = useRef(confirmingGiveUp);
  confirmingGiveUpRef.current = confirmingGiveUp;
  const giveUpButtonRef = useRef<HTMLButtonElement | null>(null);
  const giveUpCancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasConfirmingGiveUpRef = useRef(false);
  useEffect(() => {
    if (!showOptionsMenu) setConfirmingGiveUp(false);
  }, [showOptionsMenu]);
  useEffect(() => {
    // Move keyboard/mouse focus into the confirm, and back to "Give Up" when it is cancelled.
    if (confirmingGiveUp) {
      giveUpCancelButtonRef.current?.focus();
    } else if (wasConfirmingGiveUpRef.current && showOptionsMenu) {
      giveUpButtonRef.current?.focus();
    }
    wasConfirmingGiveUpRef.current = confirmingGiveUp;
  }, [confirmingGiveUp, showOptionsMenu]);
  const [roundOverlayOptionsActions, setRoundOverlayOptionsActions] = useState<
    RoundOverlayOptionsAction[]
  >([]);
  const [roundOverlayDifficultyControl, setRoundOverlayDifficultyControl] =
    useState<RoundOverlayDifficultyControl | null>(null);
  const handleRoundOverlayOptionsActionsChange = useCallback(
    (actions: RoundOverlayOptionsAction[]) => setRoundOverlayOptionsActions(actions),
    []
  );
  const [showPerkInventoryMenu, setShowPerkInventoryMenu] = useState(false);
  const [showDevPerkMenuModal, setShowDevPerkMenuModal] = useState(false);
  const [controllerSupportEnabled, setControllerSupportEnabled] = useState(
    initialControllerSupportEnabled
  );
  const [hasConnectedGamepad, setHasConnectedGamepad] = useState(false);
  const [cumRequestSignal, setCumRequestSignal] = useState(0);
  const [showNonCumOutcomeMenu, setShowNonCumOutcomeMenu] = useState(false);
  const reportedDuringRoundRef = useRef(false);
  // The overlay suspended the device for this report (playback or board sequence).
  const reportSuspendedDeviceRef = useRef(false);
  const deviceSequenceActiveRef = useRef(false);
  const [resumeAfterReportSignal, setResumeAfterReportSignal] = useState(0);
  const [cumPointSavePending, setCumPointSavePending] = useState(false);
  const [cumPointSaveError, setCumPointSaveError] = useState<string | null>(null);
  const showNonCumOutcomeMenuRef = useRef(showNonCumOutcomeMenu);
  showNonCumOutcomeMenuRef.current = showNonCumOutcomeMenu;
  const nonCumOutcomeCancelRef = useRef<HTMLButtonElement | null>(null);
  const nonCumOutcomeDialogRef = useRef<HTMLDivElement | null>(null);
  const optionsDialogRef = useRef<HTMLDivElement | null>(null);
  const giveUpConfirmRef = useRef<HTMLDivElement | null>(null);
  // Safe default: the report-finish confirmation opens with Cancel focused, keeps focus
  // inside while open (even above a playing round video) and returns it to the opener.
  useModalFocusScope({
    open: showNonCumOutcomeMenu,
    containerRef: nonCumOutcomeDialogRef,
    initialFocusSelector: '[data-controller-focus-id="non-cum-outcome-close"]',
  });
  const [handyNotification, setHandyNotification] = useState<string | null>(null);
  const [roundPreviewState, setRoundPreviewState] = useState({ active: false, loading: false });
  const backgroundParallaxElementRef = useRef<HTMLDivElement | null>(null);
  const backgroundParallaxOffsetRef = useRef({ x: 0, y: 0 });
  const [completedElapsedSec, setCompletedElapsedSec] = useState<number | null>(null);
  const [controllerPerkSelectionIndex, setControllerPerkSelectionIndex] = useState(0);
  const [highlightedPathEdgeId, setHighlightedPathEdgeId] = useState<string | null>(null);
  const handleRoundPreviewStateChange = useCallback(
    (nextState: { active: boolean; loading: boolean }) => {
      setRoundPreviewState((previous) =>
        previous.active === nextState.active && previous.loading === nextState.loading
          ? previous
          : nextState
      );
    },
    []
  );
  const highlightedPathEdgeIdRef = useRef<string | null>(highlightedPathEdgeId);
  highlightedPathEdgeIdRef.current = highlightedPathEdgeId;
  const updateBackgroundParallaxOffset = (next: { x: number; y: number }) => {
    const previous = backgroundParallaxOffsetRef.current;
    if (Math.abs(previous.x - next.x) < 0.5 && Math.abs(previous.y - next.y) < 0.5) return;
    backgroundParallaxOffsetRef.current = next;
    const element = backgroundParallaxElementRef.current;
    if (!element) return;
    element.style.setProperty("--map-parallax-x", `${next.x}px`);
    element.style.setProperty("--map-parallax-y", `${next.y}px`);
  };
  const nowMsRef = useRef(Date.now());
  const completedElapsedSecRef = useRef<number | null>(completedElapsedSec);
  completedElapsedSecRef.current = completedElapsedSec;
  const handyNotificationTimerRef = useRef<number | null>(null);
  const controllerPerkSelectionIndexRef = useRef(controllerPerkSelectionIndex);
  controllerPerkSelectionIndexRef.current = controllerPerkSelectionIndex;
  const showOptionsMenuRef = useRef(showOptionsMenu);
  showOptionsMenuRef.current = showOptionsMenu;
  const showPerkInventoryMenuRef = useRef(showPerkInventoryMenu);
  useModalFocusScope({
    open: showOptionsMenu && !showNonCumOutcomeMenu,
    // While "Abandon this run?" is shown, only its two buttons are reachable.
    containerRef: confirmingGiveUp ? giveUpConfirmRef : optionsDialogRef,
    initialFocusSelector: '[data-controller-focus-id="game-options-inventory"]',
    // Opening the inventory / dev perks or giving up hands focus to the next screen.
    shouldRestoreFocus: () =>
      !showPerkInventoryMenuRef.current &&
      !showDevPerkMenuModalRef.current &&
      !showNonCumOutcomeMenuRef.current,
    // Closing Options opened from the board's own Options button returns input to the board
    // (the dock owns Space again) instead of re-arming the Options button.
    resolveRestoreTarget: (opener) =>
      opener.dataset.controllerFocusId === "game-options-open" ? containerRef.current : opener,
  });
  showPerkInventoryMenuRef.current = showPerkInventoryMenu;
  const showDevPerkMenuModalRef = useRef(showDevPerkMenuModal);
  showDevPerkMenuModalRef.current = showDevPerkMenuModal;
  const onHighscoreChangeRef = useRef(onHighscoreChange);
  onHighscoreChangeRef.current = onHighscoreChange;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const onRoundPlayedRef = useRef(onRoundPlayed);
  onRoundPlayedRef.current = onRoundPlayed;
  const shouldShowControllerPromptsRef = useRef(false);
  const canShowDevPerkMenu = showDevPerkMenu;
  const devPerkPool = useMemo(
    () =>
      getSinglePlayerPerkPool().filter((perk) => !state.config.pauseOverflow || !grantsSkip(perk)),
    [state.config.pauseOverflow]
  );
  const devAntiPerkPool = useMemo(() => getSinglePlayerAntiPerkPool(), []);

  const showHandyNotification = useCallback((message: string) => {
    if (handyNotificationTimerRef.current !== null) {
      window.clearTimeout(handyNotificationTimerRef.current);
    }
    setHandyNotification(message);
    handyNotificationTimerRef.current = window.setTimeout(() => {
      handyNotificationTimerRef.current = null;
      setHandyNotification(null);
    }, 2400);
  }, []);

  const overlayCumOutcome = overlayOwnsCumOutcome(state);
  const roundNames = useMemo(() => {
    const installed = new Map(installedRounds.map((round) => [round.id, round.name.trim()]));
    const names = new Map<string, string>();
    for (const field of state.config.board) {
      if (field.hiddenFromMap || field.kind !== "round" || !field.fixedRoundId) continue;
      const title = installed.get(field.fixedRoundId);
      if (title) names.set(field.id, title);
    }
    return names;
  }, [installedRounds, state.config.board]);
  const roundNamesRef = useRef(roundNames);
  roundNamesRef.current = roundNames;
  const tileDurationLabelByFieldId = useMemo(
    () => buildTileDurationLabelByFieldId(initialState.config.board, installedRounds),
    [initialState.config.board, installedRounds]
  );
  const overlayInstalledRounds = useMemo(() => {
    if (hydratedRoundsById.size === 0) return installedRounds;
    return installedRounds.map((round) => hydratedRoundsById.get(round.id) ?? round);
  }, [hydratedRoundsById, installedRounds]);
  const activeRoundHydrationIds = useMemo(() => {
    const activeRound = state.activeRound;
    if (!activeRound) return [];
    const activeIds =
      activeRound.playlistRoundIds && activeRound.playlistRoundIds.length > 0
        ? activeRound.playlistRoundIds
        : [activeRound.roundId];
    const intermediaryIds = installedRounds
      .filter((round) => round.type === "Interjection")
      .slice(0, 24)
      .map((round) => round.id);
    return [...new Set([...activeIds, ...intermediaryIds].filter(Boolean))];
  }, [installedRounds, state.activeRound]);

  useEffect(() => {
    if (activeRoundHydrationIds.length === 0) return;
    let cancelled = false;
    void getInstalledRoundPlaybackEntriesCached(activeRoundHydrationIds, false)
      .then((entries) => {
        if (cancelled || entries.length === 0) return;
        setHydratedRoundsById((previous) => {
          let changed = false;
          const next = new Map(previous);
          for (const entry of entries) {
            if (next.get(entry.id) !== entry) {
              next.set(entry.id, entry as InstalledRound);
              changed = true;
            }
          }
          return changed ? next : previous;
        });
      })
      .catch((error) => {
        console.warn("Failed to hydrate active round playback entries", error);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRoundHydrationIds]);

  useEffect(() => {
    const ids = installedRounds
      .filter((round) => round.type === "Interjection")
      .slice(0, 24)
      .map((round) => round.id);
    if (ids.length === 0) return;
    let cancelled = false;
    let idleCallbackId: number | null = null;
    let timeoutId: number | null = null;
    const hydrate = () => {
      void getInstalledRoundPlaybackEntriesCached(ids, false)
        .then((entries) => {
          if (cancelled || entries.length === 0) return;
          setHydratedRoundsById((previous) => {
            let changed = false;
            const next = new Map(previous);
            for (const entry of entries) {
              if (next.get(entry.id) !== entry) {
                next.set(entry.id, entry as InstalledRound);
                changed = true;
              }
            }
            return changed ? next : previous;
          });
        })
        .catch((error) => {
          console.warn("Failed to prefetch intermediary playback entries", error);
        });
    };
    if (typeof window.requestIdleCallback === "function") {
      idleCallbackId = window.requestIdleCallback(hydrate, { timeout: 1000 });
    } else {
      timeoutId = window.setTimeout(hydrate, 250);
    }
    return () => {
      cancelled = true;
      if (idleCallbackId !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleCallbackId);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [installedRounds]);

  // Report-finish routing. The video overlay shows its own outcome dialog for the final cum
  // round and for Cum Point (checkpoint) rounds; every other report opens the board's
  // confirmation. The overlay's `onRequestCum` callback opens the board confirmation
  // directly, so a report can never bounce between board and overlay.
  // During playback every report (mouse, C, controller) goes through the overlay first: it
  // stops the device at once and either shows its own outcome dialog or calls back into
  // openBoardFinishConfirmation. Without a video the board confirmation opens directly.
  const requestCumConfirmation = useCallback(() => {
    const current = stateRef.current;
    if (current.sessionPhase === "completed") return;
    // A board anti-perk sequence drives the device as well: the overlay stops it first.
    if (current.activeRound || deviceSequenceActiveRef.current || overlayOwnsCumOutcome(current)) {
      setCumRequestSignal((previous) => previous + 1);
    } else {
      reportedDuringRoundRef.current = false;
      setShowNonCumOutcomeMenu(true);
    }
  }, [stateRef]);
  const openBoardFinishConfirmation = useCallback(() => {
    if (stateRef.current.sessionPhase === "completed") return;
    // Remember the report came from a playing round: a confirm annotates that playback
    // even if the video ends meanwhile, and a cancel resumes device sync.
    reportedDuringRoundRef.current = Boolean(stateRef.current.activeRound);
    reportSuspendedDeviceRef.current =
      Boolean(stateRef.current.activeRound) || deviceSequenceActiveRef.current;
    setShowNonCumOutcomeMenu(true);
  }, [stateRef]);
  // Cancel / Esc / B on the board confirmation: dismiss, and resume device sync if the
  // report stopped it during playback.
  const cancelBoardFinishConfirmation = useCallback(() => {
    setShowNonCumOutcomeMenu(false);
    reportedDuringRoundRef.current = false;
    if (reportSuspendedDeviceRef.current) {
      reportSuspendedDeviceRef.current = false;
      setResumeAfterReportSignal((previous) => previous + 1);
    }
  }, []);

  const confirmCumPoint = useCallback(async () => {
    const current = stateRef.current;
    if (!current.pendingCumPointChoice || cumPointSavePending) return;
    if (!eligibleCumRounds(current, installedRounds).length) {
      setCumPointSaveError(t`No eligible cum rounds available.`);
      return;
    }
    setCumPointSavePending(true);
    setCumPointSaveError(null);
    try {
      const resumeState = { ...current, pendingCumPointChoice: null };
      const saved = (await onPrepareCumPoint?.(resumeState)) ?? false;
      if (!saved) {
        setCumPointSaveError(t`The checkpoint could not be saved. Keep playing or try again.`);
        return;
      }
      handleAcceptCumPoint();
    } catch (error) {
      console.warn("Failed to prepare Cum Point checkpoint", error);
      setCumPointSaveError(t`The checkpoint could not be saved. Keep playing or try again.`);
    } finally {
      setCumPointSavePending(false);
    }
  }, [cumPointSavePending, handleAcceptCumPoint, installedRounds, onPrepareCumPoint, stateRef, t]);

  useEffect(() => {
    if (state.pendingCumPointChoice && !onPrepareCumPoint) {
      handleDeclineCumPoint();
    }
  }, [handleDeclineCumPoint, onPrepareCumPoint, state.pendingCumPointChoice]);

  // Bumped only when "End run as a loss" is confirmed: the video overlay then records the
  // manual_loss outcome. Reporting and cancelling leaves no trace (mouse, C and controller
  // all go through this one confirm path).
  const [manualLossSignal, setManualLossSignal] = useState(0);
  const handleSelfReportedCum = useCallback(() => {
    if (reportedDuringRoundRef.current) setManualLossSignal((previous) => previous + 1);
    reportedDuringRoundRef.current = false;
    void forceStop().catch((err) => console.warn("Failed to stop Handy after cum report", err));
    onStateChangeRef.current?.({
      ...stateRef.current,
      sessionPhase: "completed",
      completionReason: "self_reported_cum",
    });
  }, [forceStop, stateRef]);

  const handleHandyManualToggle = useCallback(() => {
    void toggleManualStop().then((result) => {
      if (result === "stopped") {
        showHandyNotification(i18n._({ id: "game.handy.stopped", message: "TheHandy stopped." }));
        return;
      }
      if (result === "resumed") {
        showHandyNotification(i18n._({ id: "game.handy.resumed", message: "TheHandy resumed." }));
        return;
      }
      showHandyNotification(
        i18n._({ id: "game.handy.noDevice", message: "No connected TheHandy to toggle." })
      );
    });
  }, [showHandyNotification, toggleManualStop]);

  const handleHandyOffsetAdjust = useCallback(
    (deltaMs: number) => {
      void adjustOffset(deltaMs).then((nextOffsetMs) => {
        showHandyNotification(
          `${i18n._({ id: "game.handy.offset", message: "TheHandy offset" })}: ${nextOffsetMs >= 0 ? "+" : ""}${nextOffsetMs}ms`
        );
      });
    },
    [adjustOffset, showHandyNotification]
  );

  const handleHandyOffsetReset = useCallback(() => {
    const resetMsg = i18n._({ id: "game.handy.offsetReset", message: "TheHandy offset reset" });
    if (offsetMs === 0) {
      showHandyNotification(resetMsg);
      return;
    }
    void resetOffset().then(() => {
      showHandyNotification(resetMsg);
    });
  }, [offsetMs, resetOffset, showHandyNotification]);

  useEffect(() => {
    setControllerSupportEnabled(initialControllerSupportEnabled);
  }, [initialControllerSupportEnabled]);

  useEffect(() => {
    let mounted = true;
    void trpc.store.get
      .query({ key: MAP_ZOOM_STORE_KEY })
      .then((stored) => {
        if (!mounted) return;
        const parsed = typeof stored === "number" ? stored : Number(stored);
        if (Number.isFinite(parsed) && parsed >= MAP_ZOOM_MIN && parsed <= MAP_ZOOM_MAX) {
          setMapZoomMultiplier(parsed);
        }
      })
      .catch((error) => {
        console.warn("Failed to read map zoom from store", error);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    void trpc.store.get
      .query({ key: CONTROLLER_SUPPORT_ENABLED_KEY })
      .then((stored) => {
        if (!mounted) return;
        setControllerSupportEnabled(normalizeControllerSupportEnabled(stored));
      })
      .catch((error) => {
        console.warn("Failed to read controller support enabled in game scene", error);
      });

    const handleControllerSupportChanged = (event: Event) => {
      const nextValue =
        event instanceof CustomEvent ? normalizeControllerSupportEnabled(event.detail) : false;
      setControllerSupportEnabled(nextValue);
    };

    window.addEventListener(CONTROLLER_SUPPORT_ENABLED_EVENT, handleControllerSupportChanged);

    return () => {
      mounted = false;
      window.removeEventListener(CONTROLLER_SUPPORT_ENABLED_EVENT, handleControllerSupportChanged);
    };
  }, []);

  useEffect(() => {
    if (!externalNotification) return;
    showHandyNotification(externalNotification.message);
  }, [externalNotification, showHandyNotification]);

  const previousControlNotice = useRef(state.controlNotice);
  useEffect(() => {
    const notice = state.controlNotice;
    if (!notice || previousControlNotice.current === notice) return;
    previousControlNotice.current = notice;
    if (notice.kind === "converted") {
      showHandyNotification(
        notice.lost
          ? t`Skips earned: ${notice.count}. Extra pauses lost: ${notice.lost}.`
          : t`Pause overflow · Skips earned: ${notice.count}`
      );
    } else {
      showHandyNotification(
        notice.kind === "full"
          ? t`Pauses and skips are full. No charge added.`
          : t`Direct skip rewards are disabled by this playlist.`
      );
    }
  }, [state.controlNotice, showHandyNotification, t]);

  const updateHasConnectedGamepad = useEffectEvent(() => {
    const gamepads = navigator.getGamepads?.();
    if (!gamepads) {
      setHasConnectedGamepad(false);
      return;
    }
    setHasConnectedGamepad(gamepads.some((gp) => gp !== null));
  });

  useEffect(() => {
    if (!controllerSupportEnabled) {
      setHasConnectedGamepad(false);
      return;
    }

    updateHasConnectedGamepad();

    window.addEventListener("gamepadconnected", updateHasConnectedGamepad);
    window.addEventListener("gamepaddisconnected", updateHasConnectedGamepad);

    return () => {
      window.removeEventListener("gamepadconnected", updateHasConnectedGamepad);
      window.removeEventListener("gamepaddisconnected", updateHasConnectedGamepad);
    };
  }, [controllerSupportEnabled]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      nowMsRef.current = Date.now();
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (state.sessionPhase === "completed") {
      setCompletedElapsedSec(
        (prev) => prev ?? Math.max(0, Math.floor((Date.now() - sessionStartedAtMs) / 1000))
      );
      return;
    }
    setCompletedElapsedSec(null);
  }, [sessionStartedAtMs, state.sessionPhase]);

  useEffect(() => {
    onHighscoreChangeRef.current?.(state.highscore);
  }, [state.highscore]);

  useEffect(() => {
    if (!onStateChangeRef.current) return;
    if (state.sessionPhase !== "completed" || animPhase.kind === "idle") {
      onStateChangeRef.current(state);
    }
  }, [animPhase.kind, state]);

  useEffect(() => {
    setControllerPerkSelectionIndex(0);
  }, [state.pendingPerkSelection]);

  useEffect(() => {
    const options = state.pendingPathChoice?.options ?? [];
    if (options.length === 0) {
      setHighlightedPathEdgeId(null);
      return;
    }
    setHighlightedPathEdgeId((previous) =>
      previous && options.some((option) => option.edgeId === previous)
        ? previous
        : (options[0]?.edgeId ?? null)
    );
  }, [state.pendingPathChoice]);

  const pendingPathPreviewByEdgeId = useMemo(() => {
    const pending = state.pendingPathChoice;
    if (!pending) return {};
    const projection = buildBoardRenderProjection(state.config.board, state.config.runtimeGraph);
    const { centres } = buildTileLayout(projection.board, state.config.mapTextAnnotations);
    return Object.fromEntries(
      pending.options.map((option) => [
        option.edgeId,
        buildPendingPathPreviewSegments(state, option.edgeId, projection, centres),
      ])
    ) as Record<string, PathPreviewSegment[]>;
  }, [state]);
  const previewRef = useRef(pendingPathPreviewByEdgeId);
  previewRef.current = pendingPathPreviewByEdgeId;
  const [selectedInventoryItemId, setSelectedInventoryItemId] = useState<string | null>(null);
  const currentPlayer = state.players[state.currentPlayerIndex];
  const currentPlayerRef = useRef(currentPlayer);
  currentPlayerRef.current = currentPlayer;
  const currentPlayerInventory = useMemo(
    () => currentPlayer?.inventory ?? [],
    [currentPlayer?.inventory]
  );
  const currentPlayerActiveEffects = currentPlayer?.activePerkEffects ?? [];
  const previousInventoryRef = useRef<{
    playerId: string | null;
    itemIds: Set<string>;
  }>({
    playerId: currentPlayer?.id ?? null,
    itemIds: new Set(currentPlayerInventory.map((item) => item.itemId)),
  });

  useEffect(() => {
    if (currentPlayerInventory.length === 0) {
      setSelectedInventoryItemId(null);
      return;
    }
    setSelectedInventoryItemId((previous) =>
      previous && currentPlayerInventory.some((item) => item.itemId === previous)
        ? previous
        : (currentPlayerInventory[0]?.itemId ?? null)
    );
  }, [currentPlayerInventory]);

  useEffect(() => {
    const nextPlayerId = currentPlayer?.id ?? null;
    const nextItemIds = new Set(currentPlayerInventory.map((item) => item.itemId));
    const previousInventory = previousInventoryRef.current;

    if (previousInventory.playerId !== nextPlayerId) {
      previousInventoryRef.current = {
        playerId: nextPlayerId,
        itemIds: nextItemIds,
      };
      return;
    }

    const newlyAdded = currentPlayerInventory.filter(
      (item) => !previousInventory.itemIds.has(item.itemId)
    );
    if (newlyAdded.length > 0) {
      const latestItem = newlyAdded[0];
      if (latestItem) {
        showHandyNotification(
          `${i18n._({ id: "game.inventory.received", message: "Received" })} ${latestItem.kind === "antiPerk" ? i18n._({ id: "game.inventory.antiPerk", message: "anti-perk" }) : i18n._({ id: "game.inventory.perk", message: "perk" })}: ${latestItem.name}.`
        );
      }
    }

    previousInventoryRef.current = {
      playerId: nextPlayerId,
      itemIds: nextItemIds,
    };
  }, [currentPlayer?.id, currentPlayerInventory, showHandyNotification]);

  const canRollViaController =
    state.sessionPhase === "normal" &&
    animPhase.kind === "idle" &&
    !state.pendingPathChoice &&
    !state.pendingPerkSelection &&
    (!state.queuedRound || Boolean(state.queuedRound.skippable)) &&
    !state.activeRound;
  const canStartQueuedRoundViaController =
    animPhase.kind === "idle" &&
    Boolean(state.queuedRound) &&
    !state.pendingPerkSelection &&
    !state.activeRound;
  const canFinishRoundViaController = Boolean(state.activeRound) && animPhase.kind === "idle";
  // On skippable turns Roll Dice and Play are both offered. Left/Right (when no DOM control
  // is being navigated) or LB/RB (Q/E) move the dock focus; A/Space activates it.
  const bothDockActionsAvailable = canRollViaController && canStartQueuedRoundViaController;
  const [dockFocus, setDockFocus] = useState<"roll" | "start">("roll");
  const effectiveDockFocus = bothDockActionsAvailable ? dockFocus : "roll";
  const dockFocusRef = useRef(effectiveDockFocus);
  useEffect(() => {
    dockFocusRef.current = effectiveDockFocus;
  }, [effectiveDockFocus]);
  useEffect(() => {
    if (!bothDockActionsAvailable) setDockFocus("roll");
  }, [bothDockActionsAvailable]);
  const perkOptionCount = state.pendingPerkSelection?.options.length ?? 0;
  const shouldPrioritiseGameplayPrimaryAction =
    !showPerkInventoryMenu &&
    !showOptionsMenu &&
    !showDevPerkMenuModal &&
    !state.pendingPathChoice &&
    !state.pendingPerkSelection;
  const shouldShowControllerPrompts = controllerSupportEnabled && hasConnectedGamepad;
  shouldShowControllerPromptsRef.current = shouldShowControllerPrompts;
  // Who owns Space / Enter / A right now: the dock, or a navigated-to DOM control. Mirrors
  // isBoardOwningKeyboard() (used by the canvas every frame) for the React-rendered legend.
  const [inputOwner, setInputOwner] = useState<{ board: boolean; label: string | null }>({
    board: true,
    label: null,
  });
  useEffect(() => {
    let scheduled = false;
    const update = () => {
      scheduled = false;
      const board = isBoardOwningKeyboard(containerRef.current);
      const active = document.activeElement;
      const label =
        board || !(active instanceof HTMLElement)
          ? null
          : (active.getAttribute("aria-label") ?? active.textContent ?? "").trim() || null;
      setInputOwner((previous) =>
        previous.board === board && previous.label === label ? previous : { board, label }
      );
    };
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(update);
    };
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    window.addEventListener("pointerdown", schedule, true);
    window.addEventListener("keydown", schedule, true);
    update();
    return () => {
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      window.removeEventListener("pointerdown", schedule, true);
      window.removeEventListener("keydown", schedule, true);
    };
  }, []);
  const boardInputVisible =
    !lobbyPanel &&
    !showPerkInventoryMenu &&
    !showOptionsMenu &&
    !showDevPerkMenuModal &&
    !showNonCumOutcomeMenu &&
    !state.activeRound &&
    state.sessionPhase !== "completed" &&
    !state.pendingPathChoice &&
    !state.pendingPerkSelection;
  const controllerPrimaryHint =
    !lobbyPanel &&
    inputOwner.board &&
    !showPerkInventoryMenu &&
    !showOptionsMenu &&
    !showDevPerkMenuModal &&
    !state.pendingPathChoice &&
    !state.pendingPerkSelection
      ? canRollViaController && !(bothDockActionsAvailable && effectiveDockFocus === "start")
        ? t`Roll Dice`
        : canStartQueuedRoundViaController
          ? state.queuedRound?.skippable
            ? t`Play`
            : t`Start Video`
          : canFinishRoundViaController
            ? t`Finish Round`
            : null
      : null;
  const tryHandlePrimaryGameplayAction = () => {
    if (bothDockActionsAvailable && effectiveDockFocus === "start") {
      handleStartQueuedRoundRef.current();
      return true;
    }
    if (canRollViaController) {
      handleRollRef.current();
      return true;
    }
    if (canStartQueuedRoundViaController) {
      handleStartQueuedRoundRef.current();
      return true;
    }
    if (canFinishRoundViaController) {
      handleCompleteRoundRef.current();
      return true;
    }
    return false;
  };
  const tryHandlePerkSelectionControllerAction = (action: string) => {
    if (!state.pendingPerkSelection) return false;

    if (action === "LEFT") {
      setControllerPerkSelectionIndex((previous) =>
        Math.max(0, Math.min(perkOptionCount, previous - 1))
      );
      return true;
    }
    if (action === "RIGHT") {
      setControllerPerkSelectionIndex((previous) =>
        Math.max(0, Math.min(perkOptionCount, previous + 1))
      );
      return true;
    }
    if (action === "DOWN") {
      setControllerPerkSelectionIndex(perkOptionCount);
      return true;
    }
    if (action === "UP") {
      setControllerPerkSelectionIndex((previous) => (previous >= perkOptionCount ? 0 : previous));
      return true;
    }
    if (action === "ACTION_X") {
      handleSkipPerkRef.current();
      return true;
    }
    if (action === "ACTION_Y") {
      const selectedIndex = controllerPerkSelectionIndexRef.current;
      const perkId = state.pendingPerkSelection.options[selectedIndex]?.id;
      if (!perkId) return true;
      handleSelectPerkRef.current(perkId, { applyDirectly: applyPerkDirectlyRef.current });
      return true;
    }

    return false;
  };

  // In-game dialogs own controller/keyboard input while open. Their priority sits above
  // the round video overlay (90/120) so it cannot pull focus back or re-route Back/Esc.
  const topGameDialog = showNonCumOutcomeMenu ? "finish" : showOptionsMenu ? "options" : null;
  const closeTopGameDialogLayer = useCallback(() => {
    if (showNonCumOutcomeMenu) {
      cancelBoardFinishConfirmation();
      return true;
    }
    if (showOptionsMenu) {
      if (confirmingGiveUp) {
        setConfirmingGiveUp(false);
      } else {
        setShowOptionsMenu(false);
      }
      return true;
    }
    return false;
  }, [cancelBoardFinishConfirmation, confirmingGiveUp, showNonCumOutcomeMenu, showOptionsMenu]);
  useControllerSurface({
    id: "game-dialog",
    scopeRef:
      topGameDialog === "finish"
        ? nonCumOutcomeDialogRef
        : confirmingGiveUp
          ? giveUpConfirmRef
          : optionsDialogRef,
    priority: 200,
    enabled: topGameDialog !== null,
    initialFocusId:
      topGameDialog === "finish"
        ? "non-cum-outcome-close"
        : confirmingGiveUp
          ? "game-options-give-up-cancel"
          : "game-options-inventory",
    onBack: closeTopGameDialogLayer,
    // Swallow everything else so nothing underneath (board, video) reacts.
    onUnhandledAction: () => true,
  });

  useControllerSurface({
    id: "lobby-panel",
    enabled: Boolean(lobbyPanel),
    priority: 160,
    scopeRef: lobbyPanel?.scopeRef,
    onBack: () => {
      lobbyPanel?.dismiss();
      return true;
    },
    onUnhandledAction: (action) => {
      if (action === "ACTION_Y" && handyConnected && !state.activeRound && !handyManuallyStopped) {
        handleHandyManualToggle();
      }
      return true;
    },
  });

  useControllerSurface({
    id: "game-scene",
    enabled: !lobbyPanel,
    priority: 70,
    initialFocusId: showPerkInventoryMenu
      ? "game-inventory-close"
      : showOptionsMenu
        ? confirmingGiveUp
          ? "game-options-give-up-cancel"
          : "game-options-inventory"
        : showDevPerkMenuModal
          ? "game-dev-close"
          : state.pendingPathChoice?.options[0]
            ? `game-path-${state.pendingPathChoice.options[0].edgeId}`
            : !state.activeRound && state.sessionPhase !== "completed" && handyConnected
              ? "game-handy-toggle"
              : !state.activeRound && state.sessionPhase !== "completed"
                ? "game-options-open"
                : undefined,
    onBeforeDomAction: (action) => {
      if (tryHandlePerkSelectionControllerAction(action)) {
        return true;
      }
      if (!shouldPrioritiseGameplayPrimaryAction) {
        return false;
      }
      const restingFocus = isBoardOwningKeyboard(containerRef.current);
      // LB / RB (Q / E) always hand input back to the dock, even with a single action.
      if (
        (action === "LB" || action === "RB") &&
        !bothDockActionsAvailable &&
        (canRollViaController || canStartQueuedRoundViaController || canFinishRoundViaController)
      ) {
        containerRef.current?.focus({ preventScroll: true });
        return true;
      }
      if (
        bothDockActionsAvailable &&
        (action === "LB" ||
          action === "RB" ||
          ((action === "LEFT" || action === "RIGHT") && restingFocus))
      ) {
        // Left → Roll Dice, Right → Play; LB / RB (Q / E) toggle.
        setDockFocus((previous) =>
          action === "LEFT"
            ? "roll"
            : action === "RIGHT"
              ? "start"
              : previous === "roll"
                ? "start"
                : "roll"
        );
        // The dock selection becomes the activation target: move focus off any DOM control
        // (e.g. Cum) onto the board canvas so A / Space trigger the selected dock action.
        containerRef.current?.focus({ preventScroll: true });
        return true;
      }
      if (action !== "PRIMARY" || !restingFocus) {
        return false;
      }
      return tryHandlePrimaryGameplayAction();
    },
    onBack: () => {
      if (showNonCumOutcomeMenu) {
        cancelBoardFinishConfirmation();
        return true;
      }
      if (showDevPerkMenuModal) {
        setShowDevPerkMenuModal(false);
        return true;
      }
      if (showPerkInventoryMenu) {
        setShowPerkInventoryMenu(false);
        return true;
      }
      if (showOptionsMenu) {
        if (confirmingGiveUp) {
          setConfirmingGiveUp(false);
          return true;
        }
        setShowOptionsMenu(false);
        return true;
      }
      if (state.sessionPhase === "completed") {
        return false;
      }
      if (state.pendingPerkSelection) {
        return true;
      }
      setShowOptionsMenu(true);
      return true;
    },
    onUnhandledAction: (action) => {
      if (tryHandlePerkSelectionControllerAction(action)) {
        return true;
      }

      if (state.pendingPathChoice) {
        const options = state.pendingPathChoice.options;
        if (action === "ACTION_X" && options[0]) {
          handleSelectPathEdgeRef.current(options[0].edgeId);
          return true;
        }
        if (action === "ACTION_Y" && options[1]) {
          handleSelectPathEdgeRef.current(options[1].edgeId);
          return true;
        }
      }

      if (!showPerkInventoryMenu && !showOptionsMenu && !showDevPerkMenuModal) {
        if (action === "ACTION_X" && !state.activeRound && state.sessionPhase !== "completed") {
          if (onOpenInventory) onOpenInventory();
          else setShowPerkInventoryMenu(true);
          return true;
        }
        if (
          action === "ACTION_Y" &&
          !state.activeRound &&
          state.sessionPhase !== "completed" &&
          handyConnected
        ) {
          handleHandyManualToggle();
          return true;
        }
        if (action === "START") {
          setShowOptionsMenu(true);
          return true;
        }
      }

      if (state.activeRound?.phaseKind === "cum" || state.activeRound?.phaseKind === "cumPoint") {
        if (action === "ACTION_Y") {
          requestCumConfirmation();
          return true;
        }
      }

      if (action !== "PRIMARY") return false;
      // A navigated-to DOM control keeps A / Space even if the DOM layer skipped it.
      if (!isBoardOwningKeyboard(containerRef.current)) {
        const active = document.activeElement;
        if (active instanceof HTMLElement) active.click();
        return true;
      }
      return tryHandlePrimaryGameplayAction();
    },
  });
  // (D-pad / arrow navigation marks keyboard modality in ControllerProvider for every screen.)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      )
        return;
      if (event.repeat) return;
      // Haptics Controls (Ctrl+H) is open on top: it owns the keyboard, including Escape.
      if (document.body.dataset.hapticsControlsOpen === "true") return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "w") {
        event.preventDefault();
        handleHandyManualToggle();
        return;
      }
      if (lobbyPanel) {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          lobbyPanel.dismiss();
        }
        return;
      }
      if (getAnimPhase()?.kind === "finalRoundChoice") return;
      // While Options or a confirmation is open, only Escape (and the Ctrl+W safety stop
      // above) reach the game; gameplay and device shortcuts are paused.
      if (
        event.key !== "Escape" &&
        (showOptionsMenuRef.current || showNonCumOutcomeMenuRef.current)
      ) {
        return;
      }
      if (event.code === "BracketLeft") {
        event.preventDefault();
        handleHandyOffsetAdjust(
          event.shiftKey ? -THEHANDY_OFFSET_FINE_STEP_MS : -THEHANDY_OFFSET_STEP_MS
        );
        return;
      }
      if (event.code === "BracketRight") {
        event.preventDefault();
        handleHandyOffsetAdjust(
          event.shiftKey ? THEHANDY_OFFSET_FINE_STEP_MS : THEHANDY_OFFSET_STEP_MS
        );
        return;
      }
      if (event.code === "Backslash") {
        event.preventDefault();
        handleHandyOffsetReset();
        return;
      }
      if (event.key === "Escape") {
        // The ControllerProvider maps Escape to SECONDARY and already ran this surface's
        // onBack (and preventDefault). Browsers flush React's sync update between window
        // listeners, so handling it again here would see the freshly opened menu and
        // immediately close it. Only handle Escape when nothing else did.
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (showNonCumOutcomeMenuRef.current) {
          cancelBoardFinishConfirmation();
          return;
        }
        if (showOptionsMenuRef.current) {
          if (confirmingGiveUpRef.current) {
            setConfirmingGiveUp(false);
          } else {
            setShowOptionsMenu(false);
          }
          return;
        }
        if (showDevPerkMenuModalRef.current) {
          setShowDevPerkMenuModal(false);
          return;
        }
        if (showPerkInventoryMenuRef.current) {
          setShowPerkInventoryMenu(false);
          return;
        }
        setShowOptionsMenu(true);
        return;
      }
      if (["1", "2", "3"].includes(event.key)) {
        const index = parseInt(event.key, 10) - 1;
        const pending = stateRef.current.pendingPerkSelection;
        if (pending && pending.options[index]) {
          event.preventDefault();
          handleSelectPerkRef.current(pending.options[index].id, {
            applyDirectly: applyPerkDirectlyRef.current,
          });
          return;
        }
      }
      const pending = stateRef.current.pendingPerkSelection;
      if (pending) {
        const optionCount = pending.options.length;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          setControllerPerkSelectionIndex((previous) =>
            Math.max(0, Math.min(optionCount, previous - 1))
          );
          return;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          setControllerPerkSelectionIndex((previous) =>
            Math.max(0, Math.min(optionCount, previous + 1))
          );
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setControllerPerkSelectionIndex(optionCount);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setControllerPerkSelectionIndex((previous) => (previous >= optionCount ? 0 : previous));
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          const selectedIndex = controllerPerkSelectionIndexRef.current;
          const perkId = pending.options[selectedIndex]?.id;
          if (!perkId) {
            handleSkipPerkRef.current();
            return;
          }
          handleSelectPerkRef.current(perkId, {
            applyDirectly: applyPerkDirectlyRef.current,
          });
          return;
        }
      }
      if (event.key.toLowerCase() !== "c") return;
      event.preventDefault();
      // While the confirmation is open, C does nothing: ending the run needs an explicit click.
      if (!showNonCumOutcomeMenuRef.current && !showOptionsMenuRef.current) {
        requestCumConfirmation();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    getAnimPhase,
    lobbyPanel,
    cancelBoardFinishConfirmation,
    handleHandyManualToggle,
    handleHandyOffsetAdjust,
    handleHandyOffsetReset,
    requestCumConfirmation,
    stateRef,
  ]);

  useEffect(() => {
    return () => {
      if (handyNotificationTimerRef.current !== null) {
        window.clearTimeout(handyNotificationTimerRef.current);
      }
    };
  }, []);

  const handledExternalAntiPerkEventRef = useRef<string | null>(null);
  useEffect(() => {
    if (!externalAntiPerkEvent) return;
    if (handledExternalAntiPerkEventRef.current === externalAntiPerkEvent.eventId) return;
    handledExternalAntiPerkEventRef.current = externalAntiPerkEvent.eventId;
    handleApplyExternalPerkRef.current({
      targetPlayerId: externalAntiPerkEvent.targetPlayerId,
      perkId: externalAntiPerkEvent.perkId,
      sourceLabel: externalAntiPerkEvent.sourcePlayerName,
    });
    onExternalAntiPerkEventHandled?.(externalAntiPerkEvent.eventId);
  }, [externalAntiPerkEvent, onExternalAntiPerkEventHandled]);

  const handledMoneyAdjustmentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!externalMoneyAdjustment) return;
    if (handledMoneyAdjustmentRef.current === externalMoneyAdjustment.adjustmentId) return;
    handledMoneyAdjustmentRef.current = externalMoneyAdjustment.adjustmentId;
    handleAdjustPlayerMoneyRef.current({
      playerId: externalMoneyAdjustment.playerId,
      delta: externalMoneyAdjustment.delta,
      reason: externalMoneyAdjustment.reason,
    });
    onExternalMoneyAdjustmentHandled?.(externalMoneyAdjustment.adjustmentId);
  }, [externalMoneyAdjustment, onExternalMoneyAdjustmentHandled]);

  const handledInventoryActionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!externalInventoryAction) return;
    if (handledInventoryActionRef.current === externalInventoryAction.actionId) return;
    handledInventoryActionRef.current = externalInventoryAction.actionId;

    if (externalInventoryAction.type === "applySelf") {
      handleApplyInventoryItemToSelfRef.current({
        playerId: externalInventoryAction.playerId,
        itemId: externalInventoryAction.itemId,
      });
    } else {
      handleConsumeInventoryItemRef.current({
        playerId: externalInventoryAction.playerId,
        itemId: externalInventoryAction.itemId,
        reason: externalInventoryAction.reason,
      });
    }
    onExternalInventoryActionHandled?.(externalInventoryAction.actionId);
  }, [externalInventoryAction, onExternalInventoryActionHandled]);

  const lastRecordedRoundRef = useRef<string | null>(null);
  useEffect(() => {
    const activeRound = state.activeRound;
    if (!activeRound) return;
    const key = `${activeRound.roundId}:${activeRound.nodeId}:${activeRound.poolId ?? ""}`;
    if (lastRecordedRoundRef.current === key) return;
    lastRecordedRoundRef.current = key;
    onRoundPlayedRef.current?.({
      roundId: activeRound.roundId,
      nodeId: activeRound.nodeId,
      poolId: activeRound.poolId,
    });
  }, [state.activeRound]);

  const pixiLayoutKey = buildPixiLayoutKey(state);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // ── Responsive sizing ────────────────────────────────────────────────
    // Read the *actual* container size, fallback to window
    let W = container.clientWidth || window.innerWidth;
    let H = container.clientHeight || window.innerHeight;

    const app = new Application();
    let rafId = 0;
    let ro: ResizeObserver;
    let disposed = false;
    let destroyed = false;
    let initialized = false;
    let removeVisibilityListener: () => void = () => {};
    let surface: BoardSurface | undefined;
    let activeSkin: BoardSkin = "flat";
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const destroyApp = () => {
      if (destroyed) return;
      destroyed = true;
      surface?.destroy();
      surface = undefined;
      if (appRef.current === app) {
        appRef.current = null;
      }
      if (!initialized) return;
      try {
        app.destroy(true, { children: true });
      } catch (error) {
        console.warn("Failed to destroy Pixi game scene", error);
      }
    };

    // Board scale: intentionally keep a minimum zoom so long campaigns don't look crowded.
    const MIN_BOARD_ZOOM = 0.68;
    const MAX_BOARD_ZOOM = 2.1;
    const ZOOM_BIAS = 1.2;
    const CAMERA_MARGIN_X = 36;
    // Below this width the HUD panel would sit over the board: the camera keeps the board
    // (and the token it follows) in the area left of the HUD.
    const HUD_CAMERA_RESERVE_BREAKPOINT = 1200;
    const cameraRightReserve = (viewportW: number) =>
      surface || viewportW < HUD_CAMERA_RESERVE_BREAKPOINT
        ? HUD_W + HUD_MARGIN + 12
        : CAMERA_MARGIN_X;
    const followCentreX = (viewportW: number) =>
      (viewportW + CAMERA_MARGIN_X - cameraRightReserve(viewportW)) / 2;
    const CAMERA_MARGIN_Y = 52;
    // Height of the bottom action dock (Roll Dice / auto-roll pill / Options) plus a gap:
    // the camera never parks tiles underneath it. Updated every frame by
    // layoutBottomDock() (the dock grows when it stacks or rises in narrow windows).
    let cameraBottomInset = 88;
    // Vertical centre of the visible area between the top margin and the dock.
    const followCentreY = (viewportH: number) =>
      (viewportH + CAMERA_MARGIN_Y - cameraBottomInset) / 2;
    const boardProjection = buildBoardRenderProjection(
      stateRef.current.config.board,
      stateRef.current.config.runtimeGraph
    );
    const boardLayout = buildTileLayout(
      boardProjection.board,
      stateRef.current.config.mapTextAnnotations ?? []
    );
    const roadPalette = resolveRoadPalette(stateRef.current.config.mapStyle?.roadPalette);
    const uiPalette = resolveUiPalette(roadPalette);
    const rawBoardW = boardLayout.width;
    const rawBoardH = boardLayout.height;
    const availW = W - 60; // only edge padding — board uses full width
    const availH = H - 80; // leave room for roll button at bottom
    let boardScale = clampNum(
      Math.min(availW / rawBoardW, availH / rawBoardH, MAX_BOARD_ZOOM) * ZOOM_BIAS,
      MIN_BOARD_ZOOM,
      MAX_BOARD_ZOOM
    );

    (async () => {
      try {
        await app.init({
          backgroundAlpha: 0,
          antialias: true,
          width: W,
          height: H,
          resolution: Math.min(window.devicePixelRatio ?? 1, 1.5),
          autoDensity: true,
          skipExtensionImports: true,
          // The board's own frame loop renders once per frame after updating the scene (and
          // skips rendering while the round video covers the board). Pixi's ticker would
          // render a second time per frame from its own requestAnimationFrame.
          autoStart: false,
        });

        initialized = true;
        if (disposed || !containerRef.current) {
          destroyApp();
          return;
        }
        appRef.current = app;
        app.canvas.style.position = "relative";
        app.canvas.style.display = "block";
        app.canvas.style.width = "100%";
        app.canvas.style.height = "100%";
        containerRef.current.appendChild(app.canvas);

        const stage = app.stage;

        // ── Layer stack ────────────────────────────────────────────────────────

        // 1. Background (stars + nebula). Built once; the frame loop only moves and fades it.
        const animatedBackground = createConstellationBackground(W, H);
        stage.addChild(animatedBackground.container);

        const starField = createTwinklingStars(generateStars(W, H, 120));
        stage.addChild(starField.container);

        // Static sparkle stripe overlay (drawn once)
        const gridG = new Graphics();
        gridG.interactiveChildren = false;
        drawGrid(gridG, W, H);
        stage.addChild(gridG);

        const tileOrigins = boardLayout.origins;
        const tileDimensionsByIndex = boardLayout.dimensions;
        const tileCentres = boardLayout.centres;
        const displayIndexFromNodeId = (nodeId: string | null | undefined): number =>
          nodeId ? (boardProjection.nodeIndexById[nodeId] ?? -1) : -1;
        const displayIndexFromRawIndex = (rawIndex: number): number => {
          const rawField = stateRef.current.config.board[rawIndex];
          if (!rawField) return -1;
          return displayIndexFromNodeId(boardProjection.displayNodeIdByNodeId[rawField.id]);
        };
        const validatedRuntimeEdges = boardProjection.edges.flatMap((edge) => {
          const fromIndex = boardProjection.nodeIndexById[edge.fromNodeId];
          const toIndex = boardProjection.nodeIndexById[edge.toNodeId];
          if (
            typeof fromIndex !== "number" ||
            typeof toIndex !== "number" ||
            fromIndex < 0 ||
            fromIndex >= boardProjection.board.length ||
            toIndex < 0 ||
            toIndex >= boardProjection.board.length
          ) {
            return [];
          }
          return [
            {
              edgeId: edge.edgeId,
              gateCost: edge.gateCost,
              fromRadius: tileDimensionsByIndex[fromIndex]!.width / 2,
              toRadius: tileDimensionsByIndex[toIndex]!.width / 2,
              from: tileCentres[fromIndex]!,
              to: tileCentres[toIndex]!,
            },
          ];
        });

        // Board area — centred in the full viewport, scaled up
        const effectiveScale = () => boardScale * mapZoomMultiplierRef.current;
        const scaledBoardW = rawBoardW * effectiveScale();
        const scaledBoardH = rawBoardH * effectiveScale();
        // True centre: leave 30px margin on each side for the HUD floating overlay
        const boardOffsetX = (W - scaledBoardW) / 2;
        const boardOffsetY = (H - 80 - scaledBoardH) / 2 + 20;

        const boardContainer = new Container();
        // The camera moves, scales and rotates the whole board every frame. As a render group
        // that transform is applied on the GPU instead of re-transforming every tile, label
        // and road on the CPU each frame.
        boardContainer.isRenderGroup = true;
        boardContainer.x = boardOffsetX;
        boardContainer.y = boardOffsetY;
        boardContainer.scale.set(effectiveScale());
        stage.addChild(boardContainer);

        // ── Camera state (smooth follow) ────────────────────────────────
        // Camera target = screen centre minus player tile centre * scale.
        // Updated every frame with a lerp factor for cinematic smoothness.
        const initPlayerPos =
          stateRef.current.players[stateRef.current.currentPlayerIndex]?.position ?? 0;
        const initTile = tileCentre(
          boardLayout,
          Math.max(0, displayIndexFromRawIndex(initPlayerPos))
        );
        let camX = clampBoardOffset(
          W,
          rawBoardW * effectiveScale(),
          followCentreX(W) - initTile.x * effectiveScale(),
          CAMERA_MARGIN_X,
          cameraRightReserve(W)
        );
        let camY = clampBoardOffset(
          H,
          rawBoardH * effectiveScale(),
          followCentreY(H) - initTile.y * effectiveScale(),
          CAMERA_MARGIN_Y,
          cameraBottomInset
        );
        boardContainer.x = camX;
        boardContainer.y = camY;

        // ── ResizeObserver — keep canvas size matching viewport ────────────
        ro = new ResizeObserver(() => {
          if (!containerRef.current || !appRef.current) return;
          W = containerRef.current.clientWidth || window.innerWidth;
          H = containerRef.current.clientHeight || window.innerHeight;
          appRef.current.renderer.resize(W, H);
          gridG.clear();
          drawGrid(gridG, W, H);
          animatedBackground.resize(W, H);
          const newAvailW = W - 60;
          const newAvailH = H - 80;
          boardScale = clampNum(
            Math.min(newAvailW / rawBoardW, newAvailH / rawBoardH, MAX_BOARD_ZOOM) * ZOOM_BIAS,
            MIN_BOARD_ZOOM,
            MAX_BOARD_ZOOM
          );
          boardContainer.scale.set(effectiveScale());
          const scaledWidth = rawBoardW * effectiveScale();
          const scaledHeight = rawBoardH * effectiveScale();
          camX = clampBoardOffset(W, scaledWidth, camX, CAMERA_MARGIN_X, cameraRightReserve(W));
          camY = clampBoardOffset(H, scaledHeight, camY, CAMERA_MARGIN_Y, cameraBottomInset);
          boardContainer.x = camX;
          boardContainer.y = camY;
        });
        ro.observe(container);

        const connG = new Graphics();
        connG.interactiveChildren = false;
        boardContainer.addChild(connG);

        // Path-choice route previews (only drawn while a route choice is pending).
        const connFxG = new Graphics();
        connFxG.interactiveChildren = false;
        boardContainer.addChild(createIsolatedLayer(connFxG));
        const connFx = new ClearableGraphics(connFxG);

        // Route highlights sit under the moving lights. Gate frames occlude both.
        const connectorFlow = createConnectorFlow(validatedRuntimeEdges, [
          roadPalette.railA,
          roadPalette.railB,
        ]);
        boardContainer.addChild(connectorFlow.container);
        const gateG = new Graphics();
        gateG.interactiveChildren = false;
        boardContainer.addChild(gateG);
        const gateLights = createIsolatedLayer();
        gateLights.interactiveChildren = false;
        boardContainer.addChild(gateLights);
        const gates = validatedRuntimeEdges.flatMap(({ from, to, gateCost }) => {
          if (gateCost <= 0 || Math.hypot(to.x - from.x, to.y - from.y) < 1) return [];
          const x = (from.x + to.x) / 2,
            y = (from.y + to.y) / 2;
          const update = createGateLights(gateLights, x, y, roadPalette.gate);
          update(0, 0);
          return [{ from, to, x, y, update }];
        });
        let gatesStill = true;

        const tileG = new Graphics();
        tileG.interactiveChildren = false;
        boardContainer.addChild(tileG);

        const tileFxG = new Graphics();
        tileFxG.interactiveChildren = false;
        boardContainer.addChild(createIsolatedLayer(tileFxG));
        const tileFx = new ClearableGraphics(tileFxG);

        const boardSweep = createBoardSweep(rawBoardW, rawBoardH);
        boardContainer.addChild(boardSweep.graphics);

        // Text labels for tiles
        const textContainer = createIsolatedLayer();
        boardContainer.addChild(textContainer);
        // Tile titles get their own layer above the player token (added after tokenG).
        const tileTitleContainer = createIsolatedLayer();
        tileTitleContainer.interactiveChildren = false;

        type LabelSet = {
          name: Text;
          kind: Text;
          duration: Text;
          durationBg: Graphics;
          hasDuration: boolean;
          tileW: number;
          fullName: string;
          isRound: boolean;
          titleWidth: number;
          titleHeight: number;
          below: boolean;
          compactName: string | null;
        };
        const emblems = createIsolatedLayer();
        emblems.interactiveChildren = false;
        emblems.visible = false;
        boardContainer.addChild(emblems);
        const routePins = new Container();
        routePins.interactiveChildren = false;
        const labelMap = new Map<string, LabelSet>();
        const tileLabels: Array<LabelSet & { emblem: Text }> = [];
        let paintedRoundNames = roundNames;
        let appliedTileLabelScale = -1;
        const applyTileLabelZoom = (boardZoom: number) => {
          if (Math.abs(boardZoom - appliedTileLabelScale) < 0.01) return;
          appliedTileLabelScale = boardZoom;
          const desired = clampNum(
            TILE_TITLE_MIN_SCREEN_PX / (TILE_TITLE_FONT_PX * Math.max(0.05, boardZoom)),
            1,
            TILE_TITLE_MAX_SCALE
          );
          const showSecondary = 8 * boardZoom >= TILE_SECONDARY_MIN_SCREEN_PX;
          gateCostLabelMap.forEach((label) => {
            label.scale.set(clampNum(1.12 / boardZoom, 1, 1.9));
            label.visible = boardZoom > 0.26;
          });
          labelMap.forEach((pair) => {
            const avail = surface
              ? pair.titleWidth
              : Math.max(24, pair.tileW - TILE_TITLE_SIDE_INSET * 2);
            // Only hide names below the smallest zoom the legacy controls allow.
            pair.name.visible = boardZoom >= MIN_BOARD_ZOOM * MAP_ZOOM_MIN;
            pair.kind.scale.set(surface ? Math.min(1.55, pair.tileW / 66) : 1);
            pair.name.scale.set(1);
            pair.name.text = pair.fullName;
            const naturalW = Math.max(1, pair.name.width);
            const lineH = Math.max(1, pair.name.height);
            const cap = surface ? desired : Math.min(desired, TILE_TITLE_MAX_H / lineH);
            const minScale = surface
              ? Math.min(cap, Math.max(0.9, cap * 0.8))
              : Math.min(cap, TILE_TITLE_MIN_SCALE);
            let scale = Math.min(cap, avail / naturalW);
            const widthOf = (text: string) => {
              pair.name.text = text;
              return pair.name.width;
            };
            // A compact label ("Safe 25") wins when the full title would render much smaller.
            const compact = pair.compactName;
            if (compact && scale < cap * 0.8) {
              const compactScale = Math.min(cap, avail / Math.max(1, widthOf(compact)));
              if (compactScale > scale * 1.25 && compactScale >= minScale) {
                scale = compactScale;
              } else {
                pair.name.text = pair.fullName;
              }
            }
            if (surface && pair.isRound && scale < minScale && boardZoom >= 0.6) {
              // Wrap above the platform rather than shrinking long round names into the icon.
              const words = pair.fullName.split(/\s+/);
              if (words.length > 1) {
                let split = 1,
                  length = words[0]!.length;
                for (let i = 1; i < words.length - 1; i++) {
                  const next = length + 1 + words[i]!.length;
                  if (
                    Math.abs(next - pair.fullName.length / 2) >=
                    Math.abs(length - pair.fullName.length / 2)
                  )
                    break;
                  length = next;
                  split = i + 1;
                }
                const fit = (line: string) =>
                  fitTileTitleWithEllipsis(line, avail / minScale, widthOf);
                pair.name.text =
                  fit(words.slice(0, split).join(" ")) + "\n" + fit(words.slice(split).join(" "));
                scale = Math.min(cap, avail / Math.max(1, pair.name.width));
              }
            }
            if (scale < minScale - 0.001) {
              // Still too long for one legible line: ellipsis in the middle that always keeps
              // a trailing number ("Very Lo… 25").
              scale = minScale;
              pair.name.text = fitTileTitleWithEllipsis(pair.fullName, avail / scale, widthOf);
            }
            pair.name.scale.set(scale);
            pair.titleHeight = pair.name.height;
            pair.kind.visible = showSecondary && pair.kind.text.length > 0;
            pair.duration.visible = showSecondary && pair.hasDuration;
            pair.durationBg.visible = pair.duration.visible;
          });
        };
        const gateCostLabelMap = new Map<string, Text>();

        const brd = boardProjection.board;
        const mapTextAnnotations = stateRef.current.config.mapTextAnnotations ?? [];
        const glyphs: Record<BoardField["kind"], string> = {
          start: "▶",
          path: "•",
          end: "★",
          safePoint: "✚",
          event: "ϟ",
          round: "▷",
          randomRound: "?",
          perk: "◆",
          campfire: "♨",
          catapult: "↑",
        };
        brd.forEach((field, index) => {
          const color = ensureReadableOnDark(resolveTileColours(field).accent);
          const glyph = field.styleHint?.icon?.trim() || glyphs[field.kind];
          const emblem = new Text({
            text: glyph,
            style: new TextStyle({
              fontFamily: "Inter, sans-serif",
              fontSize: 28,
              fontWeight: "900",
              fill: color,
              stroke: { color: 0x101329, width: 2 },
              dropShadow: { color, blur: 7, distance: 0, alpha: 0.6 },
            }),
          });
          emblem.anchor.set(0.5, 0.5);
          const centre = tileCentres[index]!;
          emblem.position.set(centre.x, centre.y - 2);
          emblem.scale.set(getNodeScale(field) * Math.min(1, 36 / Math.max(1, emblem.width)));
          emblems.addChild(emblem);
          const fullName = roundNames.get(field.id) ?? field.name;
          const nameT = new Text({
            text: fullName,
            resolution: 2,
            style: new TextStyle({
              fontFamily: "Inter,sans-serif",
              fontSize: TILE_TITLE_FONT_PX,
              lineHeight: 17,
              fill: 0xffffff,
              fontWeight: "800",
              // Dark outline keeps the title legible where it overlaps the token glow.
              stroke: { color: 0x050a1d, width: 5, join: "round" },
              align: "center",
            }),
          });
          nameT.anchor.set(0.5, 0);
          nameT.interactiveChildren = false;

          const KIND_MAP: Record<string, string> = {
            start: i18n._({ id: "gameboard.kind.start", message: "START" }),
            // Plain path tiles need no kind label.
            path: "",
            event: `★ ${i18n._({ id: "gameboard.kind.event", message: "EVENT★" }).replace(/\s*★\s*/g, "")}`,
            perk: i18n._({ id: "gameboard.kind.perk", message: "✦ PERK" }),
            catapult: i18n._({ id: "gameboard.kind.catapult", message: "CATAPULT" }),
            campfire: i18n._({ id: "gameboard.kind.campfire", message: "CAMPFIRE" }),
            safePoint: i18n._({ id: "gameboard.kind.safePoint", message: "SAFE POINT" }),
            end: i18n._({ id: "gameboard.kind.end", message: "FINISH" }),
            round: i18n._({ id: "gameboard.kind.round", message: "ROUND" }),
            randomRound: i18n._({ id: "gameboard.kind.randomRound", message: "RANDOM" }),
          };
          const kindT = new Text({
            // Never show a raw internal kind id on the board.
            text: KIND_MAP[field.kind] ?? "",
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: 8,
              fill: 0x8da5d5,
              stroke: { color: 0x101329, width: 3, join: "round" },
              fontWeight: "700",
            }),
          });
          kindT.anchor.set(0.5, 0.5);
          kindT.alpha = 0.92;
          kindT.interactiveChildren = false;

          const durationLabel = tileDurationLabelByFieldId.get(field.id) ?? "";
          const durationT = new Text({
            text: durationLabel,
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: 8.5,
              fill: 0xf3f8ff,
              fontWeight: "700",
              letterSpacing: 0.4,
              stroke: { color: 0x041225, width: 3, join: "round" },
            }),
          });
          durationT.anchor.set(0.5, 0.5);
          durationT.alpha = durationLabel.length > 0 ? 0.98 : 0;
          durationT.visible = durationLabel.length > 0;
          durationT.interactiveChildren = false;

          const durationBg = new Graphics();
          durationBg.visible = durationLabel.length > 0;
          durationBg.interactiveChildren = false;

          tileTitleContainer.addChild(nameT);
          textContainer.addChild(durationBg);
          textContainer.addChild(durationT);
          textContainer.addChild(kindT);
          const labels = {
            emblem,
            name: nameT,
            kind: kindT,
            duration: durationT,
            durationBg,
            hasDuration: durationLabel.length > 0,
            tileW: TILE_W,
            fullName,
            isRound: field.kind === "round" || field.kind === "randomRound",
            titleWidth: 178,
            titleHeight: 0,
            below: false,
            compactName: buildCompactTileTitle(field),
          };
          labelMap.set(field.id, labels);
          tileLabels.push(labels);
        });

        // Give long titles the gap between platforms, without running into nearby names.
        const rows = new Map<number, Array<{ x: number; index: number }>>();
        tileCentres.forEach(({ x, y }, index) => {
          const row = Math.floor(y / 65);
          for (const key of [row, row + 1]) {
            const entries = rows.get(key) ?? [];
            entries.push({ x, index });
            rows.set(key, entries);
          }
        });
        for (const entries of rows.values()) {
          entries.sort((a, b) => a.x - b.x);
          for (let i = 1; i < entries.length; i++) {
            const a = entries[i - 1]!,
              b = entries[i]!;
            const width = Math.max(48, b.x - a.x - 8);
            for (const index of [a.index, b.index]) {
              const labels = tileLabels[index]!;
              labels.titleWidth = Math.min(labels.titleWidth, width);
            }
          }
        }

        validatedRuntimeEdges.forEach((edge) => {
          if (edge.gateCost <= 0) return;
          const costLabel = new Text({
            text: `$${edge.gateCost}`,
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: 11,
              fill: 0xfff3cf,
              fontWeight: "800",
              letterSpacing: 0.6,
              stroke: { color: 0x130816, width: 4, join: "round" },
              dropShadow: { color: 0xff76b1, alpha: 0.36, blur: 8, distance: 0 },
            }),
          });
          costLabel.anchor.set(0.5, 0.5);
          costLabel.interactiveChildren = false;
          textContainer.addChild(costLabel);
          gateCostLabelMap.set(edge.edgeId, costLabel);
        });

        const mapTextAnnotationLabelMap = new Map<string, Text>();
        mapTextAnnotations.forEach((annotation) => {
          const fill = parseHexColorToNumber(annotation.styleHint.color) ?? 0xf8fafc;
          const annotationText = new Text({
            text: annotation.text,
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: annotation.styleHint.size ?? 18,
              fill,
              fontWeight: "800",
              whiteSpace: "pre-line",
              stroke: { color: 0x000000, width: 5, join: "round" },
              dropShadow: { color: 0x000000, alpha: 0.5, blur: 5, distance: 0 },
            }),
          });
          annotationText.interactiveChildren = false;
          textContainer.addChild(annotationText);
          mapTextAnnotationLabelMap.set(annotation.id, annotationText);
        });

        // Static board geometry and labels are drawn once.
        const drawStaticBoard = () => {
          connG.clear();
          gateG.clear();
          validatedRuntimeEdges.forEach((edge) => {
            drawNeonRoadConnector(
              connG,
              edge.from.x,
              edge.from.y,
              edge.to.x,
              edge.to.y,
              0,
              roadPalette
            );
            const pair = gateCostLabelMap.get(edge.edgeId);
            if (edge.gateCost > 0) {
              const gateAnchor = drawRoadGate(
                gateG,
                edge.from.x,
                edge.from.y,
                edge.to.x,
                edge.to.y,
                roadPalette
              );
              if (pair && gateAnchor) {
                pair.x = gateAnchor.x + gateAnchor.normalX * 34;
                pair.y = gateAnchor.y + gateAnchor.normalY * 34 - 8;
                pair.visible = true;
              }
            } else if (pair) {
              pair.visible = false;
            }
          });

          tileG.clear();
          brd.forEach((f: BoardField, i: number) => {
            const { x, y } = tileOrigins[i]!;
            const { width, height } = tileDimensionsByIndex[i] ?? { width: TILE_W, height: TILE_H };
            const tileColours = resolveTileColours(f);
            drawTile(tileG, x, y, width, height, f, false, false, 0);

            const pair = labelMap.get(f.id);
            if (!pair) return;
            pair.tileW = width;
            pair.name.x = x + width / 2;
            pair.name.y = y + TILE_TITLE_TOP;
            pair.duration.x = x + width / 2;
            pair.duration.y = y + height - 31;
            pair.kind.style.fill = tileColours.accent;
            pair.kind.x = x + width / 2;
            pair.kind.y = y + height - 17;

            pair.durationBg.clear();
            if (pair.hasDuration) {
              const badgeWidth = Math.max(30, Math.ceil(pair.duration.width + 16));
              const badgeHeight = 15;
              pair.durationBg.roundRect(
                pair.duration.x - badgeWidth / 2,
                pair.duration.y - badgeHeight / 2,
                badgeWidth,
                badgeHeight,
                7
              );
              pair.durationBg.fill({ color: 0x08182d, alpha: 0.9 });
              pair.durationBg.stroke({ color: 0x8ab6ff, alpha: 0.45, width: 1 });
            }
          });
          // Tile widths may have changed: re-apply the zoom-dependent title scaling.
          appliedTileLabelScale = -1;

          mapTextAnnotations.forEach((annotation) => {
            const label = mapTextAnnotationLabelMap.get(annotation.id);
            const origin = boardLayout.textAnnotationOriginsById[annotation.id];
            if (!label || !origin) return;
            label.x = origin.x;
            label.y = origin.y;
            label.visible = true;
          });
        };
        drawStaticBoard();

        // Cull text in padded strips so camera motion doesn't rebuild text batches every frame.
        // Leave the tile hit areas alone: their visibility belongs to the input system.
        let previousBounds: number[] | undefined;
        function cullLabels(x: number, y: number, scale: number) {
          if (tileLabels.length < 80) return;
          const left = -x / scale,
            right = (W - x) / scale;
          const top = -y / scale,
            bottom = (H - y) / scale;
          if (
            previousBounds &&
            Math.abs(left - previousBounds[0]!) < 100 &&
            Math.abs(right - previousBounds[1]!) < 100 &&
            Math.abs(top - previousBounds[2]!) < 100 &&
            Math.abs(bottom - previousBounds[3]!) < 100
          )
            return;
          previousBounds = [left, right, top, bottom];
          for (let i = 0; i < tileLabels.length; i++) {
            const point = tileCentres[i]!;
            const labels = tileLabels[i]!;
            const margin = 180 + labels.tileW;
            const inView =
              point.x >= left - margin &&
              point.x <= right + margin &&
              point.y >= top - margin &&
              point.y <= bottom + margin;
            labels.kind.renderable = inView && !labels.below;
            labels.name.renderable =
              labels.emblem.renderable =
              labels.duration.renderable =
              labels.durationBg.renderable =
                inView;
          }
        }
        let lastTitleY = NaN;
        let lastTitleZoom = NaN;
        function positionTitles(y: number, scale: number) {
          if (!surface || (y === lastTitleY && scale === lastTitleZoom)) return;
          lastTitleY = y;
          lastTitleZoom = scale;
          for (let i = 0; i < tileLabels.length; i++) {
            const labels = tileLabels[i]!;
            const origin = tileOrigins[i]!;
            const below = (origin.y + 10 - labels.titleHeight) * scale + y < 5;
            if (below === labels.below) continue;
            labels.below = below;
            labels.name.anchor.set(0.5, below ? 0 : 1);
            labels.name.y = origin.y + (below ? tileDimensionsByIndex[i]!.height - 8 : 10);
            labels.kind.renderable = !below && labels.name.renderable;
          }
        }
        // Keep all user interaction on the original stage. Switch skins without restarting
        // a roll, replacing the canvas with keyboard focus, or resetting the game clock.
        const applySurface = () => {
          const dimensional = Boolean(surface);
          tileG.visible =
            connG.visible =
            gridG.visible =
            boardSweep.graphics.visible =
              !dimensional;
          emblems.visible = dimensional;
          brd.forEach((field, index) => {
            const pair = labelMap.get(field.id)!;
            const origin = tileOrigins[index]!;
            const { height } = tileDimensionsByIndex[index]!;
            pair.below = false;
            pair.kind.renderable = pair.name.renderable;
            pair.name.anchor.set(0.5, dimensional ? 1 : 0);
            pair.name.y = origin.y + (dimensional ? 10 : TILE_TITLE_TOP);
            pair.kind.y = origin.y + height - (dimensional ? -8 : 17);
            pair.kind.style.fill = dimensional
              ? ensureReadableOnDark(resolveTileColours(field).accent)
              : resolveTileColours(field).accent;
          });
          appliedTileLabelScale = -1;
          lastBgRedrawAt = -Infinity;
        };
        const fallback = (error: unknown) => {
          if (disposed) return;
          console.warn("Using flat board", error);
          surface?.destroy();
          surface = undefined;
          activeSkin = "flat";
          appearance.fail();
          applySurface();
        };
        const syncSurface = () => {
          const skin = appearance.requested.current;
          if (activeSkin === skin) return;
          const create = appearance.factory.current;
          if (skin !== "flat" && !create) return;
          surface?.destroy();
          surface = undefined;
          try {
            if (skin !== "flat" && create) {
              surface = create(
                container,
                {
                  tiles: brd.map((field, i) => ({
                    ...tileCentres[i]!,
                    size: getNodeScale(field),
                    kind: field.kind,
                    accent: resolveTileColours(field).accent,
                  })),
                  edges: validatedRuntimeEdges,
                  palette:
                    skin === "astral" && !stateRef.current.config.mapStyle?.roadPalette
                      ? {
                          body: 0x302a41,
                          railA: 0xffcc89,
                          railB: 0x9c7361,
                          glow: 0x614359,
                          center: 0x95816e,
                          marker: 0xffe6a1,
                        }
                      : roadPalette,
                },
                skin,
                () => fallback("WebGL context lost")
              );
            }
            activeSkin = skin;
            applySurface();
          } catch (error) {
            fallback(error);
          }
        };

        // Token layer: the hop trail (immediate mode, only while moving) under the tokens.
        const tokenG = new Graphics();
        tokenG.interactiveChildren = false;
        // Trail and tokens share one small render group: the crystal is redrawn while hopping.
        const tokenGroup = createIsolatedLayer(tokenG);
        boardContainer.addChild(tokenGroup);
        const tokenTrail = new ClearableGraphics(tokenG);
        const tokenLayer = new Container();
        tokenLayer.interactiveChildren = false;
        tokenGroup.addChild(tokenLayer);
        const avatarTokenById = new Map<string, { token: AvatarToken; color: number }>();
        const seenAvatarTokenIds = new Set<string>();
        const updateAvatarToken = (
          id: string,
          color: number,
          cx: number,
          cy: number,
          bob: number,
          stretchScale: number,
          tokenT: number
        ) => {
          let entry = avatarTokenById.get(id);
          if (entry && entry.color !== color) {
            tokenLayer.removeChild(entry.token.container);
            entry.token.destroy();
            avatarTokenById.delete(id);
            entry = undefined;
          }
          if (!entry) {
            entry = { token: createAvatarToken(color), color };
            avatarTokenById.set(id, entry);
            tokenLayer.addChild(entry.token.container);
          }
          entry.token.update(cx, cy, bob, stretchScale, tokenT);
          entry.token.container.scale.set(
            id === stateRef.current.players[stateRef.current.currentPlayerIndex]?.id ? 1 : 0.8
          );
          seenAvatarTokenIds.add(id);
        };
        boardContainer.addChild(tileTitleContainer);

        const tokenLabelContainer = new Container();
        tokenLabelContainer.interactiveChildren = false;
        boardContainer.addChild(tokenLabelContainer);
        boardContainer.addChild(routePins);

        const tokenLabelStyle = () =>
          new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 12,
            fill: 0xf4f8ff,
            fontWeight: "800",
            stroke: { color: 0x04050c, width: 3 },
            dropShadow: { color: 0x000000, alpha: 0.66, blur: 4, distance: 0 },
          });
        const tokenLabelByPlayerId = new Map<string, Text>();
        const MAX_PLAYER_LABEL_LENGTH = 18;
        const ensureTokenLabel = (playerId: string): Text => {
          const existing = tokenLabelByPlayerId.get(playerId);
          if (existing) return existing;
          const label = new Text({
            text: "",
            style: tokenLabelStyle(),
          });
          label.anchor.set(0.5, 1);
          label.interactiveChildren = false;
          tokenLabelContainer.addChild(label);
          tokenLabelByPlayerId.set(playerId, label);
          return label;
        };

        // Hit layer
        const hitContainer = new Container();
        boardContainer.addChild(hitContainer);

        // HUD layer: the panel is rebuilt only when what it shows changes; the pulsing glow,
        // accent line and progress dot are separate shapes that are just faded / scaled.
        const hudLayer = createHudLayer();
        stage.addChild(hudLayer.container);

        const hudText = new Container();
        // Texts change (clock every second, values on events): their own render group.
        hudText.isRenderGroup = true;
        stage.addChild(hudText);

        // Dice overlay layer
        const diceG = new Graphics();
        diceG.interactiveChildren = false;
        stage.addChild(createIsolatedLayer(diceG));
        const diceFx = new ClearableGraphics(diceG);

        // Auto-roll countdown pill (between the dice overlay and the dock buttons, where it
        // used to be drawn into the dice layer): panel + bar track are static per layout, the
        // pulsing outline is faded and only the progress fill is redrawn.
        const autoRollPillContainer = new Container();
        autoRollPillContainer.interactiveChildren = false;
        autoRollPillContainer.visible = false;
        autoRollPillContainer.isRenderGroup = true;
        stage.addChild(autoRollPillContainer);
        const autoRollPanelG = new Graphics();
        const autoRollOutlineG = new Graphics();
        const autoRollBarFillG = new Graphics();
        autoRollPillContainer.addChild(autoRollPanelG, autoRollOutlineG, autoRollBarFillG);
        const autoRollPanelGate = new RedrawGate();
        const autoRollBarFillGate = new RedrawGate();

        // Button container (roll dice, etc.)
        const btnContainer = new Container();
        stage.addChild(btnContainer);
        // Subtle translucent plate behind the dock buttons (like the auto-roll chip) so they
        // read as controls, not as part of the tile row underneath.
        const dockBackdropG = new Graphics();
        dockBackdropG.interactiveChildren = false;
        btnContainer.addChild(dockBackdropG);

        // ── Hit areas for tiles ────────────────────────────────────────────────
        // A hidden branch may share its visible landing tile with a different
        // (and differently priced) edge. Only unique destinations can commit a move.
        type RouteOptions = NonNullable<GameState["pendingPathChoice"]>["options"];
        const routesByTile = new Map<string, RouteOptions>();
        let indexedOptions: RouteOptions | undefined;
        const routesForTile = (id: string) => {
          const options = stateRef.current.pendingPathChoice?.options;
          if (options !== indexedOptions) {
            indexedOptions = options;
            routesByTile.clear();
            for (const option of options ?? []) {
              const tileId = boardProjection.displayNodeIdByNodeId[option.toNodeId];
              if (!tileId) continue;
              const routes = routesByTile.get(tileId);
              if (routes) routes.push(option);
              else routesByTile.set(tileId, [option]);
            }
          }
          return routesByTile.get(id);
        };
        brd.forEach((field: BoardField, idx: number) => {
          const { x, y } = tileOrigin(boardLayout, idx);
          const { width, height } = tileDimensions(boardLayout, idx);
          const hit = new Graphics();
          hit.hitArea = new Rectangle(x, y, width, height);
          hit.interactive = true;
          hit.eventMode = "static";
          hit.on("pointerover", () => {
            const title = roundNamesRef.current.get(field.id);
            app.canvas.title =
              title && title !== field.name ? field.name + " · " + title : field.name;
            const routes = routesForTile(field.id);
            if (routes?.length === 1) setHighlightedPathEdgeId(routes[0]!.edgeId);
          });
          hit.on("pointerout", () => {
            app.canvas.title = "";
          });
          hit.on("pointertap", () => {
            const routes = routesForTile(field.id);
            if (!routes?.length) return;
            if (routes.length === 1) {
              handleSelectPathEdgeRef.current(routes[0]!.edgeId);
              return;
            }
            const preferred =
              routes.find((route) => route.edgeId === highlightedPathEdgeIdRef.current) ??
              routes[0]!;
            const cards = choicePanel.current?.querySelectorAll<HTMLButtonElement>(
              "button[data-controller-focus-id]"
            );
            cards?.forEach((card) => {
              if (card.dataset.controllerFocusId === "game-path-" + preferred.edgeId) card.focus();
            });
          });
          hitContainer.addChild(hit);
        });

        // Bottom action dock. All positions are `let`: layoutBottomDock() recomputes them on
        // resize, and the buttons/pill are redrawn from them every frame (hit areas follow).
        let bottomActionBtnY = H - 72;
        const bottomActionBtnH = 46;
        // Auto-roll countdown sits beside the centred primary button, or stacks above it
        // when it would collide with the right-hand DOM controls (Cum / Options).
        const autoRollPanelW = 188;
        // Set by layoutBottomDock() in tiny windows.
        let hudCompact = false;
        let lastHudRedrawAt = Number.NEGATIVE_INFINITY;
        let autoRollHidden = false;
        let autoRollPanelH = bottomActionBtnH;
        let autoRollPanelX = W / 2 + 96;
        let autoRollPanelY = bottomActionBtnY;

        // ── Roll Dice button ───────────────────────────────────────────────────
        const rollBtn = new Graphics();
        let rollBtnX = W / 2 - 70;
        let rollBtnY = bottomActionBtnY;
        const rollBtnW = 140;
        const rollBtnH = bottomActionBtnH;

        // Primary action: saturated theme-primary fill so it outranks the side controls.
        // The label colour is picked from the rest fill (≥4.5:1, also for custom palettes)
        // and the hover / pressed fills are kept readable against it.
        const rollFillFor = (pressed: boolean, hovered: boolean) =>
          blendColor(uiPalette.primary, 0x000000, pressed ? 0.5 : hovered ? 0.22 : 0.34);
        const rollTextColor = readableButtonColors(rollFillFor(false, false)).text;
        // Real pointer state; controller / keyboard selection is shown by the focus ring.
        let rollHovered = false;
        let rollPressed = false;

        // Redrawn only when its look changes (position, pointer state, focus ring), not every frame.
        const rollBtnGate = new RedrawGate();
        let rollRing = false;
        function drawRollBtn(pressed: boolean, hovered: boolean, ring = rollRing) {
          rollRing = ring;
          rollBtnGate.run(`${rollBtnX},${rollBtnY},${pressed},${hovered},${ring}`, () => {
            rollBtn.clear();
            rollBtn.roundRect(rollBtnX - 4, rollBtnY - 4, rollBtnW + 8, rollBtnH + 8, 16);
            rollBtn.fill({ color: uiPalette.glow, alpha: hovered ? 0.28 : 0.16 });
            rollBtn.roundRect(rollBtnX, rollBtnY, rollBtnW, rollBtnH, 12);
            rollBtn.fill({
              color: readableButtonColors(rollFillFor(pressed, hovered), rollTextColor).fill,
              alpha: 1,
            });
            rollBtn.stroke({
              color: blendColor(uiPalette.primary, 0xffffff, 0.45),
              alpha: 0.95,
              width: 1.8,
            });
            rollBtn.roundRect(rollBtnX + 3, rollBtnY + 3, rollBtnW - 6, rollBtnH * 0.42, 9);
            rollBtn.fill({ color: 0xffffff, alpha: 0.08 });
            if (ring) {
              rollBtn.roundRect(rollBtnX - 7, rollBtnY - 7, rollBtnW + 14, rollBtnH + 14, 18);
              rollBtn.stroke({ color: 0xffffff, alpha: 0.9, width: 2 });
            }
          });
        }

        drawRollBtn(false, false);
        rollBtn.interactive = true;
        rollBtn.eventMode = "static";
        rollBtn.cursor = "pointer";
        rollBtn.on("pointerover", () => {
          rollHovered = true;
          drawRollBtn(rollPressed, true);
        });
        rollBtn.on("pointerout", () => {
          rollHovered = false;
          rollPressed = false;
          drawRollBtn(false, false);
        });
        rollBtn.on("pointerdown", () => {
          rollPressed = true;
          drawRollBtn(true, true);
        });
        rollBtn.on("pointerup", () => {
          rollPressed = false;
          drawRollBtn(false, true);
          handleRollRef.current();
        });
        btnContainer.addChild(rollBtn);
        // Auto-roll progress drawn on the Roll Dice button when there is no room for the pill
        // (above the button, below its label).
        const rollAutoBarG = new Graphics();
        rollAutoBarG.interactiveChildren = false;
        btnContainer.addChild(createIsolatedLayer(rollAutoBarG));
        const rollAutoBar = new ClearableGraphics(rollAutoBarG);
        const rollAutoBarGate = new RedrawGate();

        const rollBtnLabel = new Text({
          text: i18n._({ id: "game.btn.rollDice", message: "ROLL DICE (SPACE)" }),
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 11,
            fill: rollTextColor,
            fontWeight: "700",
            letterSpacing: 1.1,
          }),
        });
        rollBtnLabel.anchor.set(0.5, 0.5);
        rollBtnLabel.x = rollBtnX + rollBtnW / 2;
        rollBtnLabel.y = rollBtnY + rollBtnH / 2;
        btnContainer.addChild(rollBtnLabel);

        // Finish Round button
        const finishBtn = new Graphics();
        let finishBtnX = W / 2 - 70;
        let finishBtnY = bottomActionBtnY;

        const finishFillFor = (hovered: boolean) =>
          hovered
            ? blendColor(uiPalette.buttonBgHover, uiPalette.progress, 0.28)
            : blendColor(uiPalette.buttonBg, uiPalette.progress, 0.18);
        const finishTextColor = readableButtonColors(finishFillFor(false)).text;
        let finishHovered = false;

        const finishBtnGate = new RedrawGate();
        function drawFinishBtn(hovered: boolean) {
          finishBtnGate.run(`${finishBtnX},${finishBtnY},${hovered}`, () => {
            finishBtn.clear();
            finishBtn.roundRect(finishBtnX - 3, finishBtnY - 3, 146, 52, 14);
            finishBtn.fill({ color: uiPalette.progress, alpha: hovered ? 0.24 : 0.1 });
            finishBtn.roundRect(finishBtnX, finishBtnY, 140, 46, 12);
            finishBtn.fill({
              color: readableButtonColors(finishFillFor(hovered), finishTextColor).fill,
              alpha: 1,
            });
            finishBtn.stroke({ color: uiPalette.progress, alpha: 0.92, width: 1.6 });
            finishBtn.roundRect(finishBtnX + 3, finishBtnY + 3, 134, 18, 8);
            finishBtn.fill({ color: 0xffffff, alpha: 0.07 });
          });
        }

        drawFinishBtn(false);
        finishBtn.interactive = true;
        finishBtn.eventMode = "static";
        finishBtn.cursor = "pointer";
        finishBtn.on("pointerover", () => {
          finishHovered = true;
          drawFinishBtn(true);
        });
        finishBtn.on("pointerout", () => {
          finishHovered = false;
          drawFinishBtn(false);
        });
        finishBtn.on("pointertap", () => handleCompleteRoundRef.current());
        btnContainer.addChild(finishBtn);

        const finishLabel = new Text({
          text: i18n._({ id: "game.btn.finishRound", message: "FINISH ROUND" }),
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 12,
            fill: finishTextColor,
            fontWeight: "700",
            letterSpacing: 1,
          }),
        });
        finishLabel.anchor.set(0.5, 0.5);
        finishLabel.x = finishBtnX + 70;
        finishLabel.y = finishBtnY + 23;
        btnContainer.addChild(finishLabel);

        // Start queued round button
        const startRoundBtn = new Graphics();
        let startRoundBtnX = W / 2 - 86;
        let startRoundBtnY = bottomActionBtnY;

        const startFillFor = (hovered: boolean) =>
          hovered
            ? blendColor(uiPalette.buttonBgHover, uiPalette.secondary, 0.32)
            : blendColor(uiPalette.buttonBg, uiPalette.secondary, 0.2);
        const startTextColor = readableButtonColors(startFillFor(false)).text;
        let startHovered = false;

        const startRoundBtnGate = new RedrawGate();
        let startRoundRing = false;
        function drawStartRoundBtn(hovered: boolean, ring = startRoundRing) {
          startRoundRing = ring;
          startRoundBtnGate.run(`${startRoundBtnX},${startRoundBtnY},${hovered},${ring}`, () => {
            startRoundBtn.clear();
            startRoundBtn.roundRect(startRoundBtnX - 3, startRoundBtnY - 3, 178, 52, 14);
            startRoundBtn.fill({ color: uiPalette.secondary, alpha: hovered ? 0.24 : 0.1 });
            startRoundBtn.roundRect(startRoundBtnX, startRoundBtnY, 172, 46, 12);
            startRoundBtn.fill({
              color: readableButtonColors(startFillFor(hovered), startTextColor).fill,
              alpha: 1,
            });
            startRoundBtn.stroke({ color: uiPalette.secondary, alpha: 0.9, width: 1.6 });
            startRoundBtn.roundRect(startRoundBtnX + 3, startRoundBtnY + 3, 166, 18, 8);
            startRoundBtn.fill({ color: 0xffffff, alpha: 0.08 });
            if (ring) {
              startRoundBtn.roundRect(startRoundBtnX - 7, startRoundBtnY - 7, 186, 60, 18);
              startRoundBtn.stroke({ color: 0xffffff, alpha: 0.9, width: 2 });
            }
          });
        }

        drawStartRoundBtn(false);
        startRoundBtn.interactive = true;
        startRoundBtn.eventMode = "static";
        startRoundBtn.cursor = "pointer";
        startRoundBtn.on("pointerover", () => {
          startHovered = true;
          drawStartRoundBtn(true);
        });
        startRoundBtn.on("pointerout", () => {
          startHovered = false;
          drawStartRoundBtn(false);
        });
        startRoundBtn.on("pointertap", () => handleStartQueuedRoundRef.current());
        btnContainer.addChild(startRoundBtn);

        const startRoundLabel = new Text({
          text: i18n._({ id: "game.btn.play", message: "PLAY" }),
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 12,
            fill: startTextColor,
            fontWeight: "700",
            letterSpacing: 1.2,
          }),
        });
        startRoundLabel.anchor.set(0.5, 0.5);
        startRoundLabel.x = startRoundBtnX + 86;
        startRoundLabel.y = startRoundBtnY + 23;
        btnContainer.addChild(startRoundLabel);

        type DockButtonId = "roll" | "start" | "finish";
        const DOCK_BUTTON_WIDTHS: Record<DockButtonId, number> = {
          roll: rollBtnW,
          start: 172,
          finish: 140,
        };
        // Lays out whichever primary buttons are visible this frame (Roll Dice and Play sit
        // side by side on skippable rounds) plus the auto-roll pill, around the DOM controls.
        // The layout only depends on the viewport, the visible buttons and the DOM controls'
        // edges: it is recomputed when one of them changes, not every frame.
        let bottomDockLayoutKey = "";
        const layoutBottomDock = (visibleButtons: DockButtonId[]) => {
          const edges = dockEdgesRef.current;
          const layoutKey = `${W}x${H}|${visibleButtons.join(",")}|${edges.left}|${edges.right}`;
          if (layoutKey === bottomDockLayoutKey) return;
          bottomDockLayoutKey = layoutKey;
          const layoutWithHud = (hudHeight: number) =>
            computeBottomDockLayout({
              viewportW: W,
              viewportH: H,
              buttonWidths: visibleButtons.map((id) => DOCK_BUTTON_WIDTHS[id]),
              leftControlsRight: edges.left,
              rightControlsLeft: edges.right,
              // The HUD panel (top right, incl. its outer glow) must stay uncovered.
              avoidRects: [
                { x: W - HUD_W - HUD_MARGIN - 6, y: 6, width: HUD_W + 12, height: hudHeight + 12 },
              ],
            });
          // Full HUD when everything fits; otherwise collapse the HUD; as a last resort the
          // countdown pill is hidden (its progress moves onto the Roll Dice button).
          let layout = layoutWithHud(HUD_H);
          let compact = false;
          if (!layout.buttonsFit || !layout.autoRollFits) {
            const compactLayout = layoutWithHud(HUD_COMPACT_H);
            if (
              (compactLayout.buttonsFit && compactLayout.autoRollFits) ||
              (compactLayout.buttonsFit && !layout.buttonsFit)
            ) {
              layout = compactLayout;
              compact = true;
            }
          }
          if (compact !== hudCompact) {
            hudCompact = compact;
            lastHudRedrawAt = Number.NEGATIVE_INFINITY;
          }
          autoRollHidden = !layout.autoRollFits;
          dockBackdropG.clear();
          if (visibleButtons.length > 0 && layout.buttons.length > 0) {
            const pad = 10;
            const left = Math.min(...layout.buttons.map((rect) => rect.x)) - pad;
            const top = Math.min(...layout.buttons.map((rect) => rect.y)) - pad;
            const right = Math.max(...layout.buttons.map((rect) => rect.x + rect.width)) + pad;
            const bottom = Math.max(...layout.buttons.map((rect) => rect.y + rect.height)) + pad;
            dockBackdropG.roundRect(left, top, right - left, bottom - top, 18);
            dockBackdropG.fill({ color: uiPalette.panelBg, alpha: 0.55 });
            dockBackdropG.stroke({ color: uiPalette.panelBorder, alpha: 0.3, width: 1 });
          }
          visibleButtons.forEach((id, index) => {
            const rect = layout.buttons[index]!;
            if (id === "roll") {
              rollBtnX = rect.x;
              rollBtnY = rect.y;
            } else if (id === "start") {
              startRoundBtnX = rect.x;
              startRoundBtnY = rect.y;
            } else {
              finishBtnX = rect.x;
              finishBtnY = rect.y;
            }
          });
          bottomActionBtnY = layout.buttons[0]?.y ?? H - 72;
          rollBtnLabel.x = rollBtnX + rollBtnW / 2;
          rollBtnLabel.y = rollBtnY + rollBtnH / 2;
          finishLabel.x = finishBtnX + 70;
          finishLabel.y = finishBtnY + 23;
          startRoundLabel.x = startRoundBtnX + 86;
          startRoundLabel.y = startRoundBtnY + 23;
          autoRollPanelX = layout.autoRoll.x;
          autoRollPanelY = layout.autoRoll.y;
          autoRollPanelH = layout.autoRoll.height;
          cameraBottomInset = layout.bottomInset;
        };
        layoutBottomDock(["roll"]);

        // ── HUD text objects ───────────────────────────────────────────────────
        const hudTurnLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 10,
            fill: uiPalette.secondary,
            letterSpacing: 2,
            fontWeight: "700",
          }),
        });
        hudText.addChild(hudTurnLabel);

        const hudPhaseLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 9,
            fill: uiPalette.panelRim,
            fontWeight: "800",
            letterSpacing: 1.5,
          }),
        });
        hudPhaseLabel.anchor.set(1, 0);
        hudText.addChild(hudPhaseLabel);

        const hudPlayerLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 24,
            fill: uiPalette.text,
            fontWeight: "900",
            letterSpacing: 0.5,
          }),
        });
        hudText.addChild(hudPlayerLabel);

        let lastFieldLine = "";
        const hudFieldLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 14,
            fill: uiPalette.text,
            fontWeight: "700",
          }),
        });
        hudText.addChild(hudFieldLabel);

        const hudProgressLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 11,
            fill: uiPalette.progress,
            fontWeight: "800",
            letterSpacing: 1,
          }),
        });
        hudText.addChild(hudProgressLabel);

        const hudDiceLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 32,
            fill: uiPalette.text,
            fontWeight: "900",
            align: "right",
          }),
        });
        hudDiceLabel.anchor.set(1, 0);
        hudText.addChild(hudDiceLabel);

        // Caption for the big last-roll number, to its left.
        const hudLastRollCaption = new Text({
          text: i18n._({ id: "hud.lastRoll", message: "LAST ROLL" }),
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 9,
            fill: uiPalette.mutedText,
            fontWeight: "700",
            letterSpacing: 1,
          }),
        });
        hudLastRollCaption.anchor.set(1, 0);
        hudLastRollCaption.visible = false;
        hudText.addChild(hudLastRollCaption);

        const hudDiceMetaLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 9,
            fill: uiPalette.mutedText,
            fontWeight: "700",
            align: "right",
            wordWrap: true,
            wordWrapWidth: 100,
          }),
        });
        hudDiceMetaLabel.anchor.set(1, 0);
        hudText.addChild(hudDiceMetaLabel);

        const hudMoneyLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 13,
            fill: uiPalette.money,
            fontWeight: "800",
          }),
        });
        hudText.addChild(hudMoneyLabel);

        const hudScoreLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 13,
            fill: uiPalette.primary,
            fontWeight: "800",
          }),
        });
        hudText.addChild(hudScoreLabel);

        const hudHighscoreLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 9,
            fill: uiPalette.mutedText,
            fontWeight: "800",
          }),
        });
        hudText.addChild(hudHighscoreLabel);

        const hudTimeLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 10,
            fill: 0xffa338,
            fontWeight: "800",
            align: "right",
          }),
        });
        hudTimeLabel.anchor.set(1, 0);
        hudText.addChild(hudTimeLabel);

        const hudEffectsLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 11,
            lineHeight: HUD_EFFECTS_LINE_H,
            fill: uiPalette.panelRim,
            fontWeight: "600",
          }),
        });
        hudText.addChild(hudEffectsLabel);

        const hudProbabilityLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 11,
            // Neutral light text for contrast; the coloured bars carry the hue.
            fill: 0xd4d4d8,
            fontWeight: "600",
          }),
        });
        hudText.addChild(hudProbabilityLabel);
        const hudAntiPerkProbabilityLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 11,
            fill: 0xd4d4d8,
            fontWeight: "600",
          }),
        });
        hudText.addChild(hudAntiPerkProbabilityLabel);

        const autoRollLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 10,
            fill: uiPalette.text,
            fontWeight: "700",
            letterSpacing: 1,
          }),
        });
        autoRollLabel.anchor.set(0.5, 0.5);
        autoRollLabel.x = autoRollPanelX + autoRollPanelW / 2;
        autoRollLabel.y = autoRollPanelY + autoRollPanelH / 2 - 6;
        autoRollLabel.visible = false;
        stage.addChild(createIsolatedLayer(autoRollLabel));

        const rewardFxG = new Graphics();
        rewardFxG.interactiveChildren = false;
        // Round reward effect and its counting labels change every frame while shown.
        const rewardLayer = createIsolatedLayer(rewardFxG);
        stage.addChild(rewardLayer);
        const rewardFx = new ClearableGraphics(rewardFxG);

        const rewardTitleLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 26,
            fill: 0xd9fff4,
            fontWeight: "800",
            letterSpacing: 2.4,
            dropShadow: { color: 0x85ffe2, blur: 16, distance: 0, alpha: 0.88 },
          }),
        });
        rewardTitleLabel.anchor.set(0.5, 0.5);
        rewardTitleLabel.visible = false;
        rewardLayer.addChild(rewardTitleLabel);

        const rewardMoneyLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 48,
            fill: 0x7effd4,
            fontWeight: "900",
            letterSpacing: 1.8,
            dropShadow: { color: 0x47ffd3, blur: 24, distance: 0, alpha: 0.88 },
          }),
        });
        rewardMoneyLabel.anchor.set(0.5, 0.5);
        rewardMoneyLabel.visible = false;
        rewardLayer.addChild(rewardMoneyLabel);

        const rewardScoreLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 34,
            fill: 0x8eeaff,
            fontWeight: "800",
            letterSpacing: 1.3,
            dropShadow: { color: 0x79deff, blur: 16, distance: 0, alpha: 0.78 },
          }),
        });
        rewardScoreLabel.anchor.set(0.5, 0.5);
        rewardScoreLabel.visible = false;
        rewardLayer.addChild(rewardScoreLabel);

        const rewardTotalMoneyLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 20,
            fill: 0xb9fff0,
            fontWeight: "800",
            letterSpacing: 1.1,
            dropShadow: { color: 0x4dffe1, blur: 12, distance: 0, alpha: 0.72 },
          }),
        });
        rewardTotalMoneyLabel.anchor.set(0.5, 0.5);
        rewardTotalMoneyLabel.visible = false;
        rewardLayer.addChild(rewardTotalMoneyLabel);

        const rewardTotalScoreLabel = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 20,
            fill: 0xb8ebff,
            fontWeight: "800",
            letterSpacing: 1.1,
            dropShadow: { color: 0x60e0ff, blur: 12, distance: 0, alpha: 0.72 },
          }),
        });
        rewardTotalScoreLabel.anchor.set(0.5, 0.5);
        rewardTotalScoreLabel.visible = false;
        rewardLayer.addChild(rewardTotalScoreLabel);

        // Perk overlay header text
        const perkHeaderLabel = new Text({
          text: i18n._({ id: "game.perk.header", message: "✦ PICK A PERK ✦" }),
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: PERK_HEADER_FONT_SIZE,
            fill: 0xf0b0ff,
            fontWeight: "800",
            letterSpacing: 3,
          }),
        });
        perkHeaderLabel.anchor.set(0.5, 0);
        perkHeaderLabel.x = W / 2;
        perkHeaderLabel.y = H * 0.22;
        perkHeaderLabel.visible = false;
        stage.addChild(perkHeaderLabel);

        // Perk cards (static containers, we'll update text inside)
        const MAX_PERKS = 3;
        const perkCards: Container[] = [];
        const perkCardGs: Graphics[] = [];
        const perkNameTs: Text[] = [];
        const perkDescTs: Text[] = [];
        const perkEffectTs: Text[] = [];
        const perkRarityBadgeTs: Text[] = [];
        const perkCardOptionIds: Array<string | null> = Array.from(
          { length: MAX_PERKS },
          () => null
        );
        const perkCardGates = Array.from({ length: MAX_PERKS }, () => new RedrawGate());

        for (let pi = 0; pi < MAX_PERKS; pi++) {
          const pc = new Container();
          pc.eventMode = "static";
          pc.hitArea = new Rectangle(0, 0, PERK_CARD_W, PERK_CARD_H);
          pc.cursor = "pointer";
          pc.visible = false;
          stage.addChild(pc);
          perkCards.push(pc);

          const pg = new Graphics();
          pc.addChild(pg);
          perkCardGs.push(pg);

          const pnt = new Text({
            text: "",
            style: new TextStyle({
              fontFamily: "Inter,sans-serif",
              fontSize: PERK_NAME_FONT_SIZE,
              fill: 0xffffff,
              fontWeight: "700",
              wordWrap: true,
              wordWrapWidth: PERK_CARD_W - PERK_CARD_PADDING_X * 2,
            }),
          });
          pnt.x = PERK_CARD_PADDING_X;
          pnt.y = 18;
          pc.addChild(pnt);
          perkNameTs.push(pnt);

          const pdt = new Text({
            text: "",
            style: new TextStyle({
              fontFamily: "Inter,sans-serif",
              fontSize: PERK_DESC_FONT_SIZE,
              fill: 0xddddee,
              wordWrap: true,
              wordWrapWidth: PERK_CARD_W - PERK_CARD_PADDING_X * 2,
            }),
          });
          pdt.x = PERK_CARD_PADDING_X;
          pdt.y = 38;
          pc.addChild(pdt);
          perkDescTs.push(pdt);

          const pet = new Text({
            text: "",
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: PERK_EFFECT_FONT_SIZE,
              fill: 0xd0a0ff,
              wordWrap: true,
              wordWrapWidth: PERK_CARD_W - PERK_CARD_PADDING_X * 2,
            }),
          });
          pet.x = PERK_CARD_PADDING_X;
          pet.y = 26; // will be placed after desc
          pc.addChild(pet);
          perkEffectTs.push(pet);

          const prt = new Text({
            text: "",
            style: new TextStyle({
              fontFamily: "JetBrains Mono,monospace",
              fontSize: PERK_BADGE_FONT_SIZE,
              fill: 0xffffff,
              fontWeight: "800",
              letterSpacing: 1,
            }),
          });
          prt.anchor.set(0.5, 0.5);
          prt.x = 0;
          prt.y = 0;
          pc.addChild(prt);
          perkRarityBadgeTs.push(prt);

          pc.on("pointertap", () => {
            const perkId = perkCardOptionIds[pi];
            const player = currentPlayerRef.current;
            if (!perkId) return;
            if (!player) return;
            const perk = stateRef.current.pendingPerkSelection?.options.find(
              (option) => option.id === perkId
            );
            if (!perk) return;
            if (player.money < perk.cost) return;
            handleSelectPerkRef.current(perkId, { applyDirectly: applyPerkDirectlyRef.current });
          });
        }

        const skipPerkBtn = new Graphics();
        const skipPerkBtnGate = new RedrawGate();
        skipPerkBtn.visible = false;
        skipPerkBtn.interactive = true;
        skipPerkBtn.eventMode = "static";
        skipPerkBtn.cursor = "pointer";
        skipPerkBtn.on("pointertap", () => handleSkipPerkRef.current());
        stage.addChild(skipPerkBtn);

        const skipPerkLabel = new Text({
          text: i18n._({ id: "game.perk.skip", message: "DON'T BUY ANY PERKS" }),
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: PERK_SKIP_FONT_SIZE,
            fill: 0xffe4f1,
            fontWeight: "700",
            letterSpacing: 1.2,
          }),
        });
        skipPerkLabel.anchor.set(0.5, 0.5);
        skipPerkLabel.interactive = true;
        skipPerkLabel.eventMode = "static";
        skipPerkLabel.cursor = "pointer";
        skipPerkLabel.on("pointertap", () => handleSkipPerkRef.current());
        skipPerkLabel.visible = false;
        stage.addChild(skipPerkLabel);

        // Dice label in middle of screen during roll
        const bigDiceText = new Text({
          text: "",
          style: new TextStyle({
            fontFamily: "JetBrains Mono,monospace",
            fontSize: 72,
            fill: uiPalette.text,
            fontWeight: "800",
            dropShadow: { color: uiPalette.secondary, blur: 18, distance: 0, alpha: 0.9 },
          }),
        });
        bigDiceText.anchor.set(0.5, 0.5);
        bigDiceText.x = W / 2;
        bigDiceText.y = H / 2;
        bigDiceText.visible = false;
        stage.addChild(createIsolatedLayer(bigDiceText));

        const BG_REDRAW_INTERVAL = 1 / 24;
        const BOARD_FX_REDRAW_INTERVAL = 1 / 30;
        const HUD_REDRAW_INTERVAL = 1 / 30;
        let lastBgRedrawAt = Number.NEGATIVE_INFINITY;
        let lastBoardFxRedrawAt = Number.NEGATIVE_INFINITY;
        const focusedRoads = new Set<string>();
        let focusedSegments: PathPreviewSegment[] | undefined;
        let paintedOptions: RouteOptions | undefined;
        let paintedPreview: typeof previewRef.current | undefined;
        let paintedFocus: string | null = null;
        let paintedScale = 0;
        let paintedSkin: BoardSkin | undefined;
        let previousShowRoundReward = false;
        let previousCanRoll: boolean | null = null;
        let previousCanFinishRound: boolean | null = null;
        let previousCanStartQueuedRound: boolean | null = null;

        // ── Main RAF loop ──────────────────────────────────────────────────────
        let t = 0;
        let bobT = 0;
        let lastFrameTs = performance.now();
        let lastTopLog = "";
        let roundRewardStart = -100;
        let roundRewardMoney = 0;
        let roundRewardScore = 0;
        let roundRewardPrevMoney = 0;
        let roundRewardPrevScore = 0;
        let roundRewardNextMoney = 0;
        let roundRewardNextScore = 0;
        let roundRewardLastTickStep = -1;
        const slotsByIndex = new Map<number, number>();
        const countsByIndex = new Map<number, number>();
        const locator = new Container();
        const you = new Text({
          text: i18n._({ id: "gameboard.you", message: "You" }),
          style: new TextStyle({
            fontFamily: "Inter,sans-serif",
            fontSize: 13,
            fontWeight: "900",
            fill: 0x18152c,
          }),
        });
        you.anchor.set(0.5, 0.5);
        const pinWidth = you.width + 20;
        const marker = new Graphics();
        marker
          .roundRect(-pinWidth / 2, -13, pinWidth, 25, 9)
          .fill(0xffde86)
          .stroke({ color: 0x151633, width: 2 });
        marker.poly([-7, 10, 7, 10, 0, 19]).fill(0xffde86);
        locator.addChild(marker, you);
        locator.interactiveChildren = false;
        boardContainer.addChild(locator);

        const remoteMotionById = new Map<string, RemoteMotion>();
        const activeTokenLabelIds = new Set<string>();
        const seenRemoteIds = new Set<string>();
        const remoteColors = new Map<string, number>();
        const remoteColor = (id: string, hash: number) => {
          const assigned = remoteColors.get(id);
          if (assigned !== undefined) return assigned;
          // Prefer the same ID-derived color across clients. Keep existing players'
          // colors stable when a guest leaves or the server reorders the roster.
          const used = new Set(remoteColors.values());
          let color = PLAYER_COLOURS[hash % PLAYER_COLOURS.length]!;
          for (let i = 1; i < PLAYER_COLOURS.length && used.has(color); i++) {
            color = PLAYER_COLOURS[(hash + i) % PLAYER_COLOURS.length]!;
          }
          remoteColors.set(id, color);
          return color;
        };
        let hasReportedReady = false;
        let cameraScale = effectiveScale();
        const allCorners = [
          { x: 0, y: 0 },
          { x: rawBoardW, y: rawBoardH },
        ];
        let lastZoomForText = -1;
        const highlight = (
          g: Graphics,
          x: number,
          y: number,
          width: number,
          height: number,
          color: number,
          alpha: number,
          time: number,
          strength: number
        ) => {
          if (!surface) {
            drawTileHighlight(g, x, y, width, height, color, alpha);
            drawTileBeacon(g, x + width / 2, y + height / 2, color, time, strength);
            return;
          }
          const cx = x + width / 2,
            cy = y + height / 2,
            rx = width * 0.49,
            ry = height * 0.36;
          g.ellipse(cx, cy, rx, ry).stroke({ color, alpha: alpha * 0.35, width: 9 * strength });
          g.ellipse(cx, cy, rx, ry).stroke({ color, alpha, width: 3 * strength });
          for (let i = 0; i < 3; i++) {
            const angle = time * 1.35 + (i * Math.PI * 2) / 3;
            g.circle(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry, 2.7 * strength).fill({
              color: 0xffffff,
              alpha,
            });
          }
        };

        // While the opaque full-screen round video overlay is up the board cannot be seen: the
        // game clock keeps ticking, but the scene is neither updated nor rendered. The check is a
        // single attribute selector, so it runs every frame and the board never shows a stale frame
        // when the overlay turns see-through or unmounts.
        let wasBoardCovered = false;
        const isBoardCoveredByRoundOverlay = (current: GameState): boolean => {
          const covered = Boolean(current.activeRound) && isOpaqueRoundOverlayMounted();
          if (wasBoardCovered && !covered) {
            // Remote tokens kept moving while hidden. Start them at their current tiles instead
            // of replaying a catch-up animation from where they were before the round.
            remoteMotionById.clear();
          }
          wasBoardCovered = covered;
          return covered;
        };

        const renderFrame = (now: number) => {
          rafId = 0;
          if (disposed) return;
          if (document.hidden) return;
          try {
            const rawDt = Math.max(0, (now - lastFrameTs) / 1000);
            // Clamp long stalls (tab switch, debugger pause) to avoid giant simulation jumps.
            const dt = Math.min(0.1, rawDt);
            lastFrameTs = now;

            t += dt;
            bobT += dt * 2.4;

            const phase = tickAnimRef.current(dt);
            const s = stateRef.current;
            if (hasReportedReady && isBoardCoveredByRoundOverlay(s)) {
              rafId = requestAnimationFrame(renderFrame);
              return;
            }
            syncSurface();
            const total = boardProjection.board.length;
            const board = boardProjection.board;
            const currentPlayer = s.players[s.currentPlayerIndex];
            const currentDisplayNodeId = currentPlayer
              ? (boardProjection.displayNodeIdByNodeId[currentPlayer.currentNodeId] ??
                currentPlayer.currentNodeId)
              : null;
            const currentPos = displayIndexFromNodeId(currentDisplayNodeId);
            const roundRewardElapsed = t - roundRewardStart;
            const showRoundReward =
              roundRewardElapsed >= 0 && roundRewardElapsed <= ROUND_REWARD_FX_DURATION;
            const didRoundRewardVisibilityChange = previousShowRoundReward !== showRoundReward;
            const roundRewardPulse = showRoundReward
              ? Math.sin(clampNum(roundRewardElapsed / ROUND_REWARD_FX_DURATION, 0, 1) * Math.PI)
              : 0;

            // Find the currently visible token position (may be mid-hop)
            let tokenDisplayPos: Point =
              tileCentres[currentPos] ?? tileCentre(boardLayout, currentPos);
            let tokenBob = Math.sin(bobT) * 5;
            let tokenScaleY = 1;
            let crossingFrom: Point | undefined;
            let crossingTo: Point | undefined;
            let crossingStep = 0;

            if (phase.kind === "diceResultReveal") {
              const startNodeId = s.lastTraversalPathNodeIds[0];
              const startIdx = wrapIndex(
                typeof startNodeId === "string"
                  ? displayIndexFromNodeId(
                      boardProjection.displayNodeIdByNodeId[startNodeId] ?? startNodeId
                    )
                  : currentPos,
                total
              );
              tokenDisplayPos = tileCentres[startIdx] ?? tileCentre(boardLayout, startIdx);
            }

            if (phase.kind === "movingToken") {
              const stepT = Math.min(1, phase.stepElapsed / STEP_DURATION);
              // Smooth X movement with cubic ease; bouncy Y for the arc
              const easedX = easeInOutCubic(stepT);
              const easedY = easeOutCubic(stepT);
              const startNodeId = s.lastTraversalPathNodeIds[0];
              const startIdx = wrapIndex(
                typeof startNodeId === "string"
                  ? displayIndexFromNodeId(
                      boardProjection.displayNodeIdByNodeId[startNodeId] ?? startNodeId
                    )
                  : currentPos,
                total
              );
              const fromIdx =
                phase.stepIndex === 0
                  ? startIdx
                  : displayIndexFromRawIndex(phase.path[phase.stepIndex - 1] ?? 0);
              const toIdx = wrapIndex(
                displayIndexFromRawIndex(
                  phase.path[phase.stepIndex] ?? phase.path[phase.path.length - 1] ?? currentPos
                ),
                total
              );
              const from = tileCentres[fromIdx] ?? tileCentre(boardLayout, fromIdx);
              const to = tileCentres[toIdx] ?? tileCentre(boardLayout, toIdx);
              if (phase.gateStepIndices.includes(phase.stepIndex)) {
                crossingFrom = from;
                crossingTo = to;
                crossingStep = stepT;
              }
              // Arc: sine bell curve peaks at midpoint of the hop
              const arc = Math.sin(stepT * Math.PI) * 36;

              tokenDisplayPos = {
                x: lerp(from.x, to.x, easedX),
                y: lerp(from.y, to.y, easedY) - arc,
              };
              tokenBob = 0;
              // Stretch vertically while airborne, squash on landing
              tokenScaleY = 1 + 0.35 * Math.sin(stepT * Math.PI);
            }

            if (phase.kind === "landingEffect") {
              const landT = phase.elapsed / LANDING_DURATION;
              // Decaying wobble: 4 half-oscillations that fade out
              tokenBob = Math.sin(landT * Math.PI * 4) * 10 * (1 - landT);
            }

            // ── Camera follow — lerp toward player tile (or mid-hop pos) ───
            const cameraMode = appearance.cameraRef.current;
            const steady = cameraMode === "steady" || reducedMotion?.matches;
            const motionTime = reducedMotion?.matches ? 0 : t;
            if (steady) tokenBob = 0;
            const overview = cameraMode === "overview";
            const normalZoom = surface
              ? Math.max(boardScale, 0.96) * mapZoomMultiplierRef.current
              : effectiveScale();
            const right =
              overview || s.pendingPathChoice
                ? Math.max(W / 2, W - HUD_W - HUD_MARGIN - 16)
                : W - cameraRightReserve(W);
            const bottom =
              H -
              Math.max(
                cameraBottomInset,
                s.pendingPathChoice ? (choicePanel.current?.offsetHeight ?? 150) + 84 : 0
              );
            let target;
            if (s.pendingPathChoice) {
              const points = [tokenDisplayPos];
              for (const option of s.pendingPathChoice.options) {
                const index = displayIndexFromNodeId(
                  boardProjection.displayNodeIdByNodeId[option.toNodeId]
                );
                if (tileCentres[index]) points.push(tileCentres[index]!);
              }
              target = fitBoard(
                points,
                76,
                CAMERA_MARGIN_X,
                82,
                right,
                Math.max(160, bottom),
                normalZoom
              );
            } else if (overview) {
              target = fitBoard(
                allCorners,
                0,
                CAMERA_MARGIN_X,
                CAMERA_MARGIN_Y,
                right,
                bottom,
                MAX_BOARD_ZOOM
              );
            } else {
              const focusY =
                tokenDisplayPos.y +
                (steady && phase.kind === "movingToken"
                  ? Math.sin(Math.PI * Math.min(1, phase.stepElapsed / STEP_DURATION)) * 36
                  : 0);
              target = {
                scale: normalZoom,
                x: clampBoardOffset(
                  W,
                  rawBoardW * normalZoom,
                  followCentreX(W) - tokenDisplayPos.x * normalZoom,
                  CAMERA_MARGIN_X,
                  cameraRightReserve(W)
                ),
                y: clampBoardOffset(
                  H,
                  rawBoardH * normalZoom,
                  followCentreY(H) - focusY * normalZoom,
                  CAMERA_MARGIN_Y,
                  cameraBottomInset
                ),
              };
            }
            const follow =
              steady || !hasReportedReady
                ? 1
                : 1 - Math.exp(-dt * (phase.kind === "movingToken" ? 10 : 6));
            cameraScale = lerp(cameraScale, target.scale, follow);
            camX = lerp(camX, target.x, follow);
            camY = lerp(camY, target.y, follow);
            if (Math.abs(cameraScale - target.scale) < 0.00001) cameraScale = target.scale;
            if (Math.abs(camX - target.x) < 0.02) camX = target.x;
            if (Math.abs(camY - target.y) < 0.02) camY = target.y;
            const curEffectiveScale = cameraScale;
            const scaledWidth = rawBoardW * curEffectiveScale;
            const scaledHeight = rawBoardH * curEffectiveScale;
            boardContainer.x = camX;
            boardContainer.y = camY;
            const background =
              stateRef.current.runtimeMapOverrides.backgroundOverride ??
              stateRef.current.config.mapStyle?.background;
            if (background?.motion === "parallax") {
              const baseBoardX = (W - scaledWidth) / 2;
              const baseBoardY = (H - 80 - scaledHeight) / 2 + 20;
              const strength = clampNum(background.parallaxStrength, 0, 1);
              updateBackgroundParallaxOffset({
                x: (baseBoardX - boardContainer.x) * strength,
                y: (baseBoardY - boardContainer.y) * strength,
              });
            } else {
              updateBackgroundParallaxOffset({ x: 0, y: 0 });
            }
            boardContainer.scale.set(curEffectiveScale);
            cullLabels(camX, camY, curEffectiveScale);
            const pendingPathChoice = s.pendingPathChoice;
            const focusEdgeId = pendingPathChoice
              ? (highlightedPathEdgeIdRef.current ?? pendingPathChoice.options[0]?.edgeId ?? null)
              : null;
            const selected = focusEdgeId ? previewRef.current[focusEdgeId] : undefined;
            if (selected !== focusedSegments) {
              focusedSegments = selected;
              focusedRoads.clear();
              for (const segment of selected ?? []) focusedRoads.add(segment.edgeId);
            }
            connectorFlow.update(t, {
              x: camX,
              y: camY,
              scale: curEffectiveScale,
              width: W,
              height: H,
              current: tileCentres[currentPos],
              focus: focusedRoads,
              offsetY: surface ? 2 : 0,
              reduced: Boolean(reducedMotion?.matches),
            });
            const freezeGates = reducedMotion?.matches || curEffectiveScale < 0.26;
            if (!freezeGates || !gatesStill) {
              const margin = 40 * curEffectiveScale;
              for (const { from, to, x, y, update } of gates) {
                const px = camX + x * curEffectiveScale;
                const py = camY + y * curEffectiveScale;
                if (
                  !freezeGates &&
                  (px < -margin || py < -margin || px > W + margin || py > H + margin)
                )
                  continue;
                const crossing = from === crossingFrom && to === crossingTo;
                update(freezeGates ? 0 : t, !freezeGates && crossing ? crossingStep : 0);
              }
              gatesStill = freezeGates;
            }
            // Counter-scaling every text during a camera tween would rasterize hundreds
            // of labels per frame. Fit once per destination scale instead.
            if (paintedRoundNames !== roundNamesRef.current) {
              paintedRoundNames = roundNamesRef.current;
              brd.forEach((field, index) => {
                const labels = tileLabels[index]!;
                const title = paintedRoundNames.get(field.id) ?? field.name;
                if (labels.fullName !== title) {
                  labels.fullName = title;
                  appliedTileLabelScale = -1;
                }
              });
            }
            if (lastZoomForText !== target.scale || appliedTileLabelScale < 0) {
              lastZoomForText = target.scale;
              applyTileLabelZoom(target.scale);
              lastTitleZoom = NaN;
            }
            positionTitles(camY, curEffectiveScale);
            if (surface) {
              try {
                surface.render({
                  x: camX,
                  y: camY,
                  scale: curEffectiveScale,
                  width: W,
                  height: H,
                  media: Boolean(background),
                });
              } catch (error) {
                fallback(error);
              }
            }
            // ── BG ──────────────────────────────────────────────────────────
            const shouldRedrawBackground = t - lastBgRedrawAt >= BG_REDRAW_INTERVAL;
            if (shouldRedrawBackground) {
              lastBgRedrawAt = t;
              // A map background (image / video) replaces the animated backdrop.
              animatedBackground.container.visible =
                !surface &&
                !(
                  stateRef.current.runtimeMapOverrides.backgroundOverride ??
                  stateRef.current.config.mapStyle?.background
                );
              if (animatedBackground.container.visible) animatedBackground.update(motionTime);
              starField.update(motionTime);
            }

            // ── Dynamic tile highlights only (static board geometry is cached) ──
            const shouldRedrawBoardFx = t - lastBoardFxRedrawAt >= BOARD_FX_REDRAW_INTERVAL;
            const hopHighlight =
              phase.kind === "movingToken"
                ? displayIndexFromRawIndex(phase.path[phase.stepIndex] ?? -1)
                : -1;
            // Do not retessellate the entire fork or toggle every text label while waiting.
            // Road lights and a soft halo animate independently of the preview geometry.
            const sameFork =
              pendingPathChoice &&
              paintedOptions === pendingPathChoice.options &&
              paintedPreview === previewRef.current &&
              paintedFocus === focusEdgeId &&
              paintedSkin === activeSkin &&
              Math.abs(paintedScale - cameraScale) < 0.002;
            tileFxG.alpha = pendingPathChoice ? 0.9 + 0.1 * Math.cos(motionTime * 4) : 1;
            if (shouldRedrawBoardFx) {
              lastBoardFxRedrawAt = t;
              if (!surface) boardSweep.update(motionTime);
            }
            if (shouldRedrawBoardFx && !sameFork) {
              paintedOptions = pendingPathChoice?.options;
              paintedPreview = previewRef.current;
              paintedFocus = focusEdgeId;
              paintedScale = cameraScale;
              paintedSkin = activeSkin;
              connFx.clear();
              tileFx.clear();

              if (phase.kind !== "movingToken") {
                const activeField = board[currentPos];
                if (activeField) {
                  const { x, y } = tileOrigins[currentPos] ?? tileOrigin(boardLayout, currentPos);
                  const { width, height } = tileDimensions(boardLayout, currentPos);
                  const color = resolveTileColours(activeField).glow;
                  const pulse = 0.65 + 0.35 * Math.sin(t * 2.1);
                  const tileFxG = tileFx.begin();
                  highlight(tileFxG, x, y, width, height, color, pulse, motionTime, 0.85);
                }
              }
              routePins.visible = Boolean(pendingPathChoice);
              if (pendingPathChoice) {
                for (const pin of routePins.children) pin.visible = false;
                const connFxG = connFx.begin();
                const tileFxG = tileFx.begin();

                const fromIndex = displayIndexFromNodeId(
                  boardProjection.displayNodeIdByNodeId[pendingPathChoice.fromNodeId] ??
                    pendingPathChoice.fromNodeId
                );
                if (fromIndex >= 0) {
                  const { x, y } = tileOrigins[fromIndex] ?? tileOrigin(boardLayout, fromIndex);
                  const { width, height } = tileDimensions(boardLayout, fromIndex);
                  const pulse = 0.8 + 0.2 * Math.sin(t * 4.4);
                  highlight(tileFxG, x, y, width, height, 0xffd36a, pulse, motionTime, 1.05);
                }

                pendingPathChoice.options.forEach((option, optionIndex) => {
                  const toIndex = displayIndexFromNodeId(
                    boardProjection.displayNodeIdByNodeId[option.toNodeId] ?? option.toNodeId
                  );
                  if (toIndex < 0) return;

                  let pin = routePins.children[optionIndex] as Text | undefined;
                  if (!pin) {
                    pin = new Text({
                      text: String(optionIndex + 1),
                      style: new TextStyle({
                        fontFamily: "Inter,sans-serif",
                        fontSize: 15,
                        fontWeight: "900",
                        fill: 0xffffff,
                        stroke: { color: 0x101525, width: 5, join: "round" },
                      }),
                    });
                    pin.anchor.set(0.5, 0.5);
                    routePins.addChild(pin);
                  }
                  pin.visible = routesForTile(board[toIndex]!.id)?.length === 1;
                  const dest = tileCentres[toIndex]!;
                  const radius = tileDimensionsByIndex[toIndex]!.width * 0.42;
                  const counterScale = clampNum(1 / cameraScale, 0.75, 4);
                  const px = dest.x + radius + 10 * counterScale,
                    py = dest.y - (cameraScale < 0.65 ? 0 : radius * 0.64);
                  pin.position.set(px, py);
                  pin.scale.set(counterScale);
                  const pinColor = focusEdgeId === option.edgeId ? 0xffd675 : 0x98e7ff;
                  if (pin.visible)
                    tileFxG
                      .circle(px, py, 12 * counterScale)
                      .fill(0x101525)
                      .stroke({ color: pinColor, width: 2 * counterScale });
                  const previewSegments = previewRef.current[option.edgeId] ?? [];
                  const isFocused = option.edgeId === focusEdgeId;
                  const optionColor = isFocused
                    ? 0xffd675
                    : optionIndex % 2 === 0
                      ? roadPalette.railA
                      : roadPalette.railB;
                  const optionPulse = isFocused
                    ? 0.95 + 0.05 * Math.sin(t * 6.4)
                    : 0.52 + 0.12 * Math.sin(t * 3.1 + optionIndex);

                  previewSegments.forEach((segment) => {
                    if (surface && isFocused) {
                      // Keep the selected lane legible even when a long fork forces a wide view.
                      const lane = () =>
                        connFxG
                          .moveTo(segment.from.x, segment.from.y)
                          .lineTo(segment.to.x, segment.to.y);
                      lane().stroke({ width: 10 * counterScale, color: 0xffc45d, alpha: 0.26 });
                      lane().stroke({ width: 3 * counterScale, color: 0xfff1a4, alpha: 0.98 });
                    }
                    if (!surface || !isFocused) {
                      connFxG
                        .moveTo(segment.from.x, segment.from.y)
                        .lineTo(segment.to.x, segment.to.y)
                        .stroke({
                          color: optionColor,
                          alpha: isFocused ? 0.9 : 0.42,
                          width: (isFocused ? 4 : 2) * counterScale,
                        });
                    }
                  });

                  const { x, y } = tileOrigins[toIndex] ?? tileOrigin(boardLayout, toIndex);
                  const { width, height } = tileDimensions(boardLayout, toIndex);
                  highlight(
                    tileFxG,
                    x,
                    y,
                    width,
                    height,
                    optionColor,
                    optionPulse,
                    motionTime * (isFocused ? 1.7 : 1.1),
                    isFocused ? 1.25 : 0.78
                  );
                });
              }
              if (hopHighlight >= 0 && hopHighlight < total) {
                const hopField = board[hopHighlight];
                if (hopField) {
                  const tileFxG = tileFx.begin();
                  const { x, y } =
                    tileOrigins[hopHighlight] ?? tileOrigin(boardLayout, hopHighlight);
                  const { width, height } = tileDimensions(boardLayout, hopHighlight);
                  const color = resolveTileColours(hopField).accent;
                  const pulse = 0.72 + 0.28 * Math.sin(t * 5.2);
                  highlight(tileFxG, x, y, width, height, color, pulse, motionTime * 1.4, 0.95);
                }
              }
            }

            // ── Token ─────────────────────────────────────────────────────────────
            tokenTrail.clear();
            seenAvatarTokenIds.clear();
            if (phase.kind === "movingToken") {
              const startNodeId = s.lastTraversalPathNodeIds[0];
              const startIdx = wrapIndex(
                typeof startNodeId === "string"
                  ? displayIndexFromNodeId(
                      boardProjection.displayNodeIdByNodeId[startNodeId] ?? startNodeId
                    )
                  : currentPos,
                total
              );
              const fromIdx =
                phase.stepIndex === 0
                  ? startIdx
                  : displayIndexFromRawIndex(phase.path[phase.stepIndex - 1] ?? 0);
              const toIdx = wrapIndex(
                displayIndexFromRawIndex(
                  phase.path[phase.stepIndex] ?? phase.path[phase.path.length - 1] ?? currentPos
                ),
                total
              );
              const from = tileCentres[fromIdx] ?? tileCentre(boardLayout, fromIdx);
              const to = tileCentres[toIdx] ?? tileCentre(boardLayout, toIdx);
              const stepT = Math.min(1, phase.stepElapsed / STEP_DURATION);
              const trailColor = board[toIdx] ? resolveTileColours(board[toIdx]!).accent : 0x7de0ff;
              drawTokenTrail(tokenTrail.begin(), from, to, trailColor, stepT);
            }
            const localTX = tokenDisplayPos.x;
            // Sit the token in the lower part of the tile so it never covers the title.
            const tokenOffset = surface ? 7 : TOKEN_TILE_OFFSET_Y;
            const localTY = tokenDisplayPos.y + tokenOffset;
            activeTokenLabelIds.clear();

            const localPlayerId = currentPlayer?.id ?? "local-player";
            locator.visible = curEffectiveScale < 0.6 || overview;
            if (locator.visible) {
              locator.scale.set(1 / curEffectiveScale);
              const title = tileLabels[currentPos];
              const clearance =
                surface && title?.name.visible && !title.below
                  ? title.tileW / 2 + title.titleHeight
                  : 31;
              locator.position.set(localTX, localTY - clearance - 20 / curEffectiveScale);
            }
            countsByIndex.clear();
            countsByIndex.set(currentPos, 1);
            for (const other of multiplayerRemotePlayersRef.current) {
              if (other.id === localPlayerId) continue;
              const index = displayIndexFromRawIndex(Math.floor(other.position));
              countsByIndex.set(index, (countsByIndex.get(index) ?? 0) + 1);
            }
            const labelPlayerToken = (
              playerId: string,
              playerName: string,
              x: number,
              y: number,
              index: number,
              slot: number
            ) => {
              if (!showMultiplayerPlayerNamesRef.current) return;
              const trimmedName = playerName.trim();
              if (!trimmedName) return;
              const count = Math.min(4, countsByIndex.get(index) ?? 1);
              const maxChars =
                count === 1 ? MAX_PLAYER_LABEL_LENGTH : Math.max(4, Math.floor(18 / count));
              const displayName =
                trimmedName.length > maxChars
                  ? `${trimmedName.slice(0, maxChars - 1)}…`
                  : trimmedName;
              const label = ensureTokenLabel(playerId);
              setTextIfChanged(label, displayName);
              // Center a color-keyed row over a shared tile. A vertical stack can
              // obscure the preceding row in tightly spaced snake layouts.
              const col =
                slot === 0
                  ? Math.floor((count - 1) / 2)
                  : Math.floor((count - 1) / 2) + (slot % 2 ? 1 : -1) * Math.ceil(slot / 2);
              const spacing = Math.min(75, 150 / count);
              label.x = x + (col - (count - 1) / 2) * spacing;
              label.y = y - (tileDimensionsByIndex[index]?.height ?? 108) / 2 - 19;
              const tint = avatarTokenById.get(playerId)?.color ?? 0xffffff;
              if (label.style.fill !== tint) label.style.fill = tint;
              label.scale.set(
                count === 1
                  ? clampNum(1 / curEffectiveScale, 1, 1.25)
                  : Math.min(1, (spacing - 3) / Math.max(1, label.getLocalBounds().width))
              );
              label.visible = !locator.visible || index !== currentPos;
              activeTokenLabelIds.add(playerId);
            };

            updateAvatarToken(
              localPlayerId,
              uiPalette.secondary,
              localTX,
              localTY,
              tokenBob,
              tokenScaleY,
              t
            );
            labelPlayerToken(
              localPlayerId,
              currentPlayer?.name ?? "Player",
              localTX,
              localTY,
              currentPos,
              0
            );

            seenRemoteIds.clear();
            slotsByIndex.clear();
            slotsByIndex.set(currentPos, 1);
            for (const remote of multiplayerRemotePlayersRef.current) {
              if (remote.id === localPlayerId) continue;
              const targetIndex = displayIndexFromRawIndex(Math.floor(remote.position));
              const destination = tileCentres[targetIndex];
              if (!destination) continue;
              seenRemoteIds.add(remote.id);
              const motion = moveRemote(remoteMotionById.get(remote.id), destination, t);
              remoteMotionById.set(remote.id, motion);
              const center = remotePosition(motion, t);
              const slot = slotsByIndex.get(targetIndex) ?? 0;
              slotsByIndex.set(targetIndex, slot + 1);
              const occupants = countsByIndex.get(targetIndex) ?? 1;
              if (occupants > 4 && slot >= 4) continue;
              const hash = hashString(remote.id);
              const color = remoteColor(remote.id, hash);
              const remoteTokenX =
                center.x +
                (slot % 2 ? 1 : -1) *
                  Math.ceil(slot / 2) *
                  Math.min(24, 84 / Math.min(4, occupants));
              const remoteTokenY = center.y + tokenOffset;
              const remoteBob = Math.sin(motionTime * 1.35 + hash) * 2.2 + center.hop * 10;
              const remoteScale = 1 + center.hop * 0.16;
              updateAvatarToken(
                remote.id,
                color,
                remoteTokenX,
                remoteTokenY,
                remoteBob,
                remoteScale,
                t + hash * 0.01
              );
              labelPlayerToken(
                remote.id,
                occupants > 4 && slot === 3 ? "+" + (occupants - 3) : remote.name,
                center.x,
                remoteTokenY,
                targetIndex,
                slot
              );
            }
            for (const [tokenId, entry] of avatarTokenById) {
              if (seenAvatarTokenIds.has(tokenId)) continue;
              tokenLayer.removeChild(entry.token.container);
              entry.token.destroy();
              avatarTokenById.delete(tokenId);
            }
            for (const remoteId of remoteMotionById.keys()) {
              if (seenRemoteIds.has(remoteId)) continue;
              remoteMotionById.delete(remoteId);
              remoteColors.delete(remoteId);
            }
            if (showMultiplayerPlayerNamesRef.current) {
              for (const [playerId, label] of tokenLabelByPlayerId.entries()) {
                if (activeTokenLabelIds.has(playerId)) continue;
                label.destroy();
                tokenLabelByPlayerId.delete(playerId);
              }
            } else if (tokenLabelByPlayerId.size > 0) {
              for (const label of tokenLabelByPlayerId.values()) {
                label.destroy();
              }
              tokenLabelByPlayerId.clear();
            }

            // ── HUD — always in screen space ───────────────────────────────────────
            // The panel is rebuilt (at most at the HUD redraw rate) only when a value it
            // shows changed; the pulse is a cheap alpha / scale update every frame.
            const hudValues = computeHudPanelValues(
              s,
              visibleBoardProgress(currentPos, total, s.sessionPhase === "completed")
            );
            const shouldRedrawHud = t - lastHudRedrawAt >= HUD_REDRAW_INTERVAL;
            if (
              shouldRedrawHud &&
              hudLayer.needsPanelRedraw(hudValues, W, hudCompact, roundRewardPulse)
            ) {
              lastHudRedrawAt = t;
              hudLayer.redrawPanel(hudValues, W, uiPalette, roundRewardPulse, hudCompact);
            }
            hudLayer.updatePulse(0.5 + 0.5 * Math.sin(performance.now() * 0.003));

            // Reposition HUD text to right side
            const hudPanelX = W - HUD_W - HUD_MARGIN;
            const py = 12; // Base panel Y
            const headerX = hudPanelX + 16;
            const headerY = py + 16;
            const section2Y = headerY + 75;
            const statCardY = section2Y + 60;
            const effectsY = py + HUD_EFFECTS_TOP;
            const probY = py + HUD_PROB_TOP;
            const statW = (HUD_W - 40) / 2;

            hudTurnLabel.x = headerX;
            hudTurnLabel.y = headerY;

            hudPhaseLabel.x = hudPanelX + HUD_W - 19;
            hudPhaseLabel.y = headerY + 2;

            hudPlayerLabel.x = headerX;
            hudPlayerLabel.y = headerY + 16;

            hudFieldLabel.x = headerX;
            hudFieldLabel.y = headerY + 44;

            hudProgressLabel.x = headerX;
            hudProgressLabel.y = section2Y + 8;

            hudDiceLabel.x = hudPanelX + HUD_W - 16;
            hudDiceLabel.y = section2Y - 4;
            hudLastRollCaption.y = section2Y + 10;

            hudDiceMetaLabel.x = hudPanelX + HUD_W - 16;
            hudDiceMetaLabel.y = section2Y + 34;

            hudScoreLabel.x = headerX + 8;
            hudScoreLabel.y = statCardY + 10;

            hudHighscoreLabel.x = headerX + 8;
            hudHighscoreLabel.y = statCardY + 26;

            hudMoneyLabel.x = headerX + statW + 16;
            hudMoneyLabel.y = statCardY + 10;

            hudTimeLabel.x = headerX + statW + 8 + statW - 8;
            hudTimeLabel.y = statCardY + 26;

            hudEffectsLabel.x = headerX + 12;
            hudEffectsLabel.y = effectsY + HUD_EFFECTS_PAD_Y;
            hudEffectsLabel.visible = !hudCompact;
            hudProbabilityLabel.visible = !hudCompact;
            hudAntiPerkProbabilityLabel.visible = !hudCompact;

            hudProbabilityLabel.x = headerX + 12;
            hudProbabilityLabel.y = probY + HUD_PROB_LABEL_1_Y;
            hudAntiPerkProbabilityLabel.x = headerX + 12;
            hudAntiPerkProbabilityLabel.y = probY + HUD_PROB_LABEL_2_Y;

            // Update HUD text
            setTextIfChanged(
              hudTurnLabel,
              `${i18n._({ id: "hud.turn", message: "TURN" })} ${s.turn.toString().padStart(2, "0")}`
            );
            const phaseLabelMap: Record<AnimPhase["kind"], string> = {
              idle: i18n._({ id: "hud.phase.yourTurn", message: "YOUR TURN" }),
              rollingDice: i18n._({ id: "hud.phase.rolling", message: "ROLLING" }),
              diceResultReveal: i18n._({ id: "hud.phase.result", message: "RESULT" }),
              movingToken: i18n._({ id: "hud.phase.travel", message: "TRAVEL" }),
              landingEffect: i18n._({ id: "hud.phase.landing", message: "LANDING" }),
              finalRoundChoice: i18n._({ id: "hud.phase.finalChoice", message: "FINAL ROUND" }),
              roundCountdown: i18n._({ id: "hud.phase.countdown", message: "COUNTDOWN" }),
              perkReveal: i18n._({ id: "hud.phase.perk", message: "PERK" }),
            };
            setTextIfChanged(hudPhaseLabel, phaseLabelMap[phase.kind]);
            setTextIfChanged(
              hudPlayerLabel,
              currentPlayer?.name ?? i18n._({ id: "hud.player", message: "Player" })
            );
            const currentField = board[currentPos];
            const round = s.activeRound ?? s.queuedRound;
            const fieldLine = currentField
              ? formatHudFieldLine(
                  currentPos + 1,
                  (round?.fieldId === currentField.id ? round.roundName : undefined) ??
                    roundNamesRef.current.get(currentField.id) ??
                    currentField.name
                )
              : "";
            if (fieldLine !== lastFieldLine) {
              lastFieldLine = fieldLine;
              hudFieldLabel.text = fitTileTitleWithEllipsis(fieldLine, HUD_W - 42, (text) => {
                hudFieldLabel.text = text;
                return hudFieldLabel.width;
              });
            }
            const boardProgressPct = hudValues.boardProgress * 100;
            setTextIfChanged(
              hudProgressLabel,
              `${i18n._({ id: "hud.boardProgress", message: "BOARD PROGRESS" })} ${boardProgressPct.toFixed(0)}%`
            );
            setTextIfChanged(hudDiceLabel, s.lastRoll ? `${s.lastRoll}` : "");
            hudLastRollCaption.visible = Boolean(s.lastRoll);
            hudLastRollCaption.x = hudDiceLabel.x - hudDiceLabel.width - 8;
            setTextIfChanged(hudDiceMetaLabel, formatHudDiceMeta(currentPlayer));
            setTextIfChanged(
              hudScoreLabel,
              `${i18n._({ id: "hud.score", message: "SCORE" })} ${currentPlayer?.score ?? 0}`
            );
            setTextIfChanged(
              hudMoneyLabel,
              `${i18n._({ id: "hud.money", message: "MONEY" })} $${currentPlayer?.money ?? 0}`
            );
            setTextIfChanged(
              hudHighscoreLabel,
              `${i18n._({ id: "hud.best", message: "BEST" })} ${s.highscore}`
            );
            const elapsedSec =
              completedElapsedSecRef.current ??
              Math.max(0, Math.floor((nowMsRef.current - sessionStartedAtMs) / 1000));
            setTextIfChanged(
              hudTimeLabel,
              `${i18n._({ id: "hud.time", message: "TIME" })} ${formatDurationLabel(elapsedSec)}`
            );
            setTextIfChanged(hudEffectsLabel, formatHudActiveEffects(currentPlayer));
            setTextIfChanged(
              hudProbabilityLabel,
              `${i18n._({ id: "hud.intermediary", message: "INTERMEDIARY" })} ${(s.intermediaryProbability * 100).toFixed(0)}%`
            );
            setTextIfChanged(
              hudAntiPerkProbabilityLabel,
              `${i18n._({ id: "hud.antiPerk", message: "ANTI-PERK" })} ${(s.antiPerkProbability * 100).toFixed(0)}%`
            );
            const topLog = s.log[0] ?? "";
            if (topLog !== lastTopLog) {
              lastTopLog = topLog;
              if (topLog.startsWith("Round finished.")) {
                const rewardMatch = topLog.match(/\+\$(\d+), \+(\d+) score/);
                roundRewardMoney = Number(
                  rewardMatch?.[1] ?? s.config.economy.moneyPerCompletedRound
                );
                roundRewardScore = Number(
                  rewardMatch?.[2] ?? s.config.economy.scorePerCompletedRound
                );
                roundRewardNextMoney = currentPlayer?.money ?? roundRewardMoney;
                roundRewardNextScore = currentPlayer?.score ?? roundRewardScore;
                roundRewardPrevMoney = Math.max(0, roundRewardNextMoney - roundRewardMoney);
                roundRewardPrevScore = Math.max(0, roundRewardNextScore - roundRewardScore);
                roundRewardLastTickStep = -1;
                roundRewardStart = t;
                playRoundRewardSound();
              }
            }

            // ── Buttons ───────────────────────────────────────────────────────────
            const canRoll =
              s.sessionPhase === "normal" &&
              phase.kind === "idle" &&
              !s.pendingPathChoice &&
              !s.pendingPerkSelection &&
              (!s.queuedRound || Boolean(s.queuedRound.skippable)) &&
              !s.activeRound;
            const hasRound = !!s.activeRound;
            const canStartQueuedRound =
              phase.kind === "idle" && !!s.queuedRound && !s.pendingPerkSelection && !s.activeRound;

            const canFinishRound = hasRound && phase.kind === "idle";
            const dockButtons: DockButtonId[] = [];
            if (canRoll) dockButtons.push("roll");
            if (canStartQueuedRound) dockButtons.push("start");
            if (canFinishRound) dockButtons.push("finish");
            layoutBottomDock(dockButtons);

            // The A / Space hint goes only on the action they actually trigger: the focused
            // dock action when Roll Dice and Play are both offered (Roll Dice by default).
            const primaryHintTarget: DockButtonId | null =
              canRoll && canStartQueuedRound && dockFocusRef.current === "start"
                ? "start"
                : canRoll
                  ? "roll"
                  : canStartQueuedRound
                    ? "start"
                    : canFinishRound
                      ? "finish"
                      : null;
            // Hints and the focus ring only while the dock owns Space / A (not while a DOM
            // control such as Options has keyboard focus).
            const dockOwnsInput = isBoardOwningKeyboard(containerRef.current);
            const primaryHint = !dockOwnsInput
              ? ""
              : shouldShowControllerPromptsRef.current
                ? " (A)"
                : " (SPACE)";
            // The other dock action shows how to switch to it (controller: in the legend).
            const switchHint =
              dockOwnsInput &&
              canRoll &&
              canStartQueuedRound &&
              !shouldShowControllerPromptsRef.current
                ? " (Q/E)"
                : "";
            const hintFor = (id: DockButtonId) =>
              primaryHintTarget === id ? primaryHint : id !== "finish" ? switchHint : "";
            setTextIfChanged(
              rollBtnLabel,
              `${i18n._({ id: "game.btn.rollDice.short", message: "ROLL DICE" })}${hintFor("roll")}`
            );
            setTextIfChanged(
              finishLabel,
              `${i18n._({ id: "game.btn.finishRound", message: "FINISH ROUND" })}${hintFor("finish")}`
            );
            setTextIfChanged(
              startRoundLabel,
              `${s.queuedRound?.skippable ? i18n._({ id: "game.btn.play", message: "PLAY" }) : i18n._({ id: "game.btn.startVideo", message: "START VIDEO" })}${hintFor("start")}`
            );

            if (previousCanRoll !== canRoll) {
              previousCanRoll = canRoll;
              rollBtn.visible = canRoll;
              rollBtnLabel.visible = canRoll;
            }
            // With two dock actions, a white ring marks the one A / Space will trigger.
            const showDockFocusRing = canRoll && canStartQueuedRound && dockOwnsInput;
            if (canRoll) {
              drawRollBtn(
                rollPressed,
                rollHovered,
                showDockFocusRing && primaryHintTarget === "roll"
              );
            }
            if (previousCanStartQueuedRound !== canStartQueuedRound) {
              previousCanStartQueuedRound = canStartQueuedRound;
              startRoundBtn.visible = canStartQueuedRound;
              startRoundLabel.visible = canStartQueuedRound;
            }
            if (canStartQueuedRound) {
              drawStartRoundBtn(startHovered, showDockFocusRing && primaryHintTarget === "start");
            }
            if (previousCanFinishRound !== canFinishRound) {
              previousCanFinishRound = canFinishRound;
              finishBtn.visible = canFinishRound;
              finishLabel.visible = canFinishRound;
            }
            if (canFinishRound) {
              drawFinishBtn(finishHovered);
            }

            // ── Dice overlay ─────────────────────────────────────────────────────
            diceFx.clear();
            // Visibility is assigned once per frame with its final value: toggling it off and
            // on again in the same frame makes Pixi rebuild the whole stage's render batches.
            bigDiceText.visible = phase.kind === "rollingDice" || phase.kind === "diceResultReveal";

            if (phase.kind === "rollingDice") {
              const pct = phase.elapsed / DICE_ROLL_DURATION;
              drawDiceOverlay(
                diceFx.begin(),
                W / 2,
                H / 2,
                phase.displayValue,
                pct,
                W,
                H,
                uiPalette
              );
              setTextIfChanged(bigDiceText, `${phase.displayValue}`);
              // Harmonic shake looks energetic without noisy jitter.
              const shake = 7 * Math.pow(1 - Math.min(1, pct), 1.7);
              bigDiceText.x = W / 2 + Math.sin(t * 44) * shake;
              bigDiceText.y = H / 2 + Math.cos(t * 37) * shake * 0.62;
              // Charge up then settle toward final value.
              const charge = Math.sin(Math.min(1, pct) * Math.PI);
              bigDiceText.scale.set(0.96 + charge * 0.22 + (1 - Math.min(1, pct)) * 0.08);
            }
            if (phase.kind === "diceResultReveal") {
              const pct = Math.min(1, phase.elapsed / DICE_RESULT_REVEAL_DURATION);
              drawDiceResultOverlay(
                diceFx.begin(),
                W / 2,
                H / 2,
                phase.value,
                pct,
                W,
                H,
                uiPalette
              );
              setTextIfChanged(bigDiceText, `${phase.value}`);
              bigDiceText.x = W / 2;
              bigDiceText.y = H / 2;
              const entry = easeOutBack(Math.min(1, pct * 1.25));
              const pulse = Math.sin(pct * Math.PI * 5) * (1 - pct) * 0.08;
              bigDiceText.scale.set(1.12 + entry * 0.24 + pulse);
            }

            const autoRollRemaining = nextAutoRollInSecRef.current;
            const autoRollPauseSec =
              typeof autoRollRemaining === "number" && Number.isFinite(autoRollRemaining)
                ? resolveEffectiveRestPauseSec(s)
                : Number.NaN;
            let showAutoRollPill = false;
            let showRollAutoBar = false;
            if (
              typeof autoRollRemaining === "number" &&
              Number.isFinite(autoRollRemaining) &&
              Number.isFinite(autoRollPauseSec)
            ) {
              const timeNorm = Math.max(
                0,
                Math.min(1, autoRollRemaining / Math.max(0.1, autoRollPauseSec))
              );
              const pulse = 0.6 + 0.4 * Math.sin(t * 5);
              if (autoRollHidden && rollBtn.visible) {
                // No room for the pill: draw the countdown as a thin bar on top of the Roll Dice
                // fill (above the button, below its label).
                showRollAutoBar = true;
                const barFillW = Math.round((rollBtnW - 16) * timeNorm * 4) / 4;
                rollAutoBarGate.run(`${rollBtnX},${rollBtnY},${barFillW}`, () => {
                  const bar = rollAutoBar.begin();
                  bar.clear();
                  bar.roundRect(rollBtnX + 8, rollBtnY + rollBtnH - 7, rollBtnW - 16, 3, 1.5);
                  bar.fill({ color: 0x000000, alpha: 0.35 });
                  bar.roundRect(rollBtnX + 8, rollBtnY + rollBtnH - 7, barFillW, 3, 1.5);
                  bar.fill({ color: rollTextColor, alpha: 0.85 });
                });
              }
              const panelW = autoRollPanelW;
              const panelH = autoRollPanelH;
              const panelX = autoRollPanelX;
              const panelY = autoRollPanelY;

              if (!autoRollHidden) {
                showAutoRollPill = true;
                const barX = panelX + 12;
                const barY = panelY + panelH / 2 + 6;
                const barW = panelW - 24;
                const barH = 5;
                autoRollPanelGate.run(`${panelX},${panelY},${panelW},${panelH}`, () => {
                  autoRollPanelG.clear();
                  autoRollPanelG.roundRect(panelX, panelY, panelW, panelH, 12);
                  autoRollPanelG.fill({ color: uiPalette.panelBg, alpha: 0.88 });
                  // The pulsing outline is its own shape (faded below); it lies on the panel
                  // edge, outside the bar track, so the stacking order is unchanged.
                  autoRollOutlineG.clear();
                  autoRollOutlineG.roundRect(panelX, panelY, panelW, panelH, 12);
                  autoRollOutlineG.stroke({ color: uiPalette.secondary, alpha: 1, width: 1.3 });
                  autoRollPanelG.roundRect(barX, barY, barW, barH, 2.5);
                  autoRollPanelG.fill({
                    color: blendColor(uiPalette.panelBg, 0x000000, 0.22),
                    alpha: 0.95,
                  });
                  autoRollBarFillGate.invalidate();
                });
                autoRollOutlineG.alpha = 0.4 + pulse * 0.25;
                const barFillW = Math.round(barW * timeNorm * 4) / 4;
                autoRollBarFillGate.run(`${barFillW}`, () => {
                  autoRollBarFillG.clear();
                  autoRollBarFillG.roundRect(barX, barY, barFillW, barH, 2.5);
                  autoRollBarFillG.fill({ color: uiPalette.secondary, alpha: 0.9 });
                });

                autoRollLabel.x = panelX + panelW / 2;
                autoRollLabel.y = panelY + panelH / 2 - 6;
                setTextIfChanged(
                  autoRollLabel,
                  `${i18n._({ id: "hud.autoRoll", message: "NEXT AUTO ROLL IN" })} ${autoRollRemaining.toFixed(1)}s`
                );
                // Shrink long translations so the label stays inside the pill.
                const maxLabelW = panelW - 20;
                const naturalLabelW = autoRollLabel.width / (autoRollLabel.scale.x || 1);
                autoRollLabel.scale.set(naturalLabelW > maxLabelW ? maxLabelW / naturalLabelW : 1);
              }
            }
            autoRollPillContainer.visible = showAutoRollPill;
            autoRollLabel.visible = showAutoRollPill;
            if (!showRollAutoBar) {
              rollAutoBar.clear();
              rollAutoBarGate.invalidate();
            }

            rewardFx.clear();
            rewardTitleLabel.visible = showRoundReward;
            rewardMoneyLabel.visible = showRoundReward;
            rewardScoreLabel.visible = showRoundReward;
            rewardTotalMoneyLabel.visible = showRoundReward;
            rewardTotalScoreLabel.visible = showRoundReward;
            if (showRoundReward) {
              const rewardProgress = clampNum(roundRewardElapsed / ROUND_REWARD_FX_DURATION, 0, 1);
              const rewardFadeIn = clampNum(rewardProgress / 0.16, 0, 1);
              const rewardFadeOut = clampNum((1 - rewardProgress) / 0.34, 0, 1);
              const rewardAlpha = Math.min(rewardFadeIn, rewardFadeOut);
              const rise = (1 - rewardProgress) * 24;
              const pop = easeOutBack(Math.min(1, rewardProgress * 1.4));
              const pulse = 0.5 + 0.5 * Math.sin(rewardProgress * Math.PI * 11);
              const countProgress = easeOutCubic(clampNum(rewardProgress / 0.74, 0, 1));
              const countingMoney = Math.round(
                lerp(roundRewardPrevMoney, roundRewardNextMoney, countProgress)
              );
              const countingScore = Math.round(
                lerp(roundRewardPrevScore, roundRewardNextScore, countProgress)
              );
              const tickStep = Math.floor(countProgress * 10);
              if (tickStep > roundRewardLastTickStep) {
                roundRewardLastTickStep = tickStep;
                if (tickStep > 0 && tickStep < 10) {
                  playRoundRewardTickSound();
                }
              }

              drawRoundRewardOverlay(rewardFx.begin(), W, H, roundRewardElapsed);
              rewardFxG.alpha = rewardAlpha;

              setTextIfChanged(
                rewardTitleLabel,
                i18n._({ id: "game.reward.title", message: "ROUND COMPLETE" })
              );
              rewardTitleLabel.alpha = rewardAlpha;
              rewardTitleLabel.x = W / 2;
              rewardTitleLabel.y = H * 0.29 - rise * 0.6;
              rewardTitleLabel.scale.set(0.9 + pop * 0.12 + pulse * 0.03);

              setTextIfChanged(rewardMoneyLabel, `+$${roundRewardMoney}`);
              rewardMoneyLabel.alpha = rewardAlpha;
              rewardMoneyLabel.x = W / 2;
              rewardMoneyLabel.y = H * 0.4 - rise;
              rewardMoneyLabel.scale.set(0.92 + pop * 0.2 + pulse * 0.05);

              setTextIfChanged(
                rewardScoreLabel,
                `+${roundRewardScore} ${i18n._({ id: "game.reward.score", message: "SCORE" })}`
              );
              rewardScoreLabel.alpha = rewardAlpha;
              rewardScoreLabel.x = W / 2;
              rewardScoreLabel.y = H * 0.49 - rise * 0.8;
              rewardScoreLabel.scale.set(0.92 + pop * 0.16 + pulse * 0.03);

              setTextIfChanged(
                rewardTotalMoneyLabel,
                `${i18n._({ id: "game.reward.newMoneyTotal", message: "NEW MONEY TOTAL" })}: $${countingMoney}`
              );
              rewardTotalMoneyLabel.alpha = rewardAlpha;
              rewardTotalMoneyLabel.x = W / 2;
              rewardTotalMoneyLabel.y = H * 0.58 - rise * 0.5;
              rewardTotalMoneyLabel.scale.set(0.94 + pop * 0.08);

              setTextIfChanged(
                rewardTotalScoreLabel,
                `${i18n._({ id: "game.reward.newScoreTotal", message: "NEW SCORE TOTAL" })}: ${countingScore}`
              );
              rewardTotalScoreLabel.alpha = rewardAlpha;
              rewardTotalScoreLabel.x = W / 2;
              rewardTotalScoreLabel.y = H * 0.63 - rise * 0.4;
              rewardTotalScoreLabel.scale.set(0.94 + pop * 0.08);
            } else {
              roundRewardLastTickStep = -1;
            }
            previousShowRoundReward = showRoundReward;

            // ── Perk modal ────────────────────────────────────────────────────────
            const showPerks =
              (phase.kind === "perkReveal" || phase.kind === "idle") && !!s.pendingPerkSelection;
            perkHeaderLabel.visible = showPerks;

            const perkOptions = s.pendingPerkSelection?.options ?? [];
            const numPerks = perkOptions.length;
            const naturalPerkW = numPerks * PERK_CARD_W + Math.max(0, numPerks - 1) * PERK_CARD_GAP;
            const availablePerkW = Math.max(0, W - PERK_VIEWPORT_SIDE_PAD);
            const perkCardScale =
              naturalPerkW > 0
                ? Math.max(PERK_MIN_CARD_SCALE, Math.min(1, availablePerkW / naturalPerkW))
                : 1;
            const scaledCardW = PERK_CARD_W * perkCardScale;
            const scaledCardGap = PERK_CARD_GAP * perkCardScale;
            const totalPerkW = numPerks * scaledCardW + Math.max(0, numPerks - 1) * scaledCardGap;
            const perkStartX = W / 2 - totalPerkW / 2;
            const perkY = H * 0.32;

            // Reveal animation: use PERK_REVEAL_DURATION constant
            let perkRevealT = 1;
            if (phase.kind === "perkReveal") {
              perkRevealT = Math.min(1, phase.elapsed / PERK_REVEAL_DURATION);
            }

            for (let pi = 0; pi < MAX_PERKS; pi++) {
              const perk = perkOptions[pi];
              const card = perkCards[pi];
              const cardG = perkCardGs[pi];
              if (!card || !cardG) continue;

              if (!perk || !showPerks) {
                card.visible = false;
                perkCardOptionIds[pi] = null;
                continue;
              }

              card.visible = true;
              card.scale.set(perkCardScale);
              perkCardOptionIds[pi] = perk.id;
              const cardX = perkStartX + pi * (scaledCardW + scaledCardGap);
              const slideY = lerp(-60, 0, easeOutBack(perkRevealT));
              card.x = cardX;
              card.y = perkY + slideY;
              const canAfford = (currentPlayer?.money ?? 0) >= perk.cost;
              const rarity = resolvePerkRarity(perk);
              const rarityMeta = PERK_RARITY_META[rarity];
              const isControllerSelected = controllerPerkSelectionIndexRef.current === pi;
              card.alpha = perkRevealT * (canAfford ? 1 : 0.6);
              card.cursor = canAfford ? "pointer" : "not-allowed";
              card.eventMode = canAfford ? "static" : "none";

              const directLabel =
                applyPerkDirectlyRef.current && perk.kind === "perk"
                  ? i18n._({ id: "game.perk.directApply", message: "Direct apply" })
                  : applyPerkDirectlyRef.current && perk.kind === "antiPerk"
                    ? i18n._({ id: "game.perk.selfApply", message: "Self-apply" })
                    : i18n._({ id: "game.perk.storedInInventory", message: "Stored in inventory" });
              const nameT = perkNameTs[pi];
              const descT = perkDescTs[pi];
              const effectT = perkEffectTs[pi];
              const rarityT = perkRarityBadgeTs[pi];
              const cardGate = perkCardGates[pi];
              if (!nameT || !descT || !effectT || !rarityT || !cardGate) continue;
              // The card face (shapes and texts) is rebuilt only when its content changes;
              // setting texts or text styles every frame re-renders their textures.
              cardGate.run(
                `${perk.id}|${perk.cost}|${canAfford}|${isControllerSelected}|${directLabel}`,
                () => {
                  cardG.clear();
                  cardG.roundRect(0, 0, PERK_CARD_W, PERK_CARD_H, 14);
                  cardG.fill({ color: 0x0d0d2e, alpha: 0.97 });
                  cardG.stroke({ color: rarityMeta.pixi.stroke, alpha: 0.86, width: 2 });

                  if (isControllerSelected) {
                    cardG.roundRect(-8, -8, PERK_CARD_W + 16, PERK_CARD_H + 16, 20);
                    cardG.stroke({ color: 0xe5f9ff, alpha: 0.95, width: 3.2 });
                  }

                  // Subtle glow
                  cardG.roundRect(-4, -4, PERK_CARD_W + 8, PERK_CARD_H + 8, 18);
                  cardG.fill({ color: rarityMeta.pixi.glow, alpha: 0.2 });

                  nameT.text = `${getPerkIconGlyph(perk.iconKey)} ${getPerkDisplayName(perk.id)}`;
                  nameT.style.fill = rarityMeta.pixi.nameText;

                  descT.y = nameT.y + nameT.height + 8;

                  effectT.text = `⚡ ${describePerkEffects(perk)}`;
                  effectT.y = PERK_CARD_H - 48;
                  effectT.style.fill = rarityMeta.pixi.effectText;

                  const costText = `💰 $${perk.cost}${canAfford ? "" : ` (${i18n._({ id: "game.perk.tooExpensive", message: "too expensive" })})`} • ${directLabel}`;
                  descT.text = `${getPerkDescription(perk.id)}\n${costText}`;
                  descT.style.fill = canAfford ? 0xddddee : 0xffb6b6;

                  rarityT.text = getRarityLabel(rarity);
                  rarityT.style.fill = rarityMeta.pixi.badgeText;
                  const badgePaddingX = 8;
                  const badgePaddingY = 4;
                  const badgeWidth = rarityT.width + badgePaddingX * 2;
                  const badgeHeight = rarityT.height + badgePaddingY * 2;
                  const badgeX = PERK_CARD_W - badgeWidth - 12;
                  const badgeY = 12;
                  cardG.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, 7);
                  cardG.fill({ color: rarityMeta.pixi.badgeFill, alpha: 0.9 });
                  cardG.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, 7);
                  cardG.stroke({ color: rarityMeta.pixi.badgeStroke, alpha: 0.8, width: 1.2 });
                  rarityT.x = badgeX + badgeWidth / 2;
                  rarityT.y = badgeY + badgeHeight / 2;
                }
              );
            }

            const skipBtnW = Math.min(PERK_SKIP_BTN_W, Math.max(220, W - PERK_VIEWPORT_SIDE_PAD));
            const skipBtnH = PERK_SKIP_BTN_H;
            const skipBtnX = W / 2 - skipBtnW / 2;
            const skipBtnY = perkY + PERK_CARD_H * perkCardScale + 26;
            const skipSelected = controllerPerkSelectionIndexRef.current >= numPerks;
            if (showPerks) {
              skipPerkBtnGate.run(`${skipBtnX},${skipBtnY},${skipBtnW},${skipSelected}`, () => {
                skipPerkBtn.clear();
                skipPerkBtn.roundRect(skipBtnX, skipBtnY, skipBtnW, skipBtnH, 12);
                skipPerkBtn.fill({ color: skipSelected ? 0x4a153f : 0x2a0d28, alpha: 0.96 });
                skipPerkBtn.stroke({
                  color: skipSelected ? 0xffd8ef : 0xff8fd0,
                  alpha: 0.92,
                  width: skipSelected ? 2.8 : 1.8,
                });
              });
              if (!skipPerkBtn.hitArea) {
                skipPerkBtn.hitArea = new Rectangle(skipBtnX, skipBtnY, skipBtnW, skipBtnH);
              } else {
                const hit = skipPerkBtn.hitArea as Rectangle;
                hit.x = skipBtnX;
                hit.y = skipBtnY;
                hit.width = skipBtnW;
                hit.height = skipBtnH;
              }
            }
            skipPerkBtn.visible = showPerks;

            skipPerkLabel.x = W / 2;
            skipPerkLabel.y = skipBtnY + skipBtnH / 2;
            skipPerkLabel.visible = showPerks;

            // Dim background when perk modal is open
            hudLayer.setDim(showPerks, W, H);
            if (showPerks) {
              if (hudLayer.needsPanelRedraw(hudValues, W, hudCompact, roundRewardPulse)) {
                hudLayer.redrawPanel(hudValues, W, uiPalette, roundRewardPulse, hudCompact);
              }
              lastHudRedrawAt = t;
            } else {
              skipPerkBtn.hitArea = null;
              skipPerkBtn.visible = false;
              skipPerkLabel.visible = false;
              if (
                didRoundRewardVisibilityChange &&
                !shouldRedrawHud &&
                hudLayer.needsPanelRedraw(hudValues, W, hudCompact, roundRewardPulse)
              ) {
                hudLayer.redrawPanel(hudValues, W, uiPalette, roundRewardPulse, hudCompact);
                lastHudRedrawAt = t;
              }
            }

            app.render();
            if (!hasReportedReady) {
              hasReportedReady = true;
              onReadyRef.current?.();
            }

            rafId = requestAnimationFrame(renderFrame);
          } catch (error) {
            console.error("Pixi game scene render failed", error);
          }
        };

        const handleVisibilityChange = () => {
          if (document.hidden) {
            if (rafId !== 0) cancelAnimationFrame(rafId);
            rafId = 0;
            return;
          }
          lastFrameTs = performance.now();
          if (rafId === 0) rafId = requestAnimationFrame(renderFrame);
        };
        document.addEventListener("visibilitychange", handleVisibilityChange);
        removeVisibilityListener = () =>
          document.removeEventListener("visibilitychange", handleVisibilityChange);
        if (!document.hidden) {
          rafId = requestAnimationFrame((ts) => {
            if (disposed) return;
            lastFrameTs = ts;
            renderFrame(ts);
          });
        }
      } catch (error) {
        console.error("Pixi game scene init failed", error);
        destroyApp();
      }
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      removeVisibilityListener();
      ro?.disconnect();
      destroyApp();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pixiLayoutKey]);

  const activePathChoiceOption =
    state.pendingPathChoice?.options.find((option) => option.edgeId === highlightedPathEdgeId) ??
    state.pendingPathChoice?.options[0] ??
    null;
  const boardAntiPerkSequence =
    !state.activeRound &&
    !state.pendingPathChoice &&
    !state.pendingPerkSelection &&
    !state.queuedRound &&
    state.sessionPhase === "normal" &&
    currentPlayer
      ? ((["milker", "jackhammer"] as const).find((id) => currentPlayer.antiPerks.includes(id)) ??
        null)
      : null;

  const idleBoardSequence: "no-rest" | null =
    !state.activeRound &&
    !state.queuedRound &&
    state.sessionPhase === "normal" &&
    currentPlayer &&
    !currentPlayer.antiPerks.includes("milker") &&
    !currentPlayer.antiPerks.includes("jackhammer")
      ? currentPlayer.antiPerks.includes("no-rest")
        ? "no-rest"
        : null
      : null;
  useEffect(() => {
    deviceSequenceActiveRef.current = Boolean(boardAntiPerkSequence || idleBoardSequence);
  }, [boardAntiPerkSequence, idleBoardSequence]);
  const isRoundCountdown =
    animPhase.kind === "roundCountdown" || animPhase.kind === "finalRoundChoice";
  const boardOpacity = roundPreviewState.loading
    ? 0.24
    : roundPreviewState.active
      ? 0.52
      : isRoundCountdown
        ? 0.24
        : 1;
  const boardFilter = roundPreviewState.loading
    ? "blur(5px) saturate(0.75) brightness(0.7)"
    : roundPreviewState.active
      ? "blur(2px) saturate(0.9) brightness(0.82)"
      : isRoundCountdown
        ? "blur(8px) saturate(0.68) brightness(0.48)"
        : "none";
  const boardTransform = roundPreviewState.active || isRoundCountdown ? "scale(1.015)" : "scale(1)";

  return (
    <>
      <MapBackgroundMedia
        background={
          state.runtimeMapOverrides.backgroundOverride ?? state.config.mapStyle?.background
        }
        className="z-0"
        containerRef={backgroundParallaxElementRef}
      />
      <div
        ref={containerRef}
        // Focusable only programmatically: holds focus while a dock action is selected.
        tabIndex={-1}
        // The board owns keyboard C (report finish); ControllerProvider must not also map
        // it to gamepad Y (which toggles TheHandy here). The physical Y button is unchanged.
        data-controller-keyboard-c="native"
        style={{
          outline: "none",
          width: "100vw",
          height: "100vh",
          overflow: "hidden",
          display: "block",
          position: "relative",
          zIndex: 1,
          opacity: boardOpacity,
          filter: boardFilter,
          transform: boardTransform,
          transition: "opacity 260ms ease, filter 260ms ease, transform 260ms ease",
        }}
      />
      {animPhase.kind === "finalRoundChoice" && (
        <FinalRoundChoice
          rounds={animPhase.rounds}
          onChoose={handleFinalRoundChoice}
          getAnimPhase={getAnimPhase}
          subscribeAnimPhase={subscribeAnimPhase}
          controller={shouldShowControllerPrompts}
        />
      )}
      {animPhase.kind === "roundCountdown" && (
        <LiveRoundStartTransition
          getAnimPhase={getAnimPhase}
          subscribeAnimPhase={subscribeAnimPhase}
          queuedRound={state.queuedRound}
          player={currentPlayer}
          roadPalette={
            state.queuedRound?.roundTransitionPalette ?? state.config.mapStyle?.roadPalette
          }
        />
      )}
      <RoundVideoOverlay
        roundRecovery={roundRecovery}
        {...buildGameplayRoundVideoOverlayProps({
          activeRound: state.activeRound,
          booruSearchPrompt: intermediaryLoadingPrompt,
          intermediaryLoadingDurationSec,
          intermediaryReturnPauseSec,
          currentPlayer,
          intermediaryProbability: state.intermediaryProbability,
          intermediarySelection: state.config.intermediarySelection,
          disableInterjectionsDuringCumRounds: state.config.disableInterjectionsDuringCumRounds,
          allowPausingDuringFinalCumRound: state.config.allowPausingDuringFinalCumRound,
          installedRounds: overlayInstalledRounds,
          onFinishRound: handleCompleteRound,
          onRequestCum: openBoardFinishConfirmation,
          cumRequestSignal,
          showCumRoundOutcomeMenuOnCumRequest: overlayCumOutcome,
          onOpenOptions: () => setShowOptionsMenu(true),
          onOptionsActionsChange: handleRoundOverlayOptionsActionsChange,
          onDifficultyControlChange: setRoundOverlayDifficultyControl,
          onUiVisibilityChange: onRoundOverlayUiVisibilityChange,
          onPreviewStateChange: handleRoundPreviewStateChange,
          initialShowProgressBarAlways,
          initialShowAntiPerkBeatbar,
          initialShowDisconnectedHapticsStatus,
          allowDebugRoundControls,
          allowTestSkip,
          roadPalette: state.config.mapStyle?.roadPalette,
          onPlaybackTelemetry,
          boardSequence: boardAntiPerkSequence,
          idleBoardSequence,
          continuousMoaningActive: state.activeRoundAudioEffect?.kind === "continuousMoaning",
          onCompleteBoardSequence: (perkId) => {
            if (!currentPlayer) return;
            handleConsumeAntiPerkById({
              playerId: currentPlayer.id,
              perkId,
              reason: `${perkId} finished.`,
            });
          },
          roundControl: {
            limits: state.config.pauseOverflow,
            pauseCharges: Math.max(0, currentPlayer?.roundControl?.pauseCharges ?? 0),
            skipCharges: Math.max(0, currentPlayer?.roundControl?.skipCharges ?? 0),
            pauseDurationMs: Math.max(1000, currentPlayer?.roundControl?.pauseDurationMs ?? 15_000),
            onUsePause: () => {
              if (!currentPlayer) return;
              handleUseRoundControl({ playerId: currentPlayer.id, control: "pause" });
            },
            onUseSkip: () => {
              if (!currentPlayer) return;
              handleUseRoundControl({ playerId: currentPlayer.id, control: "skip" });
            },
          },
        })}
        shortcutsSuspended={topGameDialog !== null}
        deferManualLossAnnotation
        manualLossSignal={manualLossSignal}
        resumeAfterReportSignal={resumeAfterReportSignal}
      />
      <AntiPerkAlert
        hits={recentAntiPerkHits}
        paused={Boolean(
          topGameDialog || showPerkInventoryMenu || showDevPerkMenuModal || lobbyPanel
        )}
        playback={Boolean(state.activeRound || boardAntiPerkSequence)}
      />
      {handyNotification && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-6 z-[142] -translate-x-1/2"
        >
          <div className="rounded-xl border border-cyan-300/45 bg-zinc-950/92 px-4 py-2 text-sm font-semibold text-cyan-100 shadow-2xl backdrop-blur">
            {handyNotification}
          </div>
        </div>
      )}

      {!hideInventoryButton &&
        !state.activeRound &&
        !isRoundCountdown &&
        state.sessionPhase !== "completed" &&
        !state.pendingPerkSelection && (
          <InventoryDockButton
            ref={setLeftControlsElement}
            count={currentPlayerInventory.length}
            isOpen={showPerkInventoryMenu}
            onClick={() => setShowPerkInventoryMenu(true)}
            position={boardAntiPerkSequence || idleBoardSequence ? "video-view" : "default"}
          />
        )}
      {!state.activeRound &&
        !isRoundCountdown &&
        state.sessionPhase !== "completed" &&
        !state.pendingPerkSelection && (
          <div
            ref={setRightControlsElement}
            className={`pointer-events-none fixed bottom-4 right-4 flex gap-2 ${lobbyPanel ? "z-[116]" : "z-[96]"}`}
          >
            {handyConnected && (
              <button
                type="button"
                className="pointer-events-auto flex h-12 items-center rounded-lg border border-rose-400/70 bg-rose-500/35 px-4 text-sm font-semibold text-rose-100 backdrop-blur transition-colors hover:bg-rose-500/45"
                onClick={() => {
                  handleHandyManualToggle();
                }}
                data-controller-focus-id="game-handy-toggle"
                data-controller-initial="true"
              >
                {handyManuallyStopped ? t`Resume Handy` : t`Force Stop Handy`}
              </button>
            )}
            <button
              type="button"
              className="pointer-events-auto flex h-12 items-center rounded-lg border border-rose-400/60 bg-zinc-950/80 px-4 text-sm font-semibold text-rose-200 backdrop-blur transition-colors hover:border-rose-300/80 hover:bg-rose-500/15"
              onClick={() => requestCumConfirmation()}
              disabled={Boolean(lobbyPanel)}
              data-controller-focus-id="game-cum-open"
              title={sfwMode ? t`Report finish (C)` : t`Cum (C)`}
            >
              {/* Safe Mode would abbreviate "Cum (C)" to an unreadable "C (C)"; use a neutral SFW label. */}
              {sfwMode ? t`Report finish (C)` : t`Cum (C)`}
            </button>
            <button
              type="button"
              className="pointer-events-auto flex h-12 items-center rounded-lg border border-indigo-300/55 bg-zinc-950/88 px-4 text-sm font-semibold text-indigo-100 backdrop-blur transition-colors hover:bg-zinc-900"
              onClick={() => setShowOptionsMenu(true)}
              disabled={Boolean(lobbyPanel)}
              data-controller-focus-id="game-options-open"
            >
              {t`Options`}
            </button>
          </div>
        )}
      {state.pendingPerkSelection && onApplyPerkDirectlyChange && (
        <div
          className="pointer-events-auto fixed left-1/2 top-6 z-[95] -translate-x-1/2 rounded-xl border border-cyan-300/45 bg-zinc-950/90 px-4 py-2 text-sm text-cyan-100 backdrop-blur"
          data-controller-skip="true"
        >
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={applyPerkDirectly}
              onChange={(event) => onApplyPerkDirectlyChange(event.target.checked)}
              className="h-4 w-4 accent-cyan-300"
            />
            <span>{t`Apply directly`}</span>
          </label>
        </div>
      )}
      {!hideInventoryButton && showPerkInventoryMenu && currentPlayer && (
        <div className="pointer-events-none fixed inset-0 z-[141] flex items-center justify-center bg-black/60 px-4">
          <div className="pointer-events-auto w-full max-w-5xl">
            <div className="flex items-start justify-between gap-4">
              <button
                type="button"
                className="absolute right-7 top-5 z-[1] rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-sm text-zinc-100 backdrop-blur hover:border-zinc-300"
                onClick={() => setShowPerkInventoryMenu(false)}
                data-controller-focus-id="game-inventory-close"
                data-controller-initial="true"
                data-controller-back="true"
              >
                {t`Close`}
              </button>
            </div>
            <PerkInventoryPanel
              title={t`Perk Inventory`}
              subtitle={t`Apply stored perks to your run or clear out items you do not want to keep.`}
              inventory={currentPlayerInventory}
              activeEffects={currentPlayerActiveEffects}
              selectedItemId={selectedInventoryItemId}
              onSelectItem={setSelectedInventoryItemId}
              onUseSelectedItem={(item) => {
                if (item.kind !== "perk") return;
                handleApplyInventoryItemToSelfRef.current({
                  playerId: currentPlayer.id,
                  itemId: item.itemId,
                });
              }}
              onDiscardSelectedItem={(item) => {
                handleConsumeInventoryItemRef.current({
                  playerId: currentPlayer.id,
                  itemId: item.itemId,
                  reason: `${t`Discarded item`}: ${item.name}.`,
                });
              }}
              useActionLabel={t`Apply Perk`}
              useDisabled={
                !currentPlayerInventory.some(
                  (item) => item.itemId === selectedInventoryItemId && item.kind === "perk"
                )
              }
              useDisabledReason={
                currentPlayerInventory.some(
                  (item) => item.itemId === selectedInventoryItemId && item.kind === "antiPerk"
                )
                  ? t`Anti-perk items cannot be applied to yourself in singleplayer.`
                  : null
              }
              emptyStateLabel={t`No stored perks yet.`}
              headerBadge={`${t`Score`} ${currentPlayer.score}`}
              applyDirectly={applyPerkDirectly}
              onApplyDirectlyChange={onApplyPerkDirectlyChange}
            />
          </div>
        </div>
      )}
      {state.pendingCumPointChoice && (
        <div className="pointer-events-none fixed inset-0 z-[190] flex items-center justify-center bg-black/65 px-4">
          <div className="pointer-events-auto w-full max-w-lg rounded-3xl border border-fuchsia-300/40 bg-[linear-gradient(145deg,rgba(35,8,40,0.97),rgba(18,8,30,0.98))] p-6 text-zinc-100 shadow-[0_0_70px_rgba(217,70,239,0.2)] backdrop-blur-xl">
            <p className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.25em] text-fuchsia-200/80">
              <Trans>Cum Point</Trans>
            </p>
            <h2 className="mt-2 text-2xl font-black">
              <Trans>Save here and finish for now?</Trans>
            </h2>
            <p className="mt-2 text-sm text-zinc-300">
              <Trans>
                Play a configured Cum Round and end this session. Your checkpoint remains ready to
                resume later.
              </Trans>
            </p>
            {cumPointSaveError && (
              <p className="mt-3 rounded-lg border border-rose-300/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
                {cumPointSaveError}
              </p>
            )}
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={cumPointSavePending}
                onClick={() => void confirmCumPoint()}
                className="rounded-xl border border-fuchsia-300/55 bg-fuchsia-500/25 px-4 py-3 text-sm font-bold text-fuchsia-50 hover:bg-fuchsia-500/40 disabled:cursor-wait disabled:opacity-60"
              >
                {cumPointSavePending ? (
                  <Trans>Saving checkpoint…</Trans>
                ) : (
                  <Trans>Cum & save here</Trans>
                )}
              </button>
              <button
                type="button"
                disabled={cumPointSavePending}
                onClick={() => {
                  setCumPointSaveError(null);
                  handleDeclineCumPoint();
                }}
                className="rounded-xl border border-zinc-600/60 bg-zinc-900/70 px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-60"
              >
                <Trans>Keep playing</Trans>
              </button>
            </div>
          </div>
        </div>
      )}
      {state.pendingPathChoice && (
        <div
          ref={choicePanel}
          className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[97] flex justify-center px-4"
        >
          <div className="pointer-events-auto max-h-[38vh] overflow-y-auto w-full max-w-5xl rounded-[24px] border border-amber-200/30 bg-[linear-gradient(135deg,rgba(10,18,31,0.88),rgba(17,27,46,0.96))] p-4 shadow-[0_30px_90px_rgba(0,0,0,0.45)] backdrop-blur-xl">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.22em] text-amber-200/80">
                  {t`Split Ahead`}
                </div>
                <h2 className="mt-1 text-xl font-black tracking-[0.04em] text-white">
                  {t`Choose your route`}
                </h2>
                <p className="mt-1 text-sm text-slate-200/85">
                  {t`Hover or focus to preview. Select a route or glowing tile to move.`}
                </p>
              </div>
              <div className="self-start rounded-full border border-amber-300/35 bg-amber-300/10 px-4 py-2 font-[family-name:var(--font-jetbrains-mono)] text-xs uppercase tracking-[0.18em] text-amber-100">
                {pathChoiceRemainingMs !== null
                  ? `${t`Auto-pick in`} ${(pathChoiceRemainingMs / 1000).toFixed(1)}s`
                  : t`Auto-pick pending`}
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 md:grid-cols-3">
              {state.pendingPathChoice.options.map((option, index) => {
                const isActive = option.edgeId === activePathChoiceOption?.edgeId;
                const previewLength = pendingPathPreviewByEdgeId[option.edgeId]?.length ?? 0;
                const roundTitle = roundNames.get(option.toNodeId);
                return (
                  <button
                    key={option.edgeId}
                    type="button"
                    onClick={() => handleSelectPathEdgeRef.current(option.edgeId)}
                    onMouseEnter={() => setHighlightedPathEdgeId(option.edgeId)}
                    onFocus={() => setHighlightedPathEdgeId(option.edgeId)}
                    className={`min-w-0 rounded-2xl border px-3 py-2 text-left transition-all duration-150 ${
                      isActive
                        ? "border-amber-200/70 bg-amber-300/12 text-white shadow-[0_0_0_1px_rgba(253,224,71,0.28)]"
                        : "border-slate-300/15 bg-slate-950/40 text-slate-100 hover:border-cyan-200/45 hover:bg-slate-900/70"
                    }`}
                    data-controller-focus-id={`game-path-${option.edgeId}`}
                    data-controller-initial={index === 0 ? "true" : undefined}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.18em] text-cyan-100/70">
                          {t`Route`} {index + 1}
                        </div>
                        <div
                          title={option.label ?? option.toFieldName}
                          className="mt-1 line-clamp-2 text-base font-bold [overflow-wrap:anywhere]"
                        >
                          {option.label ?? option.toFieldName}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold uppercase tracking-[0.1em] ${isActive ? "bg-amber-200/20 text-amber-100" : "bg-slate-200/10 text-slate-200/80"}`}
                      >
                        {t`Choose`} →
                      </div>
                    </div>
                    <div
                      title={option.toFieldName}
                      className={
                        option.label ? "mt-1 truncate text-sm text-slate-200/88" : "sr-only"
                      }
                    >
                      {t`Destination:`}{" "}
                      <span className="font-semibold text-white">{option.toFieldName}</span>
                    </div>
                    {roundTitle &&
                      roundTitle !== option.toFieldName &&
                      roundTitle !== option.label && (
                        <div className="mt-1 break-words text-base font-bold text-amber-100">
                          {roundTitle}
                        </div>
                      )}
                    <div className="mt-1 text-xs font-medium text-slate-300">
                      {option.gateCost > 0
                        ? `${t`Gate cost`} $${option.gateCost}`
                        : t`No gate cost`}
                      {previewLength > 1 ? ` • ${previewLength} ${t`visible steps`}` : ""}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {state.pendingPathChoice && activePathChoiceOption && (
        <div
          className="pointer-events-none fixed top-5 left-0 z-[51] flex justify-center px-4"
          style={{ right: HUD_W + HUD_MARGIN }}
        >
          <div className="min-w-0 max-w-[26rem] rounded-full border border-cyan-200/35 bg-slate-950/78 px-4 py-2 text-center shadow-xl backdrop-blur-md">
            <div className="font-[family-name:var(--font-jetbrains-mono)] text-[10px] uppercase tracking-[0.22em] text-cyan-100/70">
              {t`Current Preview`}
            </div>
            <div className="mt-1 truncate text-sm font-semibold text-white">
              {activePathChoiceOption.label ??
                roundNames.get(activePathChoiceOption.toNodeId) ??
                activePathChoiceOption.toFieldName}
              {activePathChoiceOption.gateCost > 0
                ? ` • $${activePathChoiceOption.gateCost}`
                : ` • ${t`Free`}`}
            </div>
          </div>
        </div>
      )}
      {showNonCumOutcomeMenu && (
        <div className="pointer-events-auto fixed inset-0 z-[200] flex items-center justify-center bg-black/80 px-4">
          <div
            ref={nonCumOutcomeDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="non-cum-outcome-title"
            aria-describedby="non-cum-outcome-description"
            className="pointer-events-auto w-full max-w-xl rounded-2xl border border-rose-300/45 bg-[linear-gradient(145deg,rgba(38,6,6,0.96),rgba(36,8,8,0.96))] p-6 text-zinc-100 shadow-[0_0_55px_rgba(248,56,56,0.25)] backdrop-blur-xl"
          >
            <p className="font-[family-name:var(--font-jetbrains-mono)] text-[11px] uppercase tracking-[0.28em] text-rose-200/85">
              {t`Self-Reported Finish`}
            </p>
            <h3
              id="non-cum-outcome-title"
              className="mt-2 text-2xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-rose-100 via-red-100 to-orange-100"
            >
              {sfwMode ? t`Report finish?` : t`Did you cum?`}
            </h3>
            <p id="non-cum-outcome-description" className="mt-2 text-sm text-zinc-200/90">
              {sfwMode
                ? t`This round does not allow finishing. Reporting a finish now immediately ends the round and the entire game as a loss.`
                : t`Confirm your orgasm. Because this is not a cum round, this will immediately end the round and the entire game as a loss.`}
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                ref={nonCumOutcomeCancelRef}
                type="button"
                className="rounded-lg border border-zinc-300/35 bg-zinc-500/10 px-4 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-500/20"
                onClick={cancelBoardFinishConfirmation}
                data-controller-focus-id="non-cum-outcome-close"
                data-controller-initial="true"
                data-controller-back="true"
              >
                {t`Cancel`}
              </button>
              <button
                type="button"
                className="rounded-lg border border-rose-300/60 bg-rose-500/25 px-4 py-2.5 text-sm font-semibold text-rose-100 hover:bg-rose-500/40"
                onClick={() => {
                  setShowNonCumOutcomeMenu(false);
                  handleSelfReportedCum();
                }}
                data-controller-focus-id="non-cum-outcome-came"
              >
                {t`End run as a loss`}
              </button>
            </div>
          </div>
        </div>
      )}
      {showOptionsMenu && (
        <div className="pointer-events-auto fixed inset-0 z-[141] flex items-center justify-center bg-black/60 px-4">
          <div
            ref={optionsDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={t`Options`}
            className="pointer-events-auto max-h-[calc(100vh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-indigo-300/45 bg-zinc-950/95 p-5 shadow-2xl"
          >
            <div
              inert={confirmingGiveUp}
              aria-hidden={confirmingGiveUp || undefined}
              className={`flex items-start justify-between gap-3 transition-opacity ${confirmingGiveUp ? "opacity-40" : ""}`}
            >
              <div>
                <h2 className="text-lg font-bold text-indigo-100">{t`Options`}</h2>
                <p className="mt-1 text-sm text-zinc-300">
                  {typeof nextAutoRollInSec === "number" && Number.isFinite(nextAutoRollInSec)
                    ? t`Auto-roll keeps running.`
                    : t`The game keeps running in the background.`}
                </p>
              </div>
              <button
                type="button"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-600 bg-zinc-900 text-lg leading-none text-zinc-300 hover:border-zinc-400 hover:text-white"
                onClick={() => setShowOptionsMenu(false)}
                aria-label={t`Close options (Esc)`}
                title={t`Close options (Esc)`}
                data-controller-focus-id="game-options-close"
                data-controller-back="true"
              >
                ×
              </button>
            </div>

            <div
              inert={confirmingGiveUp}
              aria-hidden={confirmingGiveUp || undefined}
              className={`mt-4 space-y-2 transition-opacity ${confirmingGiveUp ? "opacity-40" : ""}`}
            >
              <button
                type="button"
                className="w-full rounded-lg border border-cyan-400/60 bg-cyan-500/15 px-3 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-500/25"
                onClick={() => {
                  setShowOptionsMenu(false);
                  if (onOpenInventory) onOpenInventory();
                  else setShowPerkInventoryMenu(true);
                }}
                data-controller-focus-id="game-options-inventory"
                data-controller-initial="true"
              >
                {t`Perk Inventory`}
              </button>
              <AntiPerkHistory hits={recentAntiPerkHits} />
              {[...roundOverlayOptionsActions, ...optionsActions].map((action) => (
                <button
                  key={action.id}
                  type="button"
                  disabled={action.disabled}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-60 ${
                    action.tone === "danger"
                      ? "border-rose-400/70 bg-rose-500/20 text-rose-100 hover:bg-rose-500/35"
                      : "border-amber-400/60 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25"
                  }`}
                  onClick={() => {
                    setShowOptionsMenu(false);
                    action.onClick();
                  }}
                  data-controller-focus-id={`game-options-${action.id}`}
                >
                  {action.label}
                </button>
              ))}
              {endlessMode && (
                <button
                  type="button"
                  className="w-full rounded-lg border border-emerald-400/70 bg-emerald-500/20 px-3 py-2 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/35"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    const ended = endEndlessRun(state);
                    onStateChangeRef.current?.(ended);
                  }}
                  data-controller-focus-id="game-options-end-endless"
                >
                  <Trans>Finish Run</Trans>
                </button>
              )}
            </div>

            {/* ── Map Zoom ─────────────────────────────────────────── */}
            <div
              inert={confirmingGiveUp}
              aria-hidden={confirmingGiveUp || undefined}
              className={`mt-4 rounded-xl border border-indigo-400/30 bg-indigo-950/40 px-4 py-3 transition-opacity ${confirmingGiveUp ? "opacity-40" : ""}`}
            >
              <BoardAppearance settings={appearance} />
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-indigo-300">
                {t`Map Zoom`}
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  id="game-options-zoom-out"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-400/50 bg-indigo-900/50 text-lg font-bold text-indigo-100 hover:bg-indigo-800/70 disabled:opacity-40"
                  disabled={mapZoomMultiplier <= MAP_ZOOM_MIN}
                  onClick={() => {
                    const next = Math.max(
                      MAP_ZOOM_MIN,
                      Math.round((mapZoomMultiplier - MAP_ZOOM_STEP) * 10) / 10
                    );
                    if (appearance.camera === "overview") appearance.chooseCamera("follow");
                    setMapZoomMultiplier(next);
                    void trpc.store.set
                      .mutate({ key: MAP_ZOOM_STORE_KEY, value: next })
                      .catch((err) => {
                        console.warn("Failed to persist map zoom", err);
                      });
                  }}
                  aria-label={t`Zoom out`}
                >
                  −
                </button>
                <div className="flex-1 text-center">
                  <span className="text-sm font-bold text-white">
                    {mapZoomMultiplier.toFixed(1)}×
                  </span>
                </div>
                <button
                  type="button"
                  id="game-options-zoom-in"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-400/50 bg-indigo-900/50 text-lg font-bold text-indigo-100 hover:bg-indigo-800/70 disabled:opacity-40"
                  disabled={mapZoomMultiplier >= MAP_ZOOM_MAX}
                  onClick={() => {
                    const next = Math.min(
                      MAP_ZOOM_MAX,
                      Math.round((mapZoomMultiplier + MAP_ZOOM_STEP) * 10) / 10
                    );
                    if (appearance.camera === "overview") appearance.chooseCamera("follow");
                    setMapZoomMultiplier(next);
                    void trpc.store.set
                      .mutate({ key: MAP_ZOOM_STORE_KEY, value: next })
                      .catch((err) => {
                        console.warn("Failed to persist map zoom", err);
                      });
                  }}
                  aria-label={t`Zoom in`}
                >
                  +
                </button>
                {mapZoomMultiplier !== MAP_ZOOM_DEFAULT && (
                  <button
                    type="button"
                    id="game-options-zoom-reset"
                    className="rounded-lg border border-zinc-500/60 bg-zinc-800/50 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-700/60"
                    onClick={() => {
                      if (appearance.camera === "overview") appearance.chooseCamera("follow");
                      setMapZoomMultiplier(MAP_ZOOM_DEFAULT);
                      void trpc.store.set
                        .mutate({ key: MAP_ZOOM_STORE_KEY, value: MAP_ZOOM_DEFAULT })
                        .catch((err) => {
                          console.warn("Failed to persist map zoom", err);
                        });
                    }}
                  >
                    {t`Reset`}
                  </button>
                )}
              </div>
            </div>

            {roundOverlayDifficultyControl && (
              <div
                inert={confirmingGiveUp}
                aria-hidden={confirmingGiveUp || undefined}
                className={`mt-3 rounded-xl border border-violet-400/30 bg-violet-950/35 px-4 py-3 transition-opacity ${confirmingGiveUp ? "opacity-40" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-widest text-violet-300">
                      {t`Difficulty`}
                    </p>
                    <p className="mt-1 truncate text-xs text-zinc-400">
                      {roundOverlayDifficultyControl.roundName}
                    </p>
                  </div>
                  {roundOverlayDifficultyControl.saving && (
                    <span className="text-xs text-violet-200">{t`Saving…`}</span>
                  )}
                </div>
                <div
                  className="mt-2 flex items-center gap-1"
                  role="group"
                  aria-label={t`Difficulty`}
                >
                  {[1, 2, 3, 4, 5].map((level) => {
                    const active = level <= (roundOverlayDifficultyControl.difficulty ?? 0);
                    return (
                      <button
                        key={level}
                        type="button"
                        disabled={roundOverlayDifficultyControl.saving}
                        aria-label={t`Set difficulty to ${level} star${level === 1 ? "" : "s"}`}
                        aria-pressed={roundOverlayDifficultyControl.difficulty === level}
                        onClick={() => roundOverlayDifficultyControl.onChange(level)}
                        className={`flex h-9 flex-1 items-center justify-center rounded-lg border text-xl transition-colors disabled:opacity-50 ${
                          active
                            ? "border-yellow-300/45 bg-yellow-400/10 text-yellow-300"
                            : "border-zinc-700 bg-black/25 text-zinc-600 hover:text-zinc-400"
                        }`}
                        data-controller-focus-id={`game-options-difficulty-${level}`}
                      >
                        ★
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2">
              {confirmingGiveUp ? (
                <div
                  ref={giveUpConfirmRef}
                  className="rounded-lg border border-rose-400/70 bg-rose-950/40 p-3"
                  role="alertdialog"
                  aria-labelledby="game-options-give-up-title"
                  aria-describedby="game-options-give-up-description"
                >
                  <p
                    id="game-options-give-up-title"
                    className="text-sm font-semibold text-rose-100"
                  >
                    {t`Abandon this run?`}
                  </p>
                  <p
                    id="game-options-give-up-description"
                    className="mt-1 text-xs text-rose-200/80"
                  >
                    {hasRunSave
                      ? t`You can resume from your last save.`
                      : t`This run has no save — progress will be lost.`}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      ref={giveUpCancelButtonRef}
                      type="button"
                      className="rounded-lg border border-zinc-500 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 hover:border-zinc-300"
                      onClick={() => setConfirmingGiveUp(false)}
                      data-controller-focus-id="game-options-give-up-cancel"
                    >
                      {t`Cancel`}
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-rose-400/70 bg-rose-500/30 px-3 py-2 text-sm font-semibold text-rose-50 hover:bg-rose-500/45"
                      onClick={() => {
                        setShowOptionsMenu(false);
                        onGiveUp();
                      }}
                      data-controller-focus-id="game-options-give-up-confirm"
                    >
                      {t`Yes, give up`}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  ref={giveUpButtonRef}
                  type="button"
                  className="w-full rounded-lg border border-rose-400/70 bg-rose-500/20 px-3 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-500/35"
                  onClick={() => {
                    if (confirmGiveUp) {
                      setConfirmingGiveUp(true);
                      return;
                    }
                    setShowOptionsMenu(false);
                    onGiveUp();
                  }}
                  data-controller-focus-id="game-options-give-up"
                >
                  {giveUpLabel ?? t`Give Up`}
                </button>
              )}
              {canShowDevPerkMenu && currentPlayer && !confirmingGiveUp && (
                <button
                  type="button"
                  className="w-full rounded-lg border border-dashed border-zinc-600 bg-transparent px-3 py-1.5 text-xs font-medium uppercase tracking-wider text-zinc-400 hover:border-zinc-400 hover:text-zinc-200"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    setShowDevPerkMenuModal(true);
                  }}
                  data-controller-focus-id="game-options-dev-perks"
                >
                  {t`Dev Perks`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {showDevPerkMenuModal && currentPlayer && (
        <div className="pointer-events-none fixed inset-0 z-[142] flex items-center justify-center bg-black/70 px-4">
          <div className="pointer-events-auto w-full max-w-5xl rounded-2xl border border-cyan-300/45 bg-zinc-950/95 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-cyan-100">{t`Dev Perks`}</h2>
                <p className="mt-2 text-sm text-zinc-200">
                  {t`Trigger perks and anti-perks for`} {currentPlayer.name}{" "}
                  {t`in development mode.`}
                </p>
              </div>
              <button
                type="button"
                className="rounded-lg border border-zinc-500 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 hover:border-zinc-300"
                onClick={() => setShowDevPerkMenuModal(false)}
                data-controller-focus-id="game-dev-close"
                data-controller-initial="true"
                data-controller-back="true"
              >
                {t`Close`}
              </button>
            </div>
            <div className="mt-4 grid max-h-[70vh] gap-4 overflow-y-auto lg:grid-cols-2">
              <section>
                <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-200">
                  {t`Perks`}
                </h3>
                <div className="mt-3 grid gap-2">
                  {devPerkPool.map((perk) => (
                    <button
                      key={perk.id}
                      type="button"
                      className="rounded-xl border border-emerald-400/35 bg-zinc-900/80 px-4 py-3 text-left hover:border-emerald-300/70 hover:bg-zinc-900"
                      onClick={() => {
                        handleApplyExternalPerkRef.current({
                          targetPlayerId: currentPlayer.id,
                          perkId: perk.id,
                          sourceLabel: t`Dev menu`,
                        });
                      }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-emerald-100">
                          {getPerkDisplayName(perk.id)}
                        </span>
                        <span className="text-xs uppercase tracking-[0.14em] text-emerald-300">
                          {perk.rarity}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-zinc-300">{getPerkDescription(perk.id)}</p>
                    </button>
                  ))}
                </div>
              </section>
              <section>
                <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-rose-200">
                  {t`Anti-Perks`}
                </h3>
                <div className="mt-3 grid gap-2">
                  {devAntiPerkPool.map((perk) => (
                    <button
                      key={perk.id}
                      type="button"
                      className="rounded-xl border border-rose-400/35 bg-zinc-900/80 px-4 py-3 text-left hover:border-rose-300/70 hover:bg-zinc-900"
                      onClick={() => {
                        handleApplyExternalPerkRef.current({
                          targetPlayerId: currentPlayer.id,
                          perkId: perk.id,
                          sourceLabel: t`Dev menu`,
                        });
                      }}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-rose-100">
                          {getPerkDisplayName(perk.id)}
                        </span>
                        <span className="text-xs uppercase tracking-[0.14em] text-rose-300">
                          {perk.rarity}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-zinc-300">{getPerkDescription(perk.id)}</p>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
      {!state.activeRound &&
        !isRoundCountdown &&
        state.sessionPhase !== "completed" &&
        !showPerkInventoryMenu &&
        !state.pendingPerkSelection && (
          <ControllerHints
            contextId="game-board"
            enabled={controllerSupportEnabled}
            bottomClassName={handyConnected ? "bottom-40" : "bottom-28"}
            hints={[
              ...(shouldShowControllerPrompts && controllerPrimaryHint
                ? [{ label: controllerPrimaryHint, action: "PRIMARY" as const }]
                : []),
              ...(shouldShowControllerPrompts && bothDockActionsAvailable && controllerPrimaryHint
                ? [{ label: t`Switch action`, action: "LB" as const }]
                : []),
              // A side control (e.g. Options) owns A: name it, and offer the way back.
              ...(shouldShowControllerPrompts && !inputOwner.board && inputOwner.label
                ? [{ label: inputOwner.label, action: "PRIMARY" as const }]
                : []),
              ...(shouldShowControllerPrompts && !inputOwner.board && boardInputVisible
                ? [{ label: t`Return to board`, action: "LB" as const }]
                : []),
              { label: t`Inventory`, action: "ACTION_X" as const },
              ...(handyConnected ? [{ label: t`Toggle Handy`, action: "ACTION_Y" as const }] : []),
              { label: t`Options`, action: "START" as const },
            ]}
          />
        )}
      {!shouldShowControllerPrompts && !inputOwner.board && boardInputVisible && (
        <div
          className="pointer-events-none fixed bottom-1 left-1/2 z-[96] -translate-x-1/2 rounded-full border border-zinc-700/70 bg-zinc-950/85 px-2.5 py-0.5 text-[11px] text-zinc-300"
          data-controller-skip="true"
        >
          {t`Q/E: back to board`}
        </div>
      )}
      {state.pendingPerkSelection && (
        <ControllerHints
          contextId="perk-selection"
          enabled={controllerSupportEnabled}
          hints={[
            { label: t`Skip Perk`, action: "ACTION_X" as const },
            { label: t`Select Perk`, action: "ACTION_Y" as const },
          ]}
        />
      )}
    </>
  );
});
