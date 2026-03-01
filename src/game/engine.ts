import { grantControl, grantsSkip } from "./roundControls";
import type { InstalledRound } from "../services/db";
import { getPerkById, getSinglePlayerAntiPerkPool, getSinglePlayerPerkPool } from "./data/perks";
import { resolvePerkRarity } from "./data/perkRarity";
import { appendAutomationEvent, createInitialAutomationState } from "./automation/state";
import type {
  ActivePerkEffect,
  AntiPerkHit,
  BoardField,
  BoardFieldKind,
  CompletedRoundSummary,
  CumRoundOutcome,
  EndlessGenerationConfig,
  GameConfig,
  GameEffect,
  GameState,
  InventoryItem,
  NumericDeltaEffect,
  PendingPathChoice,
  PendingPerkSelection,
  PerkDefinition,
  PerkKind,
  PlayerState,
  PlayerStats,
  RuntimeGraphEdge,
} from "./types";
import type { ProgressionModifiers } from "./progression";

function clamp(value: number, min?: number, max?: number): number {
  let result = value;
  if (typeof min === "number") result = Math.max(min, result);
  if (typeof max === "number") result = Math.min(max, result);
  return result;
}

function coerceFiniteNumber(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickWeightedRoundId(
  entries: Array<{ roundId: string; weight: number }>,
  roll?: number
): string | null {
  if (entries.length === 0) return null;
  const totalWeight = entries.reduce((acc, entry) => acc + Math.max(0.000001, entry.weight), 0);
  const targetRoll = roll ?? Math.random();
  let target = targetRoll * totalWeight;
  for (const entry of entries) {
    target -= Math.max(0.000001, entry.weight);
    if (target <= 0) return entry.roundId;
  }
  return entries[entries.length - 1]?.roundId ?? null;
}

function pickUniqueWeighted<T>(
  items: T[],
  count: number,
  getWeight: (item: T) => number,
  rolls?: number[]
): T[] {
  const pool = [...items];
  const picked: T[] = [];

  while (pool.length > 0 && picked.length < count) {
    const weights = pool.map((item) => Math.max(0.000001, getWeight(item)));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    const targetRoll = rolls?.[picked.length] ?? Math.random();
    let target = targetRoll * totalWeight;
    let selectedIndex = 0;

    for (let index = 0; index < pool.length; index += 1) {
      target -= weights[index] ?? 0;
      if (target <= 0) {
        selectedIndex = index;
        break;
      }
    }

    const [next] = pool.splice(selectedIndex, 1);
    if (next) picked.push(next);
  }

  return picked;
}

function normalizeDice(stats: PlayerStats): PlayerStats {
  const diceMax = clamp(stats.diceMax, 1, 20);
  const diceMin = clamp(stats.diceMin, 1, diceMax);
  const roundPauseMs = coerceFiniteNumber(stats.roundPauseMs, 20_000);
  return {
    ...stats,
    diceMin,
    diceMax,
    roundPauseMs: clamp(roundPauseMs, 250, 30000),
    perkFrequency: clamp(stats.perkFrequency, -0.5, 0.5),
    perkLuck: clamp(stats.perkLuck, -1, 1),
  };
}

function updatePlayer(
  players: PlayerState[],
  playerId: string,
  updater: (player: PlayerState) => PlayerState
): PlayerState[] {
  return players.map((player) => (player.id === playerId ? updater(player) : player));
}

function applyNumericDelta(
  stats: PlayerStats,
  effect: NumericDeltaEffect,
  reverse = false
): PlayerStats {
  const direction = reverse ? -1 : 1;
  const nextStats: PlayerStats = { ...stats };
  nextStats[effect.stat] = clamp(
    nextStats[effect.stat] + effect.amount * direction,
    effect.min,
    effect.max
  );
  return normalizeDice(nextStats);
}

function getRoundControl(player: PlayerState): {
  pauseCharges: number;
  skipCharges: number;
  pauseDurationMs: number;
} {
  return {
    pauseCharges: Math.max(0, player.roundControl?.pauseCharges ?? 0),
    skipCharges: Math.max(0, player.roundControl?.skipCharges ?? 0),
    pauseDurationMs: Math.max(1000, player.roundControl?.pauseDurationMs ?? 15_000),
  };
}

function getShieldRounds(player: PlayerState): number {
  return Math.max(0, player.shieldRoundsRemaining ?? 0);
}

function stripPerkIdOnce(values: string[], id: string): string[] {
  const index = values.indexOf(id);
  if (index < 0) return values;
  return [...values.slice(0, index), ...values.slice(index + 1)];
}

function createInventoryItem(
  state: GameState,
  perk: PerkDefinition,
  playerId: string
): InventoryItem {
  return {
    itemId: `inv-${playerId}-${state.turn}-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`,
    perkId: perk.id,
    kind: perk.kind,
    name: perk.name,
    cost: perk.cost,
    acquiredTurn: state.turn,
  };
}

function getRoundById(
  installedRounds: InstalledRound[],
  roundId: string
): InstalledRound | undefined {
  return installedRounds.find((round) => round.id === roundId);
}

function normalizeMetadataSet(values: string[] | undefined | null): Set<string> {
  return new Set((values ?? []).map((entry) => entry.trim().toLowerCase()).filter(Boolean));
}

function roundMatchesRandomFilter(
  round: InstalledRound,
  filter: GameConfig["board"][number]["randomFilter"]
): boolean {
  if (!filter) return true;
  const roundTags = normalizeMetadataSet(round.tags);
  const heroTags = normalizeMetadataSet(round.hero?.tags);
  const combinedTags = new Set([...roundTags, ...heroTags]);
  const authorName = (round.author ?? round.hero?.author ?? "").trim().toLowerCase();
  const libraryLabel = (round.libraryLabel ?? "").trim().toLowerCase();

  const tags = normalizeMetadataSet(filter.tags);
  if (tags.size > 0 && ![...tags].some((entry) => combinedTags.has(entry))) return false;

  const authorNames = normalizeMetadataSet(filter.authorNames);
  if (authorNames.size > 0 && !authorNames.has(authorName)) return false;

  const libraryLabels = normalizeMetadataSet(filter.libraryLabels);
  if (libraryLabels.size > 0 && !libraryLabels.has(libraryLabel)) return false;

  return true;
}

function getInstalledCumRounds(installedRounds: InstalledRound[]): InstalledRound[] {
  return installedRounds.filter(
    (round) => (round.type ?? "Normal") === "Cum" && !round.excludeFromRandom
  );
}

function pickRandomEntry<T>(entries: T[]): T | null {
  if (entries.length === 0) return null;
  return entries[randomInt(0, entries.length - 1)] ?? null;
}

function resolveRoundDifficulty(round: InstalledRound): number {
  if (typeof round.difficulty === "number" && Number.isFinite(round.difficulty)) {
    return round.difficulty;
  }
  return 0;
}

function resolveRoundBpm(round: InstalledRound): number {
  if (typeof round.bpm === "number" && Number.isFinite(round.bpm)) {
    return round.bpm;
  }
  return 0;
}

function pickSuccubusRoundId(installedRounds: InstalledRound[]): string | null {
  const normals = installedRounds.filter(
    (round) => (round.type ?? "Normal") === "Normal" && !round.excludeFromRandom
  );
  if (normals.length === 0) return null;

  const highDifficulty = normals.filter((round) => resolveRoundDifficulty(round) >= 4);
  const source =
    highDifficulty.length > 0
      ? highDifficulty
      : [...normals]
          .sort((a, b) => {
            const diff = resolveRoundDifficulty(b) - resolveRoundDifficulty(a);
            if (diff !== 0) return diff;
            return resolveRoundBpm(b) - resolveRoundBpm(a);
          })
          .slice(0, Math.max(1, Math.ceil(normals.length * 0.25)));

  if (source.length === 0) return null;
  return source[randomInt(0, source.length - 1)]?.id ?? null;
}

function getEnabledPerkPool(config: GameConfig): PerkDefinition[] {
  const selected = new Set(config.perkPool.enabledPerkIds);
  return getSinglePlayerPerkPool().filter((perk) => selected.has(perk.id));
}

function getEnabledAntiPerkPool(config: GameConfig): PerkDefinition[] {
  const selected = new Set(config.perkPool.enabledAntiPerkIds);
  return getSinglePlayerAntiPerkPool().filter((perk) => selected.has(perk.id));
}

function getPerkChoicePool(config: GameConfig): PerkDefinition[] {
  const perks = getEnabledPerkPool(config);
  if (!config.perkSelection.includeAntiPerksInChoices) return perks;
  return [...perks, ...getEnabledAntiPerkPool(config)];
}

function getEffectivePerkTriggerChance(state: GameState, player: PlayerState): number {
  return clamp(
    state.config.perkSelection.triggerChancePerCompletedRound + player.stats.perkFrequency,
    0,
    1
  );
}

function getPerkRarityWeight(perk: PerkDefinition, player: PlayerState): number {
  const rarityBiasByTier = {
    common: -1.5,
    rare: -0.5,
    epic: 0.5,
    legendary: 1.5,
  } as const;
  const rarity = resolvePerkRarity(perk);
  const bias = rarityBiasByTier[rarity];
  return Math.exp(player.stats.perkLuck * bias);
}

function getAutomaticAntiPerkRarityWeight(perk: PerkDefinition): number {
  const weightsByTier = {
    common: 8,
    rare: 4,
    epic: 2,
    legendary: 1,
  } as const;
  return weightsByTier[resolvePerkRarity(perk)];
}

function tickPerkDurations(state: GameState): GameState {
  const expiredLogs: string[] = [];
  let didChange = false;

  const nextPlayers = state.players.map((player) => {
    const currentShieldRounds = getShieldRounds(player);
    const decrementedShieldRounds = currentShieldRounds > 0 ? currentShieldRounds - 1 : 0;
    if (player.activePerkEffects.length === 0 && decrementedShieldRounds === currentShieldRounds)
      return player;

    let nextStats = { ...player.stats };
    let nextPerks = [...player.perks];
    let nextAntiPerks = [...player.antiPerks];
    const nextActivePerkEffects: ActivePerkEffect[] = [];

    for (const active of player.activePerkEffects) {
      if (active.remainingRounds === null) {
        nextActivePerkEffects.push(active);
        continue;
      }

      if (active.appliedTurn === state.turn && active.appliedAfterRoll) {
        nextActivePerkEffects.push(active);
        continue;
      }

      const remainingRounds = active.remainingRounds - 1;
      if (remainingRounds > 0) {
        didChange = true;
        nextActivePerkEffects.push({ ...active, remainingRounds });
        continue;
      }

      for (const effect of active.effects) {
        if (effect.kind === "numericDelta") {
          nextStats = applyNumericDelta(nextStats, effect, true);
        }
      }

      didChange = true;
      if (active.kind === "perk") nextPerks = stripPerkIdOnce(nextPerks, active.id);
      if (active.kind === "antiPerk") nextAntiPerks = stripPerkIdOnce(nextAntiPerks, active.id);
      expiredLogs.push(`${active.name ?? active.id} expired.`);
    }

    if (decrementedShieldRounds !== currentShieldRounds) didChange = true;

    return {
      ...player,
      stats: normalizeDice(nextStats),
      perks: nextPerks,
      antiPerks: nextAntiPerks,
      activePerkEffects: nextActivePerkEffects,
      shieldRoundsRemaining: decrementedShieldRounds,
      inventory: [...player.inventory],
    };
  });

  if (!didChange && expiredLogs.length === 0) return state;
  return {
    ...state,
    players: nextPlayers,
    log: expiredLogs.length > 0 ? [...expiredLogs, ...state.log].slice(0, 40) : state.log,
  };
}

function applyEffect(state: GameState, effect: GameEffect, sourcePlayerId: string): GameState {
  if (effect.kind === "numericDelta") {
    const target = effect.target ?? "self";
    const targetIds =
      target === "self"
        ? [sourcePlayerId]
        : target === "all"
          ? state.players.map((player) => player.id)
          : state.players
              .filter((player) => player.id !== sourcePlayerId)
              .map((player) => player.id);

    if (targetIds.length === 0) return state;

    const nextPlayers = state.players.map((player) => {
      if (!targetIds.includes(player.id)) return player;

      const nextStats: PlayerStats = { ...player.stats };
      nextStats[effect.stat] = clamp(
        nextStats[effect.stat] + effect.amount,
        effect.min,
        effect.max
      );

      return {
        ...player,
        stats: normalizeDice(nextStats),
      };
    });

    return { ...state, players: nextPlayers };
  }

  if (effect.kind === "probabilityDelta") {
    if (effect.singlePlayerOnly && state.players.length > 1) return state;
    if (effect.stat === "intermediaryProbability") {
      const fallbackMax = state.config.probabilityScaling.maxIntermediaryProbability;
      return {
        ...state,
        intermediaryProbability: clamp(
          state.intermediaryProbability + effect.amount,
          effect.min ?? 0,
          effect.max ?? fallbackMax
        ),
      };
    }
    const fallbackMax = state.config.probabilityScaling.maxAntiPerkProbability;
    return {
      ...state,
      antiPerkProbability: clamp(
        state.antiPerkProbability + effect.amount,
        effect.min ?? 0,
        effect.max ?? fallbackMax
      ),
    };
  }

  if (effect.kind === "scoreDelta") {
    const target = effect.target ?? "self";
    const targetIds =
      target === "self"
        ? [sourcePlayerId]
        : target === "all"
          ? state.players.map((player) => player.id)
          : state.players
              .filter((player) => player.id !== sourcePlayerId)
              .map((player) => player.id);

    if (targetIds.length === 0) return state;

    return {
      ...state,
      players: state.players.map((player) => {
        if (!targetIds.includes(player.id)) return player;
        return {
          ...player,
          score: clamp(player.score + effect.amount, effect.min ?? 0, effect.max),
        };
      }),
    };
  }

  if (effect.kind === "grantRoundControl") {
    return grantControl(state, sourcePlayerId, effect.control, effect.amount);
  }

  if (effect.kind === "roundControlDelta") {
    return {
      ...state,
      players: updatePlayer(state.players, sourcePlayerId, (player) => {
        const controls = getRoundControl(player);
        const delta = Math.max(0, Math.floor(Math.abs(effect.amount)));
        return {
          ...player,
          roundControl:
            effect.control === "pause"
              ? { ...controls, pauseCharges: Math.max(0, controls.pauseCharges - delta) }
              : { ...controls, skipCharges: Math.max(0, controls.skipCharges - delta) },
        };
      }),
    };
  }

  if (effect.kind === "setShieldRounds") {
    const rounds = Math.max(0, Math.floor(effect.rounds));
    if (rounds <= 0) return state;
    return {
      ...state,
      players: updatePlayer(state.players, sourcePlayerId, (player) => ({
        ...player,
        shieldRoundsRemaining: Math.max(getShieldRounds(player), rounds),
      })),
    };
  }

  if (effect.kind === "cleanseAntiPerks") {
    return {
      ...state,
      queuedRoundAudioEffect: null,
      activeRoundAudioEffect: null,
      players: updatePlayer(state.players, sourcePlayerId, (player) => {
        if (
          player.antiPerks.length === 0 &&
          player.activePerkEffects.every((active) => active.kind !== "antiPerk")
        ) {
          return player;
        }

        let nextStats = { ...player.stats };
        const keepEffects: ActivePerkEffect[] = [];
        for (const active of player.activePerkEffects) {
          if (active.kind !== "antiPerk") {
            keepEffects.push(active);
            continue;
          }
          for (const effect of active.effects) {
            if (effect.kind === "numericDelta") {
              nextStats = applyNumericDelta(nextStats, effect, true);
            }
          }
        }

        return {
          ...player,
          stats: normalizeDice(nextStats),
          antiPerks: [],
          activePerkEffects: keepEffects,
        };
      }),
    };
  }

  if (effect.kind === "setPendingRollMultiplier") {
    const multiplier = Math.max(1, effect.multiplier);
    return {
      ...state,
      players: updatePlayer(state.players, sourcePlayerId, (player) => ({
        ...player,
        pendingRollMultiplier: multiplier,
      })),
    };
  }

  if (effect.kind === "setPendingRollCeiling") {
    const ceiling = clamp(Math.floor(effect.ceiling), 1, 12);
    return {
      ...state,
      players: updatePlayer(state.players, sourcePlayerId, (player) => ({
        ...player,
        pendingRollCeiling: ceiling,
      })),
    };
  }

  if (effect.kind === "setPendingIntensityCap") {
    const cap = clamp(effect.cap, 0.1, 1);
    return {
      ...state,
      players: updatePlayer(state.players, sourcePlayerId, (player) => ({
        ...player,
        pendingIntensityCap: cap,
      })),
    };
  }

  return state;
}

function applyPerkToPlayer(
  state: GameState,
  sourcePlayerId: string,
  perk: PerkDefinition,
  source: AntiPerkHit["source"] = "self"
): GameState {
  if (perk.kind === "antiPerk") {
    const target = state.players.find((player) => player.id === sourcePlayerId);
    if (target && getShieldRounds(target) > 0) {
      return {
        ...state,
        log: [`${target.name} blocked ${perk.name} with Shield.`, ...state.log].slice(0, 40),
      };
    }
  }

  let nextState = state;
  if (["milker", "jackhammer", "succubus"].includes(perk.id)) {
    nextState = consumeAntiPerkById(state, {
      playerId: sourcePlayerId,
      perkId: "no-rest",
      reason: `${perk.name} replaced No Rest.`,
    });
  }

  for (const effect of perk.effects) {
    nextState = applyEffect(nextState, effect, sourcePlayerId);
  }

  const persistentEffects = perk.effects.filter(
    (effect): effect is NumericDeltaEffect => effect.kind === "numericDelta"
  );
  const isImmediate = perk.application === "immediate";

  const remainingRounds = isImmediate ? 0 : (perk.durationRounds ?? null);
  const kind: PerkKind = perk.kind;
  const effectsToStore = isImmediate ? perk.effects : persistentEffects;
  const finalState: GameState = {
    ...nextState,
    queuedRoundAudioEffect:
      kind === "antiPerk" && perk.id === "moaning-loop"
        ? { kind: "continuousMoaning", sourcePerkId: perk.id }
        : nextState.queuedRoundAudioEffect,
    players: updatePlayer(nextState.players, sourcePlayerId, (player) => ({
      ...player,
      perks: kind === "perk" ? [perk.id, ...player.perks] : player.perks,
      antiPerks: kind === "antiPerk" ? [perk.id, ...player.antiPerks] : player.antiPerks,
      activePerkEffects: [
        ...player.activePerkEffects,
        {
          id: perk.id,
          name: perk.name,
          kind,
          remainingRounds,
          effects: effectsToStore,
          appliedTurn: state.turn,
          appliedAfterRoll: state.lastRoll !== null,
        },
      ],
    })),
  };

  if (kind === "antiPerk") {
    const before = state.players.find((player) => player.id === sourcePlayerId);
    const after = finalState.players.find((player) => player.id === sourcePlayerId);
    let change: AntiPerkHit["change"];
    if (before && after) {
      for (const stat of ["score", "diceMax", "diceMin"] as const) {
        const from = stat === "score" ? before.score : before.stats[stat];
        const to = stat === "score" ? after.score : after.stats[stat];
        if (from !== to) {
          change = { stat, before: from, after: to };
          break;
        }
      }
    }
    finalState.pendingAntiPerkHits = [
      ...(nextState.pendingAntiPerkHits ?? []),
      { playerId: sourcePlayerId, perkId: perk.id, turn: state.turn, source, change },
    ];
  }
  return finalState;
}

export function eligibleCumRounds(state: GameState, rounds: InstalledRound[]) {
  const ids = state.config.singlePlayer.cumRoundIds;
  if (state.config.excludeCumRounds) {
    const excluded = new Set(ids);
    return getInstalledCumRounds(rounds).filter((round) => !excluded.has(round.id));
  }
  const selected = ids
    .map((id) => getRoundById(rounds, id))
    .filter((round): round is InstalledRound => Boolean(round));
  return selected.length ? selected : getInstalledCumRounds(rounds);
}

function queueCumRound(state: GameState, installedRounds: InstalledRound[]): GameState {
  const selectedRound = pickRandomEntry(eligibleCumRounds(state, installedRounds));
  if (!selectedRound) {
    return {
      ...state,
      sessionPhase: "completed",
      completionReason: "finished",
      log: ["Session completed.", ...state.log].slice(0, 40),
    };
  }

  return {
    ...state,
    sessionPhase: "cum",
    queuedRound: {
      fieldId: "cum-final",
      nodeId: "cum-final",
      roundId: selectedRound.id,
      roundName: selectedRound.name,
      selectionKind: "cum",
      poolId: null,
      phaseKind: "cum",
      campaignIndex: null,
    },
    nextCumRoundIndex: state.config.singlePlayer.cumRoundIds.length,
    log: [`Cum phase: ${selectedRound.name} queued.`, ...state.log].slice(0, 40),
  };
}

export function declineCumPoint(state: GameState): GameState {
  if (!state.pendingCumPointChoice) return state;
  return {
    ...state,
    pendingCumPointChoice: null,
    log: ["Cum Point skipped. Continuing the run.", ...state.log].slice(0, 40),
  };
}

export function acceptCumPoint(
  state: GameState,
  installedRounds: InstalledRound[],
  randomValue: () => number = Math.random
): GameState {
  const pending = state.pendingCumPointChoice;
  if (!pending || state.sessionPhase !== "normal") return state;
  const availableCumRounds = eligibleCumRounds(state, installedRounds);
  const selectedRound = availableCumRounds[Math.floor(randomValue() * availableCumRounds.length)];
  if (!selectedRound) {
    return {
      ...state,
      pendingCumPointChoice: null,
      log: ["Cum Point could not start because no Cum Round is available.", ...state.log].slice(
        0,
        40
      ),
    };
  }
  return {
    ...state,
    sessionPhase: "cum",
    pendingCumPointChoice: null,
    queuedRound: {
      fieldId: pending.nodeId,
      nodeId: pending.nodeId,
      roundId: selectedRound.id,
      roundName: selectedRound.name,
      selectionKind: "cumPoint",
      poolId: null,
      phaseKind: "cumPoint",
      campaignIndex: null,
    },
    log: [`Cum Point: ${selectedRound.name} queued.`, ...state.log].slice(0, 40),
  };
}

function startCumPhase(state: GameState, installedRounds: InstalledRound[]): GameState {
  if (state.sessionPhase !== "normal") return state;
  if (
    state.config.singlePlayer.cumRoundIds.length === 0 &&
    getInstalledCumRounds(installedRounds).length === 0
  ) {
    return {
      ...state,
      sessionPhase: "completed",
      completionReason: "finished",
      log: ["Final normal round reached. Session completed.", ...state.log].slice(0, 40),
    };
  }
  return queueCumRound(
    {
      ...state,
      sessionPhase: "cum",
      nextCumRoundIndex: 0,
    },
    installedRounds
  );
}

export function triggerPerkSelection(
  state: GameState,
  playerId: string,
  sourceFieldId: string,
  randoms?: {
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  if (
    state.pendingPerkSelection ||
    state.pendingPathChoice ||
    state.queuedRound ||
    state.activeRound
  )
    return state;
  const player = state.players.find((entry) => entry.id === playerId);
  if (!player) return state;

  const perkChoicePool = getPerkChoicePool(state.config);
  const options = pickUniqueWeighted(
    perkChoicePool,
    state.config.perkSelection.optionsPerPick,
    (perk) => getPerkRarityWeight(perk, player),
    randoms?.perkChoicesRolls
  );
  if (options.length === 0) {
    return {
      ...state,
      log: ["Perk selection skipped: no perks enabled.", ...state.log].slice(0, 40),
    };
  }

  const pendingPerkSelection: PendingPerkSelection = {
    playerId,
    fromFieldId: sourceFieldId,
    options,
  };

  return {
    ...state,
    pendingPerkSelection,
    log: [`Perk selection triggered at ${sourceFieldId}.`, ...state.log].slice(0, 40),
  };
}

export function triggerAutomaticAntiPerk(
  state: GameState,
  playerId: string,
  randoms?: { antiPerkTriggerRoll?: number; antiPerkSelectionRoll?: number }
): { state: GameState; triggered: boolean } {
  const antiPool = getEnabledAntiPerkPool(state.config);
  if (antiPool.length === 0) return { state, triggered: false };

  const triggerRoll = randoms?.antiPerkTriggerRoll ?? Math.random();
  if (triggerRoll >= state.antiPerkProbability) return { state, triggered: false };

  const selectedAntiPerk = pickUniqueWeighted(antiPool, 1, getAutomaticAntiPerkRarityWeight, [
    randoms?.antiPerkSelectionRoll ?? Math.random(),
  ])[0];
  if (!selectedAntiPerk) return { state, triggered: false };

  const target = state.players.find((player) => player.id === playerId);
  if (!target) return { state, triggered: false };
  if (getShieldRounds(target) > 0) {
    return {
      state: {
        ...state,
        log: [`${target.name} blocked ${selectedAntiPerk.name} with Shield.`, ...state.log].slice(
          0,
          40
        ),
      },
      triggered: false,
    };
  }

  const next = applyPerkToPlayer(state, playerId, selectedAntiPerk, "computer");
  const description = selectedAntiPerk.description.trim();
  return {
    state: {
      ...next,
      antiPerkTriggeredThisRound: false,
      log: [
        description.length > 0
          ? `Computer applied anti-perk: ${selectedAntiPerk.name} - ${description}`
          : `Computer applied anti-perk: ${selectedAntiPerk.name}.`,
        ...next.log,
      ].slice(0, 40),
    },
    triggered: true,
  };
}

function advanceTurn(state: GameState): GameState {
  const withTickedPerks = tickPerkDurations(state);
  const nextPlayerIndex = (withTickedPerks.currentPlayerIndex + 1) % withTickedPerks.players.length;
  return appendAutomationEvent(
    {
      ...withTickedPerks,
      currentPlayerIndex: nextPlayerIndex,
      turn: withTickedPerks.turn + 1,
    },
    {
      kind: "session.timer",
      playerId: withTickedPerks.players[nextPlayerIndex]?.id,
      nodeId: withTickedPerks.players[nextPlayerIndex]?.currentNodeId,
      timer: "turnStarted",
    }
  );
}

function getValidOutgoingEdges(
  state: GameState,
  nodeId: string,
  playerMoney: number
): RuntimeGraphEdge[] {
  const edgeIds = state.config.runtimeGraph.outgoingEdgeIdsByNodeId[nodeId] ?? [];
  return edgeIds
    .map((edgeId) => state.config.runtimeGraph.edgesById[edgeId])
    .filter((edge): edge is RuntimeGraphEdge => Boolean(edge))
    .filter((edge) => {
      if (edge.fromNodeId !== nodeId) return false;
      const targetIndex = state.config.runtimeGraph.nodeIndexById[edge.toNodeId];
      const targetField =
        typeof targetIndex === "number" ? state.config.board[targetIndex] : undefined;
      return (
        targetField?.id === edge.toNodeId &&
        Number.isFinite(edge.gateCost) &&
        edge.gateCost >= 0 &&
        playerMoney >= edge.gateCost
      );
    });
}

function getRandomRoundHistoryKey(nodeId: string): string {
  return `__random-node__:${nodeId}`;
}

function getRandomPoolHistoryKey(poolId: string): string {
  return `__random-pool__:${poolId}`;
}

function resolveRandomInstalledRound(
  state: GameState,
  installedRounds: ReadonlyArray<InstalledRound>,
  nodeId: string
): { roundId: string | null; nextState: GameState; historyKey: string } {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];
  const selectionMode = field?.randomSelectionMode ?? "installed";
  const historyKey =
    selectionMode === "pool" && field?.randomPoolId
      ? getRandomPoolHistoryKey(field.randomPoolId)
      : getRandomRoundHistoryKey(nodeId);
  const pool =
    selectionMode === "pool" && field?.randomPoolId
      ? state.config.runtimeGraph.randomRoundPoolsById[field.randomPoolId]
      : state.config.runtimeGraph.randomRoundPoolsById["__installed-rounds__"];
  // Older saves can predate the synthetic installed-round pool. Preserve authored
  // pools (including empty ones) and apply the same filters to the legacy fallback.
  const sourceCandidates =
    pool?.candidates ??
    (selectionMode === "installed"
      ? installedRounds
          .filter((round) => !round.isDisabled)
          .map((round) => ({ roundId: round.id, weight: 1 }))
      : []);
  const candidates = sourceCandidates.filter((candidate) => {
    const round = getRoundById([...installedRounds], candidate.roundId);
    if (!round) return false;
    if ((round.type ?? "Normal") !== "Normal" || round.excludeFromRandom) return false;
    return roundMatchesRandomFilter(round, field?.randomFilter);
  });

  if (candidates.length === 0) {
    return { roundId: null, nextState: state, historyKey };
  }

  const playedSet = new Set(state.playedRoundIdsByPool[historyKey] ?? []);
  const unplayed = candidates.filter((candidate) => !playedSet.has(candidate.roundId));
  const source = unplayed.length > 0 ? unplayed : candidates;
  const pickedRoundId = pickWeightedRoundId(source);

  if (!pickedRoundId) {
    return { roundId: null, nextState: state, historyKey };
  }

  const knownPlayed = state.playedRoundIdsByPool[historyKey] ?? [];
  return {
    roundId: pickedRoundId,
    historyKey,
    nextState: {
      ...state,
      playedRoundIdsByPool: {
        ...state.playedRoundIdsByPool,
        [historyKey]: knownPlayed.includes(pickedRoundId)
          ? knownPlayed
          : [...knownPlayed, pickedRoundId],
      },
    },
  };
}

function queueRoundFromNode(
  state: GameState,
  installedRounds: InstalledRound[],
  nodeId: string,
  roundId: string,
  selectionKind: "fixed" | "random",
  poolId: string | null
): GameState {
  const round = getRoundById(installedRounds, roundId);
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId];
  const field = typeof nodeIndex === "number" ? state.config.board[nodeIndex] : undefined;

  return appendAutomationEvent(
    {
      ...state,
      queuedRound: {
        fieldId: field?.id ?? nodeId,
        nodeId,
        roundId,
        playlistRoundIds: field?.playlistRoundIds,
        roundName: round?.name ?? field?.name ?? roundId,
        skippable: field?.skippable,
        selectionKind,
        poolId,
        phaseKind: "normal",
        campaignIndex: typeof nodeIndex === "number" ? nodeIndex : null,
        roundCountdownDurationSec: field?.roundCountdownDurationSec,
        roundOverlineLabel: field?.roundOverlineLabel,
        roundTransitionPalette: field?.roundTransitionPalette,
      },
      log: [
        `${state.players[state.currentPlayerIndex]?.name ?? "Player"} landed on ${field?.name ?? nodeId}. ${round?.name ?? field?.name ?? roundId} starts after countdown.`,
        ...state.log,
      ].slice(0, 40),
    },
    {
      kind: "round.lifecycle",
      nodeId,
      playerId: state.players[state.currentPlayerIndex]?.id,
      roundPhase: "queued",
    }
  );
}

function canSkipQueuedRound(state: GameState): boolean {
  return Boolean(state.queuedRound?.skippable && state.queuedRound?.phaseKind === "normal");
}

function movePlayerToNode(state: GameState, playerId: string, nodeId: string): GameState {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const previousNodeId = state.players.find((player) => player.id === playerId)?.currentNodeId;
  const movedState = {
    ...state,
    players: updatePlayer(state.players, playerId, (player) => ({
      ...player,
      currentNodeId: nodeId,
      position: nodeIndex,
    })),
  };
  const withLeaveEvent = previousNodeId
    ? appendAutomationEvent(movedState, {
        kind: "node.leave",
        playerId,
        nodeId: previousNodeId,
        previousNodeId,
      })
    : movedState;
  return appendAutomationEvent(withLeaveEvent, {
    kind: "node.enter",
    playerId,
    nodeId,
    previousNodeId,
  });
}

function resolveSafePointLanding(
  state: GameState,
  nodeId: string
): { state: GameState; stopMovement: boolean; stoppedAtSafePoint: boolean } {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];

  if (!field) {
    return { state, stopMovement: false, stoppedAtSafePoint: false };
  }

  if (field.kind === "safePoint") {
    const currentPlayer = state.players[state.currentPlayerIndex];
    return {
      state: {
        ...state,
        pendingCumPointChoice:
          field.cumPoint && state.players.length === 1 && currentPlayer
            ? { playerId: currentPlayer.id, nodeId }
            : state.pendingCumPointChoice,
        bonusRolls: state.bonusRolls + 1,
        log: [
          `${state.players[state.currentPlayerIndex]?.name ?? "Player"} reached safe point ${field.name}. Movement stops and reroll is granted.`,
          ...state.log,
        ].slice(0, 40),
      },
      stopMovement: true,
      stoppedAtSafePoint: true,
    };
  }

  return { state, stopMovement: false, stoppedAtSafePoint: false };
}

function resolveCatapultLanding(
  state: GameState,
  nodeId: string
): { state: GameState; bonusSteps: number } {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];

  if (!field || field.kind !== "catapult") {
    return { state, bonusSteps: 0 };
  }

  const forward =
    typeof field.catapultForward === "number" ? Math.max(1, Math.floor(field.catapultForward)) : 0;
  if (forward <= 0) {
    return { state, bonusSteps: 0 };
  }

  return {
    state: {
      ...state,
      log: [
        `${state.players[state.currentPlayerIndex]?.name ?? "Player"} hit a catapult at ${field.name}! Flying forward ${forward} more node${forward !== 1 ? "s" : ""}.`,
        ...state.log,
      ].slice(0, 40),
    },
    bonusSteps: forward,
  };
}

function resolveForcedRoundLanding(
  state: GameState,
  installedRounds: InstalledRound[],
  nodeId: string
): { state: GameState; stopMovement: boolean; stoppedAtForcedRound: boolean } {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];

  if (!field || !field.forceStop) {
    return { state, stopMovement: false, stoppedAtForcedRound: false };
  }

  if (field.kind === "round" && field.fixedRoundId) {
    return {
      state: queueRoundFromNode(state, installedRounds, nodeId, field.fixedRoundId, "fixed", null),
      stopMovement: true,
      stoppedAtForcedRound: true,
    };
  }

  if (field.kind === "perk") {
    return {
      state: resolveFinalNodeLanding(state, installedRounds),
      stopMovement: true,
      stoppedAtForcedRound: true,
    };
  }

  return { state, stopMovement: false, stoppedAtForcedRound: false };
}

function grantPerkToInventory(state: GameState, playerId: string, perk: PerkDefinition): GameState {
  const inventoryItem = createInventoryItem(state, perk, playerId);
  return {
    ...state,
    players: updatePlayer(state.players, playerId, (player) => ({
      ...player,
      inventory: [inventoryItem, ...player.inventory],
    })),
  };
}

function resolveTerminalLanding(
  state: GameState,
  installedRounds: InstalledRound[],
  nodeId: string
): { state: GameState; stopMovement: boolean; stoppedAtEnd: boolean } {
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];

  if (!field || field.kind !== "end") {
    return { state, stopMovement: false, stoppedAtEnd: false };
  }

  if (isEndlessMode(state)) {
    return { state, stopMovement: true, stoppedAtEnd: false };
  }

  return {
    state: startCumPhase(state, installedRounds),
    stopMovement: true,
    stoppedAtEnd: true,
  };
}

function resolveFinalNodeLanding(
  state: GameState,
  installedRounds: InstalledRound[],
  randoms?: {
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  const player = state.players[state.currentPlayerIndex];
  if (!player) return state;

  const nodeId = player.currentNodeId;
  const nodeIndex = state.config.runtimeGraph.nodeIndexById[nodeId] ?? 0;
  const field = state.config.board[nodeIndex];
  if (!field) return state;

  if (player.antiPerks.includes("succubus")) {
    const forcedRoundId = pickSuccubusRoundId(installedRounds);
    if (forcedRoundId) {
      const queued = queueRoundFromNode(
        state,
        installedRounds,
        nodeId,
        forcedRoundId,
        "random",
        "succubus"
      );
      return consumeAntiPerkById(queued, {
        playerId: player.id,
        perkId: "succubus",
        reason: "Succubus forced a high-difficulty round.",
      });
    }
  }

  if (field.kind === "round" && field.fixedRoundId) {
    return queueRoundFromNode(state, installedRounds, nodeId, field.fixedRoundId, "fixed", null);
  }

  if (field.kind === "randomRound") {
    const resolved = resolveRandomInstalledRound(state, installedRounds, nodeId);
    if (!resolved.roundId) {
      return {
        ...resolved.nextState,
        log: [
          `Random round node ${field.name} has no installed rounds to play.`,
          ...resolved.nextState.log,
        ].slice(0, 40),
      };
    }

    return queueRoundFromNode(
      resolved.nextState,
      installedRounds,
      nodeId,
      resolved.roundId,
      "random",
      resolved.historyKey
    );
  }

  if (field.kind === "perk") {
    const configuredPerkId = typeof field.visualId === "string" ? field.visualId.trim() : "";
    if (configuredPerkId.length > 0) {
      const configuredPerk = getPerkById(configuredPerkId);
      if (!configuredPerk) {
        return {
          ...state,
          log: [
            `Perk node ${field.name} references unknown perk ${configuredPerkId}.`,
            ...state.log,
          ].slice(0, 40),
        };
      }

      if (state.config.pauseOverflow && grantsSkip(configuredPerk))
        return { ...state, controlNotice: { kind: "disabled" } };
      const isAntiPerk = configuredPerk.kind === "antiPerk";
      const applied = field.giftGuaranteedPerk
        ? grantPerkToInventory(state, player.id, configuredPerk)
        : applyPerkToPlayer(state, player.id, configuredPerk, "board");
      return {
        ...applied,
        log: [
          field.giftGuaranteedPerk
            ? isAntiPerk
              ? `Guaranteed anti-perk gifted: ${configuredPerk.name}.`
              : `Guaranteed perk gifted: ${configuredPerk.name}.`
            : isAntiPerk
              ? `Guaranteed applied anti-perk: ${configuredPerk.name}.`
              : `Guaranteed perk: ${configuredPerk.name}.`,
          ...applied.log,
        ].slice(0, 40),
      };
    }

    return triggerPerkSelection(state, player.id, field.id, randoms);
  }

  if (field.kind === "catapult") {
    const catapultResult = resolveCatapultLanding(state, nodeId);
    if (catapultResult.bonusSteps > 0) {
      const traversed = traverseMovement(
        catapultResult.state,
        installedRounds,
        catapultResult.bonusSteps,
        [nodeId],
        randoms
      );
      return traversed.state;
    }
  }

  return state;
}

function continueTraversalWithEdge(
  state: GameState,
  installedRounds: InstalledRound[],
  edge: RuntimeGraphEdge,
  remainingSteps: number,
  traversedNodeIds: string[]
): {
  state: GameState;
  stoppedAtSafePoint: boolean;
  stoppedAtForcedRound: boolean;
  stoppedAtEnd: boolean;
  remainingSteps: number;
  traversedNodeIds: string[];
} {
  const currentPlayer = state.players[state.currentPlayerIndex];
  if (!currentPlayer) {
    return {
      state,
      stoppedAtSafePoint: false,
      stoppedAtForcedRound: false,
      stoppedAtEnd: false,
      remainingSteps,
      traversedNodeIds,
    };
  }

  const afterPayment = {
    ...state,
    players: updatePlayer(state.players, currentPlayer.id, (player) => ({
      ...player,
      money: Math.max(0, player.money - edge.gateCost),
    })),
  };
  const moved = movePlayerToNode(afterPayment, currentPlayer.id, edge.toNodeId);
  const nextTraversed = [...traversedNodeIds, edge.toNodeId];
  const afterLanding = resolveSafePointLanding(moved, edge.toNodeId);
  const afterCatapult = afterLanding.stoppedAtSafePoint
    ? { state: afterLanding.state, bonusSteps: 0 }
    : (() => {
        const nodeIdx = afterLanding.state.config.runtimeGraph.nodeIndexById[edge.toNodeId] ?? 0;
        const tileField = afterLanding.state.config.board[nodeIdx];
        if (tileField?.catapultLandingOnly) {
          return { state: afterLanding.state, bonusSteps: 0 };
        }
        return resolveCatapultLanding(afterLanding.state, edge.toNodeId);
      })();
  const afterForcedRound = resolveForcedRoundLanding(
    afterCatapult.state,
    installedRounds,
    edge.toNodeId
  );
  const afterTerminal = resolveTerminalLanding(
    afterForcedRound.state,
    installedRounds,
    edge.toNodeId
  );

  return {
    state: afterTerminal.state,
    stoppedAtSafePoint: afterLanding.stoppedAtSafePoint,
    stoppedAtForcedRound: afterForcedRound.stoppedAtForcedRound,
    stoppedAtEnd: afterTerminal.stoppedAtEnd,
    remainingSteps: remainingSteps - 1 + afterCatapult.bonusSteps,
    traversedNodeIds: nextTraversed,
  };
}

function traverseMovement(
  state: GameState,
  installedRounds: InstalledRound[],
  remainingSteps: number,
  traversedNodeIds: string[],
  randoms?: {
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): { state: GameState; stoppedAtSafePoint: boolean } {
  let nextState = state;
  let steps = remainingSteps;
  let path = traversedNodeIds;
  let stoppedAtSafePoint = false;
  let stoppedAtForcedRound = false;
  let stoppedAtEnd = false;

  while (steps > 0) {
    const currentPlayer = nextState.players[nextState.currentPlayerIndex];
    if (!currentPlayer) break;

    const outgoing = getValidOutgoingEdges(
      nextState,
      currentPlayer.currentNodeId,
      currentPlayer.money
    );
    if (outgoing.length === 0) {
      break;
    }

    if (outgoing.length > 1) {
      const pendingPathChoice: PendingPathChoice = {
        playerId: currentPlayer.id,
        fromNodeId: currentPlayer.currentNodeId,
        remainingSteps: steps,
        traversedNodeIds: path,
        options: outgoing.map((edge) => {
          const targetIndex = nextState.config.runtimeGraph.nodeIndexById[edge.toNodeId] ?? 0;
          const targetField = nextState.config.board[targetIndex];
          return {
            edgeId: edge.id,
            toNodeId: edge.toNodeId,
            toFieldName: targetField?.name ?? edge.toNodeId,
            gateCost: edge.gateCost,
            label: edge.label,
          };
        }),
      };

      return {
        state: appendAutomationEvent(
          {
            ...nextState,
            pendingPathChoice,
            lastTraversalPathNodeIds: path,
            log: ["Path choice required.", ...nextState.log].slice(0, 40),
          },
          {
            kind: "board.pathChoiceStarted",
            playerId: currentPlayer.id,
            nodeId: currentPlayer.currentNodeId,
          }
        ),
        stoppedAtSafePoint,
      };
    }

    const selectedEdge = outgoing[0];
    if (!selectedEdge) break;
    const traversed = continueTraversalWithEdge(
      nextState,
      installedRounds,
      selectedEdge,
      steps,
      path
    );

    nextState = traversed.state;
    steps = traversed.remainingSteps;
    path = traversed.traversedNodeIds;
    stoppedAtSafePoint = traversed.stoppedAtSafePoint;
    stoppedAtForcedRound = traversed.stoppedAtForcedRound;
    stoppedAtEnd = traversed.stoppedAtEnd;

    if (
      stoppedAtSafePoint ||
      stoppedAtForcedRound ||
      stoppedAtEnd ||
      nextState.queuedRound ||
      nextState.activeRound ||
      nextState.pendingPerkSelection ||
      nextState.sessionPhase !== "normal"
    ) {
      break;
    }
  }

  if (
    !stoppedAtSafePoint &&
    !stoppedAtForcedRound &&
    !stoppedAtEnd &&
    !nextState.pendingPathChoice &&
    !nextState.pendingPerkSelection &&
    !nextState.queuedRound &&
    !nextState.activeRound &&
    nextState.sessionPhase === "normal"
  ) {
    nextState = resolveFinalNodeLanding(nextState, installedRounds, randoms);
  }

  return {
    state: {
      ...nextState,
      lastTraversalPathNodeIds: path,
    },
    stoppedAtSafePoint,
  };
}

export function selectPathEdge(
  state: GameState,
  edgeId: string,
  installedRounds: InstalledRound[],
  randoms?: {
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  const pending = state.pendingPathChoice;
  if (!pending) return state;

  const edge = state.config.runtimeGraph.edgesById[edgeId];
  if (!edge || edge.fromNodeId !== pending.fromNodeId) return state;
  if (!pending.options.some((option) => option.edgeId === edgeId)) return state;

  const targetIndex = state.config.runtimeGraph.nodeIndexById[edge.toNodeId];
  const targetField = typeof targetIndex === "number" ? state.config.board[targetIndex] : undefined;
  if (targetField?.id !== edge.toNodeId) return state;
  if (!Number.isFinite(edge.gateCost) || edge.gateCost < 0) return state;

  const currentPlayer = state.players[state.currentPlayerIndex];
  if (
    !currentPlayer ||
    currentPlayer.id !== pending.playerId ||
    currentPlayer.money < edge.gateCost
  ) {
    return state;
  }

  const afterChoice = {
    ...state,
    pendingPathChoice: null,
  };

  const traversedFirst = continueTraversalWithEdge(
    afterChoice,
    installedRounds,
    edge,
    pending.remainingSteps,
    pending.traversedNodeIds
  );

  let next = appendAutomationEvent(
    {
      ...traversedFirst.state,
      lastTraversalPathNodeIds: traversedFirst.traversedNodeIds,
    },
    {
      kind: "board.pathChoiceResolved",
      playerId: currentPlayer.id,
      nodeId: edge.toNodeId,
    }
  );

  if (
    traversedFirst.stoppedAtSafePoint ||
    traversedFirst.stoppedAtForcedRound ||
    traversedFirst.stoppedAtEnd ||
    next.queuedRound ||
    next.activeRound ||
    next.pendingPerkSelection ||
    next.sessionPhase !== "normal"
  ) {
    return next;
  }

  if (traversedFirst.remainingSteps <= 0) {
    next = resolveFinalNodeLanding(next, installedRounds, randoms);
  } else {
    const continued = traverseMovement(
      next,
      installedRounds,
      traversedFirst.remainingSteps,
      traversedFirst.traversedNodeIds,
      randoms
    );
    next = continued.state;
    if (continued.stoppedAtSafePoint) {
      return next;
    }
  }
  if (
    next.pendingPathChoice ||
    next.queuedRound ||
    next.activeRound ||
    next.pendingPerkSelection ||
    next.sessionPhase !== "normal"
  ) {
    return next;
  }

  return advanceTurn(next);
}

export function resolvePathChoiceTimeout(
  state: GameState,
  installedRounds: InstalledRound[],
  randoms?: {
    pathChoiceRoll?: number;
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  const pending = state.pendingPathChoice;
  if (!pending || pending.options.length === 0) return state;

  const currentPlayer = state.players[state.currentPlayerIndex];
  if (!currentPlayer) return state;

  const validOptions = pending.options.filter((option) => {
    const edge = state.config.runtimeGraph.edgesById[option.edgeId];
    if (!edge || edge.fromNodeId !== pending.fromNodeId) return false;
    const targetIndex = state.config.runtimeGraph.nodeIndexById[edge.toNodeId];
    const targetField =
      typeof targetIndex === "number" ? state.config.board[targetIndex] : undefined;
    return (
      targetField?.id === edge.toNodeId &&
      Number.isFinite(edge.gateCost) &&
      edge.gateCost >= 0 &&
      currentPlayer.money >= edge.gateCost
    );
  });

  if (validOptions.length === 0) {
    return {
      ...state,
      pendingPathChoice: null,
      log: ["No valid edge available. Turn continues.", ...state.log].slice(0, 40),
    };
  }

  const weighted = validOptions.map((option) => {
    const edge = state.config.runtimeGraph.edgesById[option.edgeId];
    return {
      edgeId: option.edgeId,
      weight: edge?.weight ?? 1,
    };
  });

  const selectedEdgeId = pickWeightedRoundId(
    weighted.map((entry) => ({ roundId: entry.edgeId, weight: entry.weight })),
    randoms?.pathChoiceRoll
  );
  if (!selectedEdgeId) return state;

  return selectPathEdge(state, selectedEdgeId, installedRounds, randoms);
}

export function createInitialGameState(
  config: GameConfig,
  options?: {
    initialHighscore?: number;
    playedRoundIdsByPool?: Record<string, string[]>;
    progressionModifiers?: ProgressionModifiers;
  }
): GameState {
  if (config.pauseOverflow) {
    const allowed = (id: string) => {
      const perk = getPerkById(id);
      return !perk || !grantsSkip(perk);
    };
    config = {
      ...config,
      perkPool: {
        enabledPerkIds: config.perkPool.enabledPerkIds.filter(allowed),
        enabledAntiPerkIds: config.perkPool.enabledAntiPerkIds.filter(allowed),
      },
    };
  }
  const initialHighscore = Math.max(0, options?.initialHighscore ?? 0);
  const progression = options?.progressionModifiers;
  const diceMin = clamp(config.dice.min + (progression?.diceMin ?? 0), 1, 20);
  const diceMax = clamp(
    Math.max(diceMin, config.dice.max + (progression?.diceMax ?? 0)),
    diceMin,
    20
  );
  const startNodeId = config.runtimeGraph.startNodeId;
  const startIndex = config.runtimeGraph.nodeIndexById[startNodeId] ?? 0;
  const initialIntermediaryProbability = clamp(
    config.probabilityScaling.initialIntermediaryProbability +
      (progression?.initialIntermediaryProbability ?? 0),
    0,
    1
  );
  const initialAntiPerkProbability = clamp(
    config.probabilityScaling.initialAntiPerkProbability +
      (progression?.initialAntiPerkProbability ?? 0),
    0,
    1
  );
  const starterInventory = (progression?.starterPerkIds ?? [])
    .map((perkId, index): InventoryItem | null => {
      const resolvedPerkId =
        perkId === "__random__"
          ? config.perkPool.enabledPerkIds[
              Math.floor(Math.random() * config.perkPool.enabledPerkIds.length)
            ]
          : perkId;
      if (!resolvedPerkId) return null;
      const perk = getPerkById(resolvedPerkId);
      if (!perk || (config.pauseOverflow && grantsSkip(perk))) return null;
      return {
        itemId: `progression-${perkId}-${index}`,
        perkId: resolvedPerkId,
        kind: perk.kind,
        name: perk.name,
        cost: perk.cost,
        acquiredTurn: 0,
      };
    })
    .filter((entry): entry is InventoryItem => entry !== null);

  return {
    config: {
      ...config,
      perkSelection: {
        ...config.perkSelection,
        optionsPerPick: clamp(
          config.perkSelection.optionsPerPick + (progression?.optionsPerPick ?? 0),
          1,
          10
        ),
        triggerChancePerCompletedRound: clamp(
          config.perkSelection.triggerChancePerCompletedRound +
            (progression?.perkTriggerChance ?? 0),
          0,
          1
        ),
      },
      probabilityScaling: {
        ...config.probabilityScaling,
        initialIntermediaryProbability,
        intermediaryIncreasePerRound: clamp(
          config.probabilityScaling.intermediaryIncreasePerRound +
            (progression?.intermediaryIncreasePerRound ?? 0),
          0,
          1
        ),
        initialAntiPerkProbability,
        antiPerkIncreasePerRound: clamp(
          config.probabilityScaling.antiPerkIncreasePerRound +
            (progression?.antiPerkIncreasePerRound ?? 0),
          0,
          1
        ),
      },
      economy: {
        ...config.economy,
        startingMoney: Math.max(
          0,
          config.economy.startingMoney + (progression?.startingMoney ?? 0)
        ),
        moneyPerCompletedRound: Math.max(
          0,
          config.economy.moneyPerCompletedRound + (progression?.moneyPerCompletedRound ?? 0)
        ),
        startingScore: Math.max(
          0,
          config.economy.startingScore + (progression?.startingScore ?? 0)
        ),
        scorePerCompletedRound: Math.max(
          0,
          config.economy.scorePerCompletedRound + (progression?.scorePerCompletedRound ?? 0)
        ),
      },
    },
    players: [
      {
        id: "p1",
        name: "Player 1",
        currentNodeId: startNodeId,
        position: startIndex,
        stats: {
          diceMin,
          diceMax,
          roundPauseMs:
            coerceFiniteNumber(config.roundStartDelayMs, 20_000) +
            (progression?.pauseDurationMs ?? 0),
          perkFrequency: 0,
          perkLuck: 0,
        },
        money: Math.max(0, config.economy.startingMoney + (progression?.startingMoney ?? 0)),
        score: Math.max(0, config.economy.startingScore + (progression?.startingScore ?? 0)),
        perks: [],
        antiPerks: [],
        inventory: starterInventory,
        activePerkEffects: [],
        roundControl: {
          pauseCharges: Math.min(
            config.pauseOverflow?.pauses ?? Infinity,
            Math.max(0, Math.floor(progression?.startingPauseCharges ?? 0))
          ),
          skipCharges: config.pauseOverflow
            ? 0
            : Math.max(0, Math.floor(progression?.startingSkipCharges ?? 0)),
          pauseDurationMs: Math.max(1000, 15_000 + Math.floor(progression?.pauseDurationMs ?? 0)),
        },
        shieldRoundsRemaining: Math.max(0, Math.floor(progression?.shieldRounds ?? 0)),
        pendingRollMultiplier:
          progression?.pendingRollMultiplier && progression.pendingRollMultiplier > 1
            ? progression.pendingRollMultiplier
            : null,
        pendingRollCeiling: null,
        pendingIntensityCap:
          progression?.pendingIntensityCap && progression.pendingIntensityCap < 0
            ? clamp(1 + progression.pendingIntensityCap, 0.5, 1)
            : null,
      },
    ],
    currentPlayerIndex: 0,
    turn: 1,
    sessionPhase: "normal",
    bonusRolls: 0,
    nextCumRoundIndex: 0,
    highscore: initialHighscore,
    intermediaryProbability: clamp(
      initialIntermediaryProbability,
      0,
      config.probabilityScaling.maxIntermediaryProbability
    ),
    antiPerkProbability: clamp(
      initialAntiPerkProbability,
      0,
      config.probabilityScaling.maxAntiPerkProbability
    ),
    antiPerkTriggeredThisRound: false,
    queuedRound: null,
    activeRound: null,
    queuedRoundAudioEffect: null,
    activeRoundAudioEffect: null,
    pendingPathChoice: null,
    pendingPerkSelection: null,
    pendingCumPointChoice: null,
    lastTraversalPathNodeIds: [startNodeId],
    playedRoundIdsByPool: { ...(options?.playedRoundIdsByPool ?? {}) },
    automationState: createInitialAutomationState(),
    runtimeMapOverrides: {
      backgroundOverride: null,
    },
    runtimeMusicState: {
      currentTrackId: config.playlistMusic?.tracks[0]?.id ?? null,
      currentTrackName: config.playlistMusic?.tracks[0]?.name ?? null,
      isPlaying: Boolean(config.playlistMusic?.tracks[0]),
      loop: config.playlistMusic?.loop ?? true,
    },
    recentAutomationEvents: [],
    ruleCooldownsById: {},
    automationRuleOverrides: {},
    restTimerPaused: false,
    restTimerRemainingMsOverride: null,
    log: ["Game initialized."],
    lastRoll: null,
    completionReason: null,
    endlessRoundsCompleted: 0,
  };
}

export function reportPlayerCum(state: GameState): GameState {
  if (state.sessionPhase === "completed") return state;
  return {
    ...state,
    sessionPhase: "completed",
    completionReason: "self_reported_cum",
    queuedRound: null,
    activeRound: null,
    queuedRoundAudioEffect: null,
    activeRoundAudioEffect: null,
    pendingPathChoice: null,
    pendingPerkSelection: null,
    pendingCumPointChoice: null,
    log: ["Run ended: player confirmed cum.", ...state.log].slice(0, 40),
  };
}

export function rollTurn(
  state: GameState,
  installedRounds: InstalledRound[],
  forcedRoll?: number,
  randoms?: {
    baseRoll?: number;
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  if (state.sessionPhase !== "normal") return state;
  if (
    state.pendingPerkSelection ||
    state.pendingPathChoice ||
    state.pendingCumPointChoice ||
    state.activeRound
  )
    return state;
  if (state.queuedRound && !canSkipQueuedRound(state)) return state;

  const player = state.players[state.currentPlayerIndex];
  if (!player) return state;

  const baseRoll =
    typeof forcedRoll === "number"
      ? clamp(Math.floor(forcedRoll), player.stats.diceMin, player.stats.diceMax)
      : (randoms?.baseRoll ?? randomInt(player.stats.diceMin, player.stats.diceMax));
  const rollCeiling =
    player.pendingRollCeiling == null ? null : clamp(Math.floor(player.pendingRollCeiling), 1, 12);
  const cappedBaseRoll = rollCeiling == null ? baseRoll : Math.min(baseRoll, rollCeiling);
  const rollMultiplier = Math.max(1, Math.floor(player.pendingRollMultiplier ?? 1));
  const roll = Math.max(1, Math.floor(cappedBaseRoll * rollMultiplier));

  const movedState: GameState = {
    ...state,
    queuedRound: null,
    players: updatePlayer(state.players, player.id, (entry) => ({
      ...entry,
      pendingRollMultiplier: null,
      pendingRollCeiling: null,
      activePerkEffects: entry.activePerkEffects.filter(
        (effect) =>
          !(
            effect.remainingRounds === 0 &&
            effect.effects.some(
              (e) => e.kind === "setPendingRollCeiling" || e.kind === "setPendingRollMultiplier"
            )
          )
      ),
    })),
    lastRoll: roll,
    log: [
      rollCeiling !== null && cappedBaseRoll !== baseRoll
        ? rollMultiplier > 1
          ? `${player.name} rolled ${baseRoll}, Snake Eyes capped it to ${cappedBaseRoll}, and Doubler boosted it to ${roll}.`
          : `${player.name} rolled ${baseRoll}, but Snake Eyes capped it to ${roll}.`
        : rollMultiplier > 1
          ? `${player.name} rolled ${baseRoll} and Doubler boosted it to ${roll}.`
          : `${player.name} rolled ${roll}.`,
      ...state.log,
    ].slice(0, 40),
    lastTraversalPathNodeIds: [player.currentNodeId],
  };

  const resolved = traverseMovement(movedState, installedRounds, roll, [player.currentNodeId], {
    antiPerkTriggerRoll: randoms?.antiPerkTriggerRoll,
    antiPerkSelectionRoll: randoms?.antiPerkSelectionRoll,
    perkChoicesRolls: randoms?.perkChoicesRolls,
  });

  if (
    resolved.stoppedAtSafePoint ||
    resolved.state.pendingPathChoice ||
    resolved.state.pendingPerkSelection ||
    resolved.state.queuedRound ||
    resolved.state.activeRound ||
    resolved.state.sessionPhase !== "normal"
  ) {
    return resolved.state;
  }

  return advanceTurn(resolved.state);
}

export function triggerQueuedRound(state: GameState): GameState {
  if (!state.queuedRound) return state;
  const currentPlayerId = state.players[state.currentPlayerIndex]?.id;
  const withResolvedNoRest =
    currentPlayerId && state.players[state.currentPlayerIndex]?.antiPerks.includes("no-rest")
      ? consumeAntiPerkById(state, {
          playerId: currentPlayerId,
          perkId: "no-rest",
          reason: "No-rest ended when the round started.",
        })
      : state;
  return appendAutomationEvent(
    {
      ...withResolvedNoRest,
      activeRound: state.queuedRound,
      activeRoundAudioEffect: withResolvedNoRest.queuedRoundAudioEffect,
      queuedRound: null,
      queuedRoundAudioEffect: null,
      log: [`${state.queuedRound.roundName} started.`, ...withResolvedNoRest.log].slice(0, 40),
    },
    {
      kind: "round.lifecycle",
      playerId: currentPlayerId,
      nodeId: state.queuedRound.nodeId,
      roundPhase: "started",
    }
  );
}

export function shouldAutoStartQueuedRound(state: GameState): boolean {
  return Boolean(state.queuedRound && !canSkipQueuedRound(state));
}

export function completeRound(
  state: GameState,
  summary: CompletedRoundSummary | undefined,
  installedRounds: InstalledRound[],
  randoms?: {
    perkTriggerRoll?: number;
    antiPerkTriggerRoll?: number;
    antiPerkSelectionRoll?: number;
    perkChoicesRolls?: number[];
  }
): GameState {
  if (!state.activeRound) return state;

  const currentPlayer = state.players[state.currentPlayerIndex];
  if (!currentPlayer) return state;

  const activeRound = state.activeRound;
  if (activeRound.phaseKind === "cum" || activeRound.phaseKind === "cumPoint") {
    const isCumPoint = activeRound.phaseKind === "cumPoint";
    const cumOutcome: CumRoundOutcome = summary?.cumOutcome ?? "did_not_cum";
    if (cumOutcome === "failed_instruction") {
      return appendAutomationEvent(
        {
          ...state,
          activeRound: null,
          sessionPhase: "completed",
          completionReason: isCumPoint ? "cum_point_instruction_failed" : "cum_instruction_failed",
          log: [`Cum round failed: ${activeRound.roundName}.`, ...state.log].slice(0, 40),
        },
        {
          kind: "round.lifecycle",
          playerId: currentPlayer.id,
          nodeId: activeRound.nodeId,
          roundPhase: "ended",
        }
      );
    }

    const cumBonusScore =
      activeRound.phaseKind === "cum" && state.config.allowPausingDuringFinalCumRound
        ? 0
        : Math.max(0, state.config.economy.scorePerCumRoundSuccess);
    const nextPlayers = updatePlayer(state.players, currentPlayer.id, (player) => ({
      ...player,
      score: Math.max(0, player.score + cumBonusScore),
    }));
    const updatedPlayer = nextPlayers[state.currentPlayerIndex];
    const nextHighscore = Math.max(state.highscore, updatedPlayer?.score ?? 0);
    const nextAfterCum = {
      ...state,
      players: nextPlayers,
      highscore: nextHighscore,
      activeRound: null,
      log: [
        `Cum round success: ${activeRound.roundName}. +${cumBonusScore} score.`,
        ...state.log,
      ].slice(0, 40),
    };
    return appendAutomationEvent(
      {
        ...nextAfterCum,
        sessionPhase: "completed",
        completionReason: isCumPoint ? "cum_point" : "finished",
        log: ["Session completed.", ...nextAfterCum.log].slice(0, 40),
      },
      {
        kind: "round.lifecycle",
        playerId: currentPlayer.id,
        nodeId: activeRound.nodeId,
        roundPhase: "ended",
      }
    );
  }

  const intermediaryCount = Math.max(0, summary?.intermediaryCount ?? 0);
  const activeAntiPerkCount = Math.max(0, summary?.activeAntiPerkCount ?? 0);
  const moneyEarned = state.config.economy.moneyPerCompletedRound;
  const scoreEarned =
    state.config.economy.scorePerCompletedRound +
    intermediaryCount * state.config.economy.scorePerIntermediary +
    activeAntiPerkCount * state.config.economy.scorePerActiveAntiPerk;

  const intermediaryTriggered = intermediaryCount > 0;

  const baseNextIntermediaryProbability = clamp(
    state.intermediaryProbability + state.config.probabilityScaling.intermediaryIncreasePerRound,
    0,
    state.config.probabilityScaling.maxIntermediaryProbability
  );
  const nextIntermediaryProbability =
    intermediaryTriggered &&
    state.config.probabilityScaling.resetIntermediaryProbabilityAfterTrigger
      ? clamp(
          state.config.probabilityScaling.initialIntermediaryProbability,
          0,
          state.config.probabilityScaling.maxIntermediaryProbability
        )
      : baseNextIntermediaryProbability;

  const nextPlayers = updatePlayer(state.players, currentPlayer.id, (player) => ({
    ...player,
    money: Math.max(0, player.money + moneyEarned),
    score: Math.max(0, player.score + scoreEarned),
    pendingIntensityCap: null,
    activePerkEffects: player.activePerkEffects.filter(
      (effect) =>
        !(
          effect.remainingRounds === 0 &&
          effect.effects.some((e) => e.kind === "setPendingIntensityCap")
        )
    ),
  }));
  const updatedPlayer = nextPlayers[state.currentPlayerIndex];
  const nextHighscore = Math.max(state.highscore, updatedPlayer?.score ?? 0);

  let next: GameState = appendAutomationEvent(
    {
      ...state,
      players: nextPlayers,
      highscore: nextHighscore,
      activeRound: null,
      activeRoundAudioEffect: null,
      intermediaryProbability: nextIntermediaryProbability,
      antiPerkProbability: state.antiPerkProbability,
      antiPerkTriggeredThisRound: false,
      endlessRoundsCompleted: state.endlessRoundsCompleted + 1,
      log: [
        `Round finished. +$${moneyEarned}, +${scoreEarned} score (${intermediaryCount} intermediary, ${activeAntiPerkCount} active anti-perks).`,
        ...state.log,
      ].slice(0, 40),
    },
    {
      kind: "round.lifecycle",
      playerId: currentPlayer.id,
      nodeId: activeRound.nodeId,
      roundPhase: "ended",
    }
  );

  const automaticAntiPerk = triggerAutomaticAntiPerk(next, currentPlayer.id, {
    antiPerkTriggerRoll: randoms?.antiPerkTriggerRoll,
    antiPerkSelectionRoll: randoms?.antiPerkSelectionRoll,
  });
  next = automaticAntiPerk.state;
  const nextAntiPerkProbability =
    automaticAntiPerk.triggered &&
    state.config.probabilityScaling.resetAntiPerkProbabilityAfterTrigger
      ? clamp(
          state.config.probabilityScaling.initialAntiPerkProbability,
          0,
          state.config.probabilityScaling.maxAntiPerkProbability
        )
      : clamp(
          state.antiPerkProbability + state.config.probabilityScaling.antiPerkIncreasePerRound,
          0,
          state.config.probabilityScaling.maxAntiPerkProbability
        );
  next = {
    ...next,
    antiPerkProbability: nextAntiPerkProbability,
    log: [
      `Chances next round: ${Math.round(nextIntermediaryProbability * 100)}% intermediary / ${Math.round(nextAntiPerkProbability * 100)}% anti-perk.`,
      ...next.log,
    ].slice(0, 40),
  };

  if (state.activeRoundAudioEffect?.sourcePerkId && currentPlayer) {
    next = consumeAntiPerkById(next, {
      playerId: currentPlayer.id,
      perkId: state.activeRoundAudioEffect.sourcePerkId,
      reason: `${state.activeRoundAudioEffect.sourcePerkId} finished after the round ended.`,
    });
  }

  const currentNodeId = next.players[next.currentPlayerIndex]?.currentNodeId;
  const currentPlayerAfterRound = next.players[next.currentPlayerIndex];
  const validOutgoingEdges =
    currentNodeId && currentPlayerAfterRound
      ? getValidOutgoingEdges(next, currentNodeId, currentPlayerAfterRound.money)
      : [];
  const activeRoundField = next.config.board.find((field) => field.id === activeRound.fieldId);
  const hasExplicitEndNodes = next.config.board.some((field) => field.kind === "end");

  if (
    activeRoundField?.autoAdvanceAfterCompletion &&
    currentNodeId &&
    validOutgoingEdges.length === 1
  ) {
    const outgoingEdge = validOutgoingEdges[0];
    if (outgoingEdge) {
      const traversed = continueTraversalWithEdge(next, installedRounds, outgoingEdge, 1, [
        currentNodeId,
      ]);
      next = {
        ...traversed.state,
        lastTraversalPathNodeIds: traversed.traversedNodeIds,
      };
      if (
        next.pendingPerkSelection ||
        next.pendingPathChoice ||
        next.queuedRound ||
        next.activeRound ||
        next.sessionPhase !== "normal"
      ) {
        return next;
      }
      next = resolveFinalNodeLanding(next, installedRounds, randoms);
      if (
        next.pendingPerkSelection ||
        next.pendingPathChoice ||
        next.queuedRound ||
        next.activeRound ||
        next.sessionPhase !== "normal"
      ) {
        return next;
      }
    }
  }

  if (
    !hasExplicitEndNodes &&
    validOutgoingEdges.length === 0 &&
    (next.config.excludeCumRounds || next.config.singlePlayer.cumRoundIds.length > 0) &&
    !isEndlessMode(next)
  ) {
    next = startCumPhase(next, installedRounds);
    if (
      next.pendingPerkSelection ||
      next.pendingPathChoice ||
      next.queuedRound ||
      next.activeRound ||
      next.sessionPhase === "completed"
    ) {
      return next;
    }
    return advanceTurn(next);
  }

  if (
    !hasExplicitEndNodes &&
    validOutgoingEdges.length === 0 &&
    next.config.singlePlayer.cumRoundIds.length === 0 &&
    !isEndlessMode(next)
  ) {
    return {
      ...next,
      sessionPhase: "completed",
      completionReason: "finished",
      log: ["Session completed.", ...next.log].slice(0, 40),
    };
  }

  if (isEndlessMode(next)) {
    next = extendEndlessBoard(next);
  }

  const updatedCurrentPlayer = next.players[next.currentPlayerIndex];
  const roundField = activeRoundField;
  const isPerkNode = roundField?.kind === "perk";
  const perkTriggerRoll = randoms?.perkTriggerRoll ?? Math.random();
  if (
    updatedCurrentPlayer &&
    !isPerkNode &&
    perkTriggerRoll < getEffectivePerkTriggerChance(next, updatedCurrentPlayer)
  ) {
    next = triggerPerkSelection(next, currentPlayer.id, activeRound.fieldId, {
      perkChoicesRolls: randoms?.perkChoicesRolls,
    });
    if (next.pendingPerkSelection || next.pendingPathChoice || next.queuedRound || next.activeRound)
      return next;
  }

  return advanceTurn(next);
}

export function selectPerk(
  state: GameState,
  perkId: string,
  options?: { applyDirectly?: boolean }
): GameState {
  const pending = state.pendingPerkSelection;
  if (!pending) return state;
  const selected = pending.options.find((option) => option.id === perkId);
  if (!selected || (state.config.pauseOverflow && grantsSkip(selected))) return state;
  const buyer = state.players.find((player) => player.id === pending.playerId);
  if (!buyer) return state;

  if (buyer.money < selected.cost) {
    return {
      ...state,
      log: [
        `Not enough money for ${selected.name}. Need $${selected.cost}, have $${buyer.money}.`,
        ...state.log,
      ].slice(0, 40),
    };
  }

  const afterPayment: GameState = {
    ...state,
    players: updatePlayer(state.players, pending.playerId, (player) => ({
      ...player,
      money: Math.max(0, player.money - selected.cost),
    })),
  };
  const shouldApplyDirectly =
    selected.kind === "perk" ? options?.applyDirectly !== false : options?.applyDirectly === true;
  let nextState: GameState;
  if (shouldApplyDirectly) {
    const nextAfterPerk = applyPerkToPlayer(afterPayment, pending.playerId, selected);
    const antiPerkDescription = selected.description?.trim() ?? "";
    nextState = {
      ...nextAfterPerk,
      pendingPerkSelection: null,
      log: [
        selected.kind === "antiPerk"
          ? antiPerkDescription.length > 0
            ? `Computer applied anti-perk: ${selected.name} - ${antiPerkDescription}`
            : `Computer applied anti-perk: ${selected.name}.`
          : selected.application === "immediate"
            ? `Immediate perk triggered: ${selected.name} (-$${selected.cost}).`
            : `Selected perk: ${selected.name} (-$${selected.cost}).`,
        ...nextAfterPerk.log,
      ].slice(0, 40),
    };
  } else {
    const inventoryItem = createInventoryItem(afterPayment, selected, pending.playerId);
    nextState = {
      ...afterPayment,
      pendingPerkSelection: null,
      players: updatePlayer(afterPayment.players, pending.playerId, (player) => ({
        ...player,
        inventory: [inventoryItem, ...player.inventory],
      })),
      log: [`Stored item: ${selected.name} (-$${selected.cost}).`, ...afterPayment.log].slice(
        0,
        40
      ),
    };
  }

  if (nextState.pendingPathChoice || nextState.queuedRound || nextState.activeRound)
    return nextState;
  return advanceTurn(nextState);
}

export function applyInventoryItemToSelf(
  state: GameState,
  input: {
    playerId: string;
    itemId: string;
  }
): GameState {
  const player = state.players.find((entry) => entry.id === input.playerId);
  if (!player) return state;
  const item = player.inventory.find((entry) => entry.itemId === input.itemId);
  if (!item || item.kind !== "perk") return state;

  const perk = getPerkById(item.perkId);
  if (perk && state.config.pauseOverflow && grantsSkip(perk))
    return { ...state, controlNotice: { kind: "disabled" } };
  if (!perk) {
    return {
      ...state,
      log: [`Unknown inventory perk: ${item.perkId}.`, ...state.log].slice(0, 40),
    };
  }

  const afterConsumption = {
    ...state,
    players: updatePlayer(state.players, input.playerId, (entry) => ({
      ...entry,
      inventory: entry.inventory.filter((candidate) => candidate.itemId !== input.itemId),
    })),
  };
  const next = applyPerkToPlayer(afterConsumption, input.playerId, perk);

  return {
    ...next,
    log: [`Applied item: ${perk.name}.`, ...next.log].slice(0, 40),
  };
}

export function consumeInventoryItem(
  state: GameState,
  input: {
    playerId: string;
    itemId: string;
    reason?: string;
  }
): GameState {
  const player = state.players.find((entry) => entry.id === input.playerId);
  if (!player) return state;
  const item = player.inventory.find((entry) => entry.itemId === input.itemId);
  if (!item) return state;

  const reason = input.reason?.trim() || `Consumed item: ${item.name}.`;
  return {
    ...state,
    players: updatePlayer(state.players, input.playerId, (entry) => ({
      ...entry,
      inventory: entry.inventory.filter((candidate) => candidate.itemId !== input.itemId),
    })),
    log: [reason, ...state.log].slice(0, 40),
  };
}

export function consumeAntiPerkById(
  state: GameState,
  input: {
    playerId: string;
    perkId: string;
    reason?: string;
  }
): GameState {
  const player = state.players.find((entry) => entry.id === input.playerId);
  if (!player) return state;
  const hadPerk = player.antiPerks.includes(input.perkId);
  const matchingEffects = player.activePerkEffects.filter(
    (active) => active.kind === "antiPerk" && active.id === input.perkId
  );
  if (!hadPerk && matchingEffects.length === 0) return state;

  let nextStats = { ...player.stats };
  for (const active of matchingEffects) {
    for (const effect of active.effects) {
      if (effect.kind === "numericDelta") {
        nextStats = applyNumericDelta(nextStats, effect, true);
      }
    }
  }

  const reason = input.reason?.trim() || `${input.perkId} resolved.`;
  return {
    ...state,
    queuedRoundAudioEffect:
      state.queuedRoundAudioEffect?.sourcePerkId === input.perkId
        ? null
        : state.queuedRoundAudioEffect,
    activeRoundAudioEffect:
      state.activeRoundAudioEffect?.sourcePerkId === input.perkId
        ? null
        : state.activeRoundAudioEffect,
    players: updatePlayer(state.players, input.playerId, (entry) => ({
      ...entry,
      stats: normalizeDice(nextStats),
      antiPerks: entry.antiPerks.filter((id) => id !== input.perkId),
      activePerkEffects: entry.activePerkEffects.filter(
        (active) => !(active.kind === "antiPerk" && active.id === input.perkId)
      ),
    })),
    log: [reason, ...state.log].slice(0, 40),
  };
}

export function useRoundControl(
  state: GameState,
  input: {
    playerId: string;
    control: "pause" | "skip";
  }
): GameState {
  const player = state.players.find((entry) => entry.id === input.playerId);
  if (!player) return state;
  const controls = getRoundControl(player);
  const available = input.control === "pause" ? controls.pauseCharges : controls.skipCharges;
  if (available <= 0) return state;

  const nextControls =
    input.control === "pause"
      ? { ...controls, pauseCharges: controls.pauseCharges - 1 }
      : { ...controls, skipCharges: controls.skipCharges - 1 };

  return appendAutomationEvent(
    {
      ...state,
      players: updatePlayer(state.players, input.playerId, (entry) => ({
        ...entry,
        roundControl: nextControls,
      })),
      log: [`Used ${input.control} charge.`, ...state.log].slice(0, 40),
    },
    {
      kind: "player.controlUsed",
      playerId: input.playerId,
      nodeId: player.currentNodeId,
      control: input.control,
    }
  );
}

export function skipPerkSelection(state: GameState): GameState {
  if (!state.pendingPerkSelection) return state;

  const nextState: GameState = {
    ...state,
    pendingPerkSelection: null,
    log: ["Perk selection timed out. No perk selected.", ...state.log].slice(0, 40),
  };

  if (nextState.pendingPathChoice || nextState.queuedRound || nextState.activeRound)
    return nextState;
  return advanceTurn(nextState);
}

export function applyPerkByIdToPlayer(
  state: GameState,
  input: {
    targetPlayerId: string;
    perkId: string;
    sourceLabel?: string;
  }
): GameState {
  const targetPlayer = state.players.find((player) => player.id === input.targetPlayerId);
  if (!targetPlayer) return state;

  const perk = getPerkById(input.perkId);
  if (perk && state.config.pauseOverflow && grantsSkip(perk))
    return { ...state, controlNotice: { kind: "disabled" } };
  if (!perk) {
    return {
      ...state,
      log: [`Unknown external perk: ${input.perkId}.`, ...state.log].slice(0, 40),
    };
  }

  if (perk.kind === "antiPerk" && getShieldRounds(targetPlayer) > 0) {
    return {
      ...state,
      log: [`${targetPlayer.name} blocked ${perk.name} with Shield.`, ...state.log].slice(0, 40),
    };
  }

  const source = input.sourceLabel?.trim();
  const next = applyPerkToPlayer(
    state,
    targetPlayer.id,
    perk,
    source ? { name: source } : "computer"
  );
  const actor = source && source.length > 0 ? source : "Computer";
  const kindLabel = perk.kind === "antiPerk" ? "anti-perk" : "perk";

  return {
    ...next,
    log: [`${actor} applied ${kindLabel}: ${perk.name} - ${perk.description}`, ...next.log].slice(
      0,
      40
    ),
  };
}

export function adjustPlayerMoney(
  state: GameState,
  input: {
    playerId: string;
    delta: number;
    reason?: string;
  }
): GameState {
  const player = state.players.find((entry) => entry.id === input.playerId);
  if (!player) return state;

  const delta = Math.trunc(input.delta);
  if (delta === 0) return state;
  const nextMoney = Math.max(0, player.money + delta);
  const reason = input.reason?.trim() ?? "External economy adjustment.";
  const sign = delta >= 0 ? "+" : "";

  return appendAutomationEvent(
    {
      ...state,
      players: updatePlayer(state.players, input.playerId, (entry) => ({
        ...entry,
        money: nextMoney,
      })),
      log: [`${reason} (${sign}${delta}).`, ...state.log].slice(0, 40),
    },
    {
      kind: "player.stateChanged",
      playerId: input.playerId,
      nodeId: player.currentNodeId,
      stateKey: "money",
    }
  );
}

export function describePerkEffects(perk: PerkDefinition): string {
  return perk.effects
    .map((effect) => {
      if (effect.kind !== "numericDelta") return "special effect";
      const sign = effect.amount >= 0 ? "+" : "";
      return `${effect.stat} ${sign}${effect.amount}`;
    })
    .join(", ");
}

const ENDLESS_COLUMNS = 4;
const ENDLESS_TILE_SIZE = 160;
const ENDLESS_ROW_GAP = 120;

function endlessNodePosition(index: number, totalNodes: number): { x: number; y: number } {
  const totalRows = Math.ceil(totalNodes / ENDLESS_COLUMNS);
  const row = Math.floor(index / ENDLESS_COLUMNS);
  const col =
    row % 2 === 0 ? index % ENDLESS_COLUMNS : ENDLESS_COLUMNS - 1 - (index % ENDLESS_COLUMNS);
  return {
    x: 160 + col * ENDLESS_TILE_SIZE,
    y: 360 + (totalRows > 0 ? row : 0) * ENDLESS_ROW_GAP,
  };
}

function extendEndlessBoard(state: GameState): GameState {
  const gen = state.config.endlessGeneration;
  if (!gen) return state;

  const extendSize = gen.extendBatchSize;
  const board = [...state.config.board];
  const edges = [...state.config.runtimeGraph.edges];

  const endFieldIndex = board.findIndex((field) => field.kind === "end");
  if (endFieldIndex < 0) return state;

  const nodeBeforeEnd = endFieldIndex > 0 ? board[endFieldIndex - 1] : null;
  if (!nodeBeforeEnd) return state;

  const currentPlayer = state.players[state.currentPlayerIndex];
  const currentNodeIndex = currentPlayer
    ? (state.config.runtimeGraph.nodeIndexById[currentPlayer.currentNodeId] ?? 0)
    : 0;
  const nodesAhead = endFieldIndex - currentNodeIndex;

  if (nodesAhead > Math.ceil(extendSize / 2)) return state;

  const startCounter = gen.roundCounter + 1;
  const safeEveryN = gen.safePointEveryN;
  const perkEveryN = gen.perkNodeEveryN;
  const totalAfterExtension = board.length + extendSize;

  const newNodes: BoardField[] = [];
  const newEdges: RuntimeGraphEdge[] = [];

  for (let i = 0; i < extendSize; i++) {
    const globalIndex = startCounter + i;
    const nodeId = `endless-${globalIndex}`;
    const gridIndex = endFieldIndex + i;
    const pos = endlessNodePosition(gridIndex, totalAfterExtension);

    let kind: BoardFieldKind;
    if (globalIndex % safeEveryN === 0 && safeEveryN > 0) {
      kind = "safePoint";
    } else if (globalIndex % perkEveryN === 0 && perkEveryN > 0) {
      kind = "perk";
    } else {
      kind = "randomRound";
    }

    newNodes.push({
      id: nodeId,
      name:
        kind === "safePoint"
          ? `Checkpoint ${globalIndex}`
          : kind === "perk"
            ? `Perk ${globalIndex}`
            : `Round ${globalIndex}`,
      kind,
      forceStop: kind === "perk",
      randomSelectionMode: kind === "randomRound" ? "installed" : undefined,
      styleHint: { x: pos.x, y: pos.y },
    });

    const prevNodeId = i === 0 ? nodeBeforeEnd.id : newNodes[i - 1]!.id;
    newEdges.push({
      id: `edge-${prevNodeId}-${nodeId}`,
      fromNodeId: prevNodeId,
      toNodeId: nodeId,
      gateCost: 0,
      weight: 1,
    });
  }

  const lastNewNode = newNodes[newNodes.length - 1]!;
  const endToLastEdge: RuntimeGraphEdge = {
    id: `edge-${lastNewNode.id}-end`,
    fromNodeId: lastNewNode.id,
    toNodeId: "end",
    gateCost: 0,
    weight: 1,
  };

  const existingEdgeToEndIndex = edges.findIndex(
    (edge) => edge.toNodeId === "end" && edge.fromNodeId === nodeBeforeEnd.id
  );
  if (existingEdgeToEndIndex >= 0) {
    edges.splice(existingEdgeToEndIndex, 1);
  }

  const insertIndex = endFieldIndex;
  const nextBoard = [...board.slice(0, insertIndex), ...newNodes, ...board.slice(insertIndex)];
  const nextEdges = [...edges, ...newEdges, endToLastEdge];

  const safePointIndices = nextBoard
    .map((field, index) => ({ field, index }))
    .filter(({ field }) => field.kind === "safePoint")
    .map(({ index }) => index);

  const nextGen: EndlessGenerationConfig = {
    ...gen,
    roundCounter: startCounter + extendSize - 1,
  };

  const edgesById: Record<string, RuntimeGraphEdge> = {};
  const outgoingEdgeIdsByNodeId: Record<string, string[]> = {};
  for (const edge of nextEdges) {
    edgesById[edge.id] = edge;
    const outgoing = outgoingEdgeIdsByNodeId[edge.fromNodeId];
    if (outgoing) {
      outgoing.push(edge.id);
    } else {
      outgoingEdgeIdsByNodeId[edge.fromNodeId] = [edge.id];
    }
  }
  const nodeIndexById = nextBoard.reduce<Record<string, number>>((acc, node, index) => {
    acc[node.id] = index;
    return acc;
  }, {});

  return {
    ...state,
    config: {
      ...state.config,
      board: nextBoard,
      runtimeGraph: {
        ...state.config.runtimeGraph,
        edges: nextEdges,
        edgesById,
        outgoingEdgeIdsByNodeId,
        nodeIndexById,
      },
      singlePlayer: {
        ...state.config.singlePlayer,
        totalIndices: Math.max(1, nextBoard.length - 1),
        safePointIndices,
      },
      endlessGeneration: nextGen,
    },
  };
}

export function endEndlessRun(state: GameState): GameState {
  if (state.sessionPhase === "completed") return state;
  const currentPlayer = state.players[state.currentPlayerIndex];
  return {
    ...state,
    sessionPhase: "completed",
    completionReason: "player_ended_endless",
    log: [
      currentPlayer
        ? `Endless run ended after ${state.endlessRoundsCompleted} rounds with ${currentPlayer.score} points.`
        : "Endless run ended.",
      ...state.log,
    ].slice(0, 40),
  };
}

export function isEndlessMode(state: GameState): boolean {
  return Boolean(state.config.endlessGeneration);
}
