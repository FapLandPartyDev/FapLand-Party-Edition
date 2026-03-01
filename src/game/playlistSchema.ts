import * as z from "zod";
import { ZAutomationLibrary } from "./automation/schema";

export const ZPauseOverflow = z.object({
  pauses: z.number().int().min(1).max(99),
  skips: z.number().int().min(1).max(99),
});
export const CURRENT_PLAYLIST_VERSION = 4;
export const PLAYLIST_FILE_FORMAT = "f-land.playlist";
export const PLAYLIST_FILE_VERSION = 2;
export const ZPlaylistSaveMode = z.enum(["none", "checkpoint", "everywhere"]);

export const ZRoundType = z.enum(["Normal", "Interjection", "Cum"]);
export const ZGraphBackgroundFit = z.enum(["cover", "contain", "stretch", "tile"]);
export const ZGraphBackgroundPosition = z.enum(["center", "top", "bottom", "left", "right"]);
export const ZGraphBackgroundMotion = z.enum(["fixed", "parallax"]);

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const ZHexColor = z
  .string()
  .trim()
  .regex(HEX_COLOR_PATTERN, "Color must be a #rgb or #rrggbb hex value.");
const IMAGE_BACKGROUND_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "avif",
  "bmp",
  "svg",
]);
const VIDEO_BACKGROUND_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "mkv"]);

function getUriExtension(uri: string): string | null {
  const clean = uri.split(/[?#]/u)[0] ?? uri;
  const decoded = (() => {
    try {
      return decodeURIComponent(clean);
    } catch {
      return clean;
    }
  })();
  const match = /\.([a-z0-9]+)$/iu.exec(decoded);
  return match?.[1]?.toLowerCase() ?? null;
}

export const ZGraphBackgroundMedia = z
  .object({
    id: z.string().trim().min(1).optional(),
    kind: z.enum(["image", "video"]),
    uri: z.string().trim().min(1),
    name: z.string().trim().min(1).optional(),
    fit: ZGraphBackgroundFit.default("cover"),
    position: ZGraphBackgroundPosition.default("center"),
    opacity: z.number().min(0).max(1).default(0.55),
    blur: z.number().min(0).max(24).default(0),
    dim: z.number().min(0).max(1).default(0.35),
    scale: z.number().min(0.25).max(4).default(1),
    offsetX: z.number().finite().default(0),
    offsetY: z.number().finite().default(0),
    motion: ZGraphBackgroundMotion.default("fixed"),
    parallaxStrength: z.number().min(0).max(1).default(0.18),
  })
  .strict()
  .superRefine((value, context) => {
    const extension = getUriExtension(value.uri);
    if (!extension) return;
    const valid =
      value.kind === "image"
        ? IMAGE_BACKGROUND_EXTENSIONS.has(extension)
        : VIDEO_BACKGROUND_EXTENSIONS.has(extension);
    if (!valid) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Background ${value.kind} URI must use a supported ${value.kind} extension.`,
        path: ["uri"],
      });
    }
  });

export const ZGraphRoadPalette = z
  .object({
    presetId: z.string().trim().min(1).optional(),
    body: ZHexColor,
    railA: ZHexColor,
    railB: ZHexColor,
    glow: ZHexColor,
    center: ZHexColor,
    gate: ZHexColor,
    marker: ZHexColor,
  })
  .strict();

export const ZGraphBoardStyle = z
  .object({
    background: ZGraphBackgroundMedia.optional(),
    roadPalette: ZGraphRoadPalette.optional(),
  })
  .strict();

export const ZPortableRoundRef = z
  .object({
    idHint: z.string().trim().min(1).optional(),
    phash: z.string().trim().min(1).optional(),
    installSourceKeyHint: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1),
    author: z.string().trim().min(1).optional(),
    type: ZRoundType.optional(),
  })
  .strict();

export const ZRandomRoundFilter = z
  .object({
    tags: z.array(z.string().trim().min(1)).optional(),
    authorNames: z.array(z.string().trim().min(1)).optional(),
    libraryLabels: z.array(z.string().trim().min(1)).optional(),
  })
  .strict();

export const ZDifficultySection = z
  .object({
    startIndex: z.number().int().min(1).max(500),
    endIndex: z.number().int().min(1).max(500),
    minDifficulty: z.number().int().min(1).max(5),
    maxDifficulty: z.number().int().min(1).max(5),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.startIndex > value.endIndex) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Difficulty section startIndex must be less than or equal to endIndex.",
        path: ["startIndex"],
      });
    }
    if (value.minDifficulty > value.maxDifficulty) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Difficulty section minDifficulty must be less than or equal to maxDifficulty.",
        path: ["minDifficulty"],
      });
    }
  });

export const ZLinearBoardConfig = z
  .object({
    mode: z.literal("linear").default("linear"),
    totalIndices: z.number().int().min(1).max(500).default(100),
    safePointIndices: z.array(z.number().int()).default([25, 50, 75]),
    safePointRestMsByIndex: z.record(z.string(), z.number().int().min(0)).default({}),
    normalRoundRefsByIndex: z.record(z.string(), ZPortableRoundRef).default({}),
    normalRoundOrder: z.array(ZPortableRoundRef).default([]),
    heroSources: z
      .array(
        z
          .object({
            heroId: z.string().min(1),
            heroName: z.string(),
            specific: z.boolean(),
            roundRefs: z.array(ZPortableRoundRef).min(1),
            // Read previously saved hero bounds, but only board stages govern new draws.
            minDifficulty: z.number().optional(),
            maxDifficulty: z.number().optional(),
          })
          .strict()
          .transform(({ heroId, heroName, specific, roundRefs }) => ({
            heroId,
            heroName,
            specific,
            roundRefs,
          }))
      )
      .max(500)
      .optional(),
    cumRoundRefs: z.array(ZPortableRoundRef).default([]),
    difficultySections: z.array(ZDifficultySection).optional(),
    shuffleDifficultySectionRounds: z.boolean().optional(),
    shuffleDifficultyBandRoundsOnRun: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const validSafePoints = new Set(value.safePointIndices.map((entry) => Math.floor(entry)));
    for (const key of Object.keys(value.safePointRestMsByIndex)) {
      const index = Number.parseInt(key, 10);
      if (!Number.isInteger(index) || index < 1 || index > value.totalIndices) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `safePointRestMsByIndex contains invalid index ${key}`,
          path: ["safePointRestMsByIndex", key],
        });
        continue;
      }
      if (!validSafePoints.has(index)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `safePointRestMsByIndex index ${key} is not a safe point`,
          path: ["safePointRestMsByIndex", key],
        });
      }
    }
    const difficultySections = value.difficultySections ?? [];
    for (let sectionIndex = 0; sectionIndex < difficultySections.length; sectionIndex += 1) {
      const section = difficultySections[sectionIndex];
      if (!section) continue;
      if (section.startIndex > value.totalIndices || section.endIndex > value.totalIndices) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `difficultySections[${sectionIndex}] exceeds totalIndices`,
          path: ["difficultySections", sectionIndex],
        });
      }
    }
  });

export const ZGraphNodeKind = z.enum([
  "start",
  "end",
  "path",
  "safePoint",
  "campfire",
  "round",
  "randomRound",
  "perk",
  "event",
  "catapult",
]);

export const ZGraphNode = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    kind: ZGraphNodeKind,
    roundRef: ZPortableRoundRef.optional(),
    roundPlaylistRefs: z.array(ZPortableRoundRef).min(1).max(20).optional(),
    forceStop: z.boolean().optional(),
    skippable: z.boolean().optional(),
    randomPoolId: z.string().trim().min(1).optional(),
    autoAdvanceAfterCompletion: z.boolean().optional(),
    hiddenFromMap: z.boolean().optional(),
    selectionMode: z.enum(["installed", "pool"]).optional(),
    filter: ZRandomRoundFilter.optional(),
    checkpointRestMs: z.number().int().min(0).optional(),
    cumPoint: z.boolean().optional(),
    pauseBonusMs: z.number().int().min(0).optional(),
    visualId: z.string().trim().min(1).optional(),
    giftGuaranteedPerk: z.boolean().optional(),
    catapultForward: z.number().int().min(1).optional(),
    catapultLandingOnly: z.boolean().optional(),
    roundCountdownDurationSec: z.number().finite().positive().max(15).optional(),
    roundOverlineLabel: z.string().trim().max(50).optional(),
    roundTransitionPalette: ZGraphRoadPalette.optional(),
    styleHint: z
      .object({
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
        color: z.string().trim().min(1).optional(),
        icon: z.string().trim().min(1).optional(),
        size: z.number().finite().positive().optional(),
        width: z.number().finite().positive().optional(),
        height: z.number().finite().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const ZGraphEdge = z
  .object({
    id: z.string().trim().min(1),
    fromNodeId: z.string().trim().min(1),
    toNodeId: z.string().trim().min(1),
    gateCost: z.number().int().min(0).optional(),
    weight: z.number().positive().optional(),
    label: z.string().trim().min(1).optional(),
  })
  .strict();

export const ZGraphTextAnnotation = z
  .object({
    id: z.string().trim().min(1),
    text: z.string().trim().min(1).max(500),
    styleHint: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
        color: z.string().trim().min(1).optional(),
        size: z.number().finite().positive().optional(),
      })
      .strict(),
  })
  .strict();

export const ZRoundPoolCandidate = z
  .object({
    roundRef: ZPortableRoundRef,
    weight: z.number().positive().default(1),
  })
  .strict();

export const ZRoundPool = z
  .object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1).optional(),
    candidates: z.array(ZRoundPoolCandidate).min(1),
  })
  .strict();

export const ZGraphBoardConfig = z
  .object({
    mode: z.literal("graph"),
    startNodeId: z.string().trim().min(1),
    nodes: z.array(ZGraphNode).min(1),
    edges: z.array(ZGraphEdge).default([]),
    textAnnotations: z.array(ZGraphTextAnnotation).optional().default([]),
    randomRoundPools: z.array(ZRoundPool).default([]),
    cumRoundRefs: z.array(ZPortableRoundRef).default([]),
    pathChoiceTimeoutMs: z.number().int().min(1000).max(30000).default(12000),
    style: ZGraphBoardStyle.optional(),
    automations: ZAutomationLibrary.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();
    const outgoingCountByNodeId = new Map<string, number>();

    for (const node of value.nodes) {
      if (nodeIds.has(node.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate node id: "${node.name}" (${node.id})`,
          path: ["nodes"],
        });
      }
      nodeIds.add(node.id);

      if (node.kind === "round" && !node.roundRef) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Round node "${node.name}" (${node.id}) must define roundRef`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "round" && node.roundPlaylistRefs) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round nodes may define roundPlaylistRefs ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "round" && node.kind !== "perk" && typeof node.forceStop === "boolean") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and perk nodes may define forceStop ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "round" && typeof node.skippable === "boolean") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round nodes may define skippable ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (
        node.kind !== "round" &&
        node.kind !== "randomRound" &&
        typeof node.autoAdvanceAfterCompletion === "boolean"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and randomRound nodes may define autoAdvanceAfterCompletion ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (
        node.kind !== "round" &&
        node.kind !== "randomRound" &&
        typeof node.hiddenFromMap === "boolean"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and randomRound nodes may define hiddenFromMap ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.hiddenFromMap && !node.autoAdvanceAfterCompletion) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `hiddenFromMap requires autoAdvanceAfterCompletion ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "randomRound" && node.selectionMode) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only randomRound nodes may define selectionMode ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "randomRound" && node.filter) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only randomRound nodes may define filter ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (
        node.kind !== "round" &&
        node.kind !== "randomRound" &&
        typeof node.roundCountdownDurationSec === "number"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and randomRound nodes may define roundCountdownDurationSec ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (
        node.kind !== "round" &&
        node.kind !== "randomRound" &&
        typeof node.roundOverlineLabel === "string"
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and randomRound nodes may define roundOverlineLabel ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "round" && node.kind !== "randomRound" && node.roundTransitionPalette) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only round and randomRound nodes may define roundTransitionPalette ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "safePoint" && typeof node.checkpointRestMs === "number") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only safePoint nodes may define additional rest ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }
      if (node.kind !== "safePoint" && typeof node.cumPoint === "boolean") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only safePoint nodes may be Cum Points ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "campfire" && typeof node.pauseBonusMs === "number") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only campfire nodes may define pauseBonusMs ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "perk" && typeof node.giftGuaranteedPerk === "boolean") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only perk nodes may define giftGuaranteedPerk ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind === "end" && node.roundRef) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `End node "${node.name}" (${node.id}) must not define roundRef`,
          path: ["nodes"],
        });
      }

      if (node.kind === "end" && node.randomPoolId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `End node "${node.name}" (${node.id}) must not define randomPoolId`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "catapult" && typeof node.catapultForward === "number") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only catapult nodes may define catapultForward ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }

      if (node.kind !== "catapult" && typeof node.catapultLandingOnly === "boolean") {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Only catapult nodes may define catapultLandingOnly ("${node.name}" (${node.id}))`,
          path: ["nodes"],
        });
      }
    }

    const startNode = value.nodes.find((node) => node.id === value.startNodeId);
    if (!startNode) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `startNodeId ${value.startNodeId} does not exist`,
        path: ["startNodeId"],
      });
    } else if (startNode.kind !== "start") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "startNodeId must reference a node with kind 'start'",
        path: ["startNodeId"],
      });
    }

    const endNodes = value.nodes.filter((node) => node.kind === "end");
    if (endNodes.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Graph must contain at least one end node",
        path: ["nodes"],
      });
    }

    for (const edge of value.edges) {
      if (edgeIds.has(edge.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate edge id: ${edge.id}`,
          path: ["edges"],
        });
      }
      edgeIds.add(edge.id);

      if (!nodeIds.has(edge.fromNodeId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Edge ${edge.id} references unknown fromNodeId ${edge.fromNodeId}`,
          path: ["edges"],
        });
      }
      if (!nodeIds.has(edge.toNodeId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Edge ${edge.id} references unknown toNodeId ${edge.toNodeId}`,
          path: ["edges"],
        });
      }

      outgoingCountByNodeId.set(
        edge.fromNodeId,
        (outgoingCountByNodeId.get(edge.fromNodeId) ?? 0) + 1
      );
    }

    const poolIds = new Set<string>();
    for (const pool of value.randomRoundPools) {
      if (poolIds.has(pool.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate random pool id: ${pool.id}`,
          path: ["randomRoundPools"],
        });
      }
      poolIds.add(pool.id);
    }

    for (const node of value.nodes) {
      const outgoingCount = outgoingCountByNodeId.get(node.id) ?? 0;
      if (node.kind === "end" && outgoingCount > 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `End node "${node.name}" (${node.id}) must not have outgoing edges`,
          path: ["edges"],
        });
      }
      if (node.kind !== "end" && outgoingCount === 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Node "${node.name}" (${node.id}) must lead to at least one end node path; only end nodes may be dead ends`,
          path: ["nodes"],
        });
      }
      if (node.autoAdvanceAfterCompletion && outgoingCount !== 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Node "${node.name}" (${node.id}) with autoAdvanceAfterCompletion must have exactly one outgoing edge`,
          path: ["nodes"],
        });
      }
      if (node.hiddenFromMap && outgoingCount !== 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Node "${node.name}" (${node.id}) hiddenFromMap must have exactly one outgoing edge`,
          path: ["nodes"],
        });
      }
      if (node.autoAdvanceAfterCompletion) {
        const outgoingEdges = value.edges.filter((edge) => edge.fromNodeId === node.id);
        if (outgoingEdges.some((edge) => (edge.gateCost ?? 0) !== 0)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Node "${node.name}" (${node.id}) with autoAdvanceAfterCompletion must use zero-cost outgoing edges`,
            path: ["edges"],
          });
        }
      }
    }
  });

export const ZEndlessBoardConfig = z
  .object({
    mode: z.literal("endless"),
    randomFilter: ZRandomRoundFilter.optional(),
    safePointEveryN: z.number().int().min(1).default(25),
    perkNodeEveryN: z.number().int().min(1).default(5),
    initialBatchSize: z.number().int().min(5).default(50),
    extendBatchSize: z.number().int().min(5).default(25),
    style: ZGraphBoardStyle.optional(),
  })
  .strict();

export const ZBoardConfig = z.union([ZLinearBoardConfig, ZGraphBoardConfig, ZEndlessBoardConfig]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeLegacyGraphBoardConfig(input: Record<string, unknown>): Record<string, unknown> {
  if (input.mode !== "graph") return input;
  if (!Array.isArray(input.nodes)) return input;

  const nodes = input.nodes.filter(isRecord).map((node) => ({ ...node }));
  const edges = Array.isArray(input.edges)
    ? input.edges.filter(isRecord).map((edge) => ({ ...edge }))
    : [];
  const nodeIds = new Set(
    nodes.map((node) => (typeof node.id === "string" ? node.id : "")).filter(Boolean)
  );
  const outgoingCountByNodeId = new Map<string, number>();

  for (const edge of edges) {
    if (typeof edge.fromNodeId !== "string") continue;
    outgoingCountByNodeId.set(
      edge.fromNodeId,
      (outgoingCountByNodeId.get(edge.fromNodeId) ?? 0) + 1
    );
  }

  let endNodeId = nodes.find((node) => node.kind === "end" && typeof node.id === "string")?.id as
    string | undefined;

  if (!endNodeId) {
    endNodeId = "end";
    let suffix = 2;
    while (nodeIds.has(endNodeId)) {
      endNodeId = `end-${suffix}`;
      suffix += 1;
    }
    nodes.push({ id: endNodeId, name: "End", kind: "end" });
    nodeIds.add(endNodeId);
  }

  const edgeIds = new Set(
    edges.map((edge) => (typeof edge.id === "string" ? edge.id : "")).filter(Boolean)
  );
  const createEdgeId = (fromNodeId: string) => {
    let edgeId = `edge-${fromNodeId}-${endNodeId}`;
    let suffix = 2;
    while (edgeIds.has(edgeId)) {
      edgeId = `edge-${fromNodeId}-${endNodeId}-${suffix}`;
      suffix += 1;
    }
    edgeIds.add(edgeId);
    return edgeId;
  };

  for (const node of nodes) {
    if (typeof node.id !== "string" || node.kind === "end") continue;
    if ((outgoingCountByNodeId.get(node.id) ?? 0) > 0) continue;
    edges.push({
      id: createEdgeId(node.id),
      fromNodeId: node.id,
      toNodeId: endNodeId,
      gateCost: 0,
      weight: 1,
    });
    outgoingCountByNodeId.set(node.id, 1);
  }

  return {
    ...input,
    nodes,
    edges,
  };
}

function normalizeLegacyPlaylistConfigInput(input: unknown): unknown {
  if (!isRecord(input)) return input;
  if (!isRecord(input.boardConfig)) return input;

  const explicitPlaylistVersion =
    typeof input.playlistVersion === "number" && Number.isFinite(input.playlistVersion)
      ? input.playlistVersion
      : null;
  const playlistVersion =
    explicitPlaylistVersion === null ? CURRENT_PLAYLIST_VERSION : explicitPlaylistVersion;

  return {
    ...input,
    playlistVersion:
      playlistVersion < CURRENT_PLAYLIST_VERSION ? CURRENT_PLAYLIST_VERSION : playlistVersion,
    boardConfig:
      explicitPlaylistVersion !== null && explicitPlaylistVersion < 2
        ? normalizeLegacyGraphBoardConfig(input.boardConfig)
        : input.boardConfig,
    intermediarySelection:
      explicitPlaylistVersion !== null && explicitPlaylistVersion < 4
        ? { minPerTriggeredRound: 1, maxPerTriggeredRound: 3 }
        : input.intermediarySelection,
  };
}

export const ZPlaylistMusicTrack = z
  .object({
    id: z.string().trim().min(1),
    uri: z.string().trim().min(1),
    name: z.string().trim().min(1),
  })
  .strict();

export const ZPlaylistMusic = z
  .object({
    tracks: z.array(ZPlaylistMusicTrack).default([]),
    loop: z.boolean().default(true),
  })
  .strict();

const ZPlaylistConfigCurrent = z
  .object({
    playlistVersion: z.number().int().min(1).default(CURRENT_PLAYLIST_VERSION),
    requiredLevel: z.number().int().min(1).max(1_000_000).optional(),
    boardConfig: ZBoardConfig,
    music: ZPlaylistMusic.optional(),
    saveMode: ZPlaylistSaveMode.default("none"),
    roundStartDelayMs: z.number().int().min(0).max(300000).default(20000),
    disableDiceAnimation: z.boolean().default(false),
    disableInterjectionsDuringCumRounds: z.boolean().default(true),
    pauseOverflow: ZPauseOverflow.optional(),
    excludeCumRounds: z.boolean().optional(),
    allowPausingDuringFinalCumRound: z.boolean().default(false),
    dice: z
      .object({
        min: z.number().int().min(1).max(20).default(1),
        max: z.number().int().min(1).max(20).default(6),
      })
      .default({ min: 1, max: 6 })
      .superRefine((value, context) => {
        if (value.min > value.max) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: "dice.min must be less than or equal to dice.max",
            path: ["min"],
          });
        }
      }),
    perkSelection: z
      .object({
        optionsPerPick: z.number().int().min(1).max(10).default(3),
        triggerChancePerCompletedRound: z.number().min(0).max(1).default(0.35),
      })
      .strict(),
    perkPool: z
      .object({
        enabledPerkIds: z.array(z.string()).default([]),
        enabledAntiPerkIds: z.array(z.string()).default([]),
      })
      .strict(),
    intermediarySelection: z
      .object({
        minPerTriggeredRound: z.number().int().min(1).max(5).default(1),
        maxPerTriggeredRound: z.number().int().min(1).max(5).default(1),
      })
      .strict()
      .superRefine((value, context) => {
        if (value.minPerTriggeredRound > value.maxPerTriggeredRound) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: "minPerTriggeredRound must be less than or equal to maxPerTriggeredRound",
            path: ["minPerTriggeredRound"],
          });
        }
      })
      .default({ minPerTriggeredRound: 1, maxPerTriggeredRound: 1 }),
    probabilityScaling: z
      .object({
        initialIntermediaryProbability: z.number().min(0).max(1).default(0.1),
        initialAntiPerkProbability: z.number().min(0).max(1).default(0.1),
        intermediaryIncreasePerRound: z.number().min(0).max(1).default(0.02),
        antiPerkIncreasePerRound: z.number().min(0).max(1).default(0.015),
        maxIntermediaryProbability: z.number().min(0).max(1).default(1),
        maxAntiPerkProbability: z.number().min(0).max(1).default(0.75),
        resetIntermediaryProbabilityAfterTrigger: z.boolean().default(false),
        resetAntiPerkProbabilityAfterTrigger: z.boolean().default(false),
      })
      .strict(),
    economy: z
      .object({
        startingMoney: z.number().int().min(0).default(120),
        moneyPerCompletedRound: z.number().int().min(0).default(50),
        startingScore: z.number().int().min(0).default(0),
        scorePerCompletedRound: z.number().int().min(0).default(100),
        scorePerIntermediary: z.number().int().min(0).default(30),
        scorePerActiveAntiPerk: z.number().int().min(0).default(25),
        scorePerCumRoundSuccess: z.number().int().min(0).default(420),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.playlistVersion > CURRENT_PLAYLIST_VERSION) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unsupported playlistVersion ${value.playlistVersion}. Current supported version is ${CURRENT_PLAYLIST_VERSION}.`,
        path: ["playlistVersion"],
      });
    }
  });

export const ZPlaylistConfig = z.preprocess(
  normalizeLegacyPlaylistConfigInput,
  ZPlaylistConfigCurrent
);

export const ZPlaylistEnvelopeV1 = z
  .object({
    format: z.literal(PLAYLIST_FILE_FORMAT),
    version: z.union([z.literal(1), z.literal(PLAYLIST_FILE_VERSION)]),
    metadata: z
      .object({
        name: z.string().trim().min(1),
        description: z.string().optional(),
        exportedAt: z.string().optional(),
      })
      .strict(),
    config: ZPlaylistConfig,
  })
  .strict();

export type PortableRoundRef = z.infer<typeof ZPortableRoundRef>;
export type RandomRoundFilter = z.infer<typeof ZRandomRoundFilter>;
export type LinearBoardConfig = z.infer<typeof ZLinearBoardConfig>;
export type GraphBackgroundFit = z.infer<typeof ZGraphBackgroundFit>;
export type GraphBackgroundPosition = z.infer<typeof ZGraphBackgroundPosition>;
export type GraphBackgroundMotion = z.infer<typeof ZGraphBackgroundMotion>;
export type GraphBackgroundMedia = z.infer<typeof ZGraphBackgroundMedia>;
export type GraphRoadPalette = z.infer<typeof ZGraphRoadPalette>;
export type GraphBoardStyle = z.infer<typeof ZGraphBoardStyle>;
export type GraphTextAnnotation = z.infer<typeof ZGraphTextAnnotation>;
export type GraphBoardConfig = z.infer<typeof ZGraphBoardConfig>;
export type EndlessBoardConfig = z.infer<typeof ZEndlessBoardConfig>;
export type BoardConfig = z.infer<typeof ZBoardConfig>;
export type PlaylistConfig = z.infer<typeof ZPlaylistConfig>;
export type PlaylistEnvelopeV1 = z.infer<typeof ZPlaylistEnvelopeV1>;
export type PlaylistSaveMode = z.infer<typeof ZPlaylistSaveMode>;
export type PlaylistMusicTrack = z.infer<typeof ZPlaylistMusicTrack>;
export type PlaylistMusic = z.infer<typeof ZPlaylistMusic>;

export function isLinearBoardConfig(config: BoardConfig): config is LinearBoardConfig {
  return config.mode === "linear";
}

export function isGraphBoardConfig(config: BoardConfig): config is GraphBoardConfig {
  return config.mode === "graph";
}

export function isEndlessBoardConfig(config: BoardConfig): config is EndlessBoardConfig {
  return config.mode === "endless";
}
