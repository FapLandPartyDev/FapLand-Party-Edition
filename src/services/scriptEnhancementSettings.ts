import { trpc } from "./trpc";
import { normalizeScriptEnhancement, type ScriptEnhancement } from "./haptics/scriptEnhancement";
import {
  normalizeEnhancementSpeedProfile,
  type EnhancementSpeedProfile,
} from "./haptics/enhancementProfile";
import type { HapticsProviderId } from "./haptics/types";
import {
  normalizeEnhancementPatterns,
  type EnhancementPatterns,
} from "./haptics/enhancementPatterns";

const reads = new Map<string, Promise<ScriptEnhancement | undefined>>();
const profiles = new Map<HapticsProviderId, Promise<EnhancementSpeedProfile>>();
const profileKey = (provider: HapticsProviderId) => `game.funscript.enhancementSpeed.${provider}`;
export function readEnhancementSpeedProfile(
  provider: HapticsProviderId
): Promise<EnhancementSpeedProfile> {
  const existing = profiles.get(provider);
  if (existing) return existing;
  const pending = trpc.store.get
    .query({ key: profileKey(provider) })
    .then(normalizeEnhancementSpeedProfile)
    .catch((error: unknown) => {
      profiles.delete(provider);
      throw error;
    });
  profiles.set(provider, pending);
  return pending;
}
export async function saveEnhancementSpeedProfile(
  provider: HapticsProviderId,
  value: EnhancementSpeedProfile
): Promise<EnhancementSpeedProfile> {
  const normalized = normalizeEnhancementSpeedProfile(value);
  await trpc.store.set.mutate({ key: profileKey(provider), value: normalized });
  profiles.set(provider, Promise.resolve(normalized));
  return normalized;
}
export const SCRIPT_ENHANCEMENT_ENABLED_KEY = "game.funscript.enhancementEnabled";
export const DEFAULT_SCRIPT_ENHANCEMENT_ENABLED = true;
export function normalizeScriptEnhancementEnabled(value: unknown): boolean {
  return typeof value === "boolean" ? value : DEFAULT_SCRIPT_ENHANCEMENT_ENABLED;
}
let globalRead: Promise<boolean> | undefined;

export function readGlobalScriptEnhancementEnabled(): Promise<boolean> {
  if (globalRead) return globalRead;
  globalRead = trpc.store.get
    .query({ key: SCRIPT_ENHANCEMENT_ENABLED_KEY })
    .then(normalizeScriptEnhancementEnabled)
    .catch((error: unknown) => {
      globalRead = undefined;
      throw error;
    });
  return globalRead;
}

export async function saveGlobalScriptEnhancementEnabled(enabled: boolean): Promise<void> {
  await trpc.store.set.mutate({ key: SCRIPT_ENHANCEMENT_ENABLED_KEY, value: enabled });
  globalRead = Promise.resolve(enabled);
}

export const SCRIPT_ENHANCEMENT_PATTERNS_KEY = "game.funscript.enhancementPatterns";
let patternsRead: Promise<EnhancementPatterns> | undefined;
let patternsWrite: Promise<unknown> = Promise.resolve();

export function readEnhancementPatterns(): Promise<EnhancementPatterns> {
  patternsRead ??= trpc.store.get
    .query({ key: SCRIPT_ENHANCEMENT_PATTERNS_KEY })
    .then(normalizeEnhancementPatterns)
    .catch((error: unknown) => {
      patternsRead = undefined;
      throw error;
    });
  return patternsRead;
}

export function saveEnhancementPattern(
  pattern: keyof EnhancementPatterns,
  enabled: boolean
): Promise<EnhancementPatterns> {
  const pending = patternsWrite.then(async () => {
    const next = { ...(await readEnhancementPatterns()), [pattern]: enabled };
    await trpc.store.set.mutate({ key: SCRIPT_ENHANCEMENT_PATTERNS_KEY, value: next });
    patternsRead = Promise.resolve(next);
    return next;
  });
  patternsWrite = pending.catch(() => undefined);
  return pending;
}
export const SCRIPT_ENHANCEMENT_KEY = "game.funscript.enhancement";
/** The store splits keys at dots, so a script's entry must not contain any. */
export const scriptEnhancementEntry = (uri: string) =>
  encodeURIComponent(uri).replaceAll(".", "%2E");
const keyFor = (uri: string) => `${SCRIPT_ENHANCEMENT_KEY}.${scriptEnhancementEntry(uri)}`;

const SCRIPT_ENHANCEMENT_FIELDS = new Set([
  "enabled",
  "wildness",
  "beatPunch",
  "delimited",
  "delimitedEnabled",
  "variation",
  "phraseLength",
]);

/**
 * Older builds stored each script under its encoded URI with the dots intact,
 * which the store split into nested objects; some entries kept a dot and could
 * no longer be read. Collect every entry under one dot-free key. When two
 * entries name the same script, the one those builds read wins.
 */
export function flattenScriptEnhancements(tree: unknown): Record<string, unknown> {
  const entries: Record<string, { value: Record<string, unknown>; readable: boolean }> = {};
  const visit = (node: unknown, path: string[]) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    const settings: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (SCRIPT_ENHANCEMENT_FIELDS.has(key) && (value === null || typeof value !== "object")) {
        settings[key] = value;
      } else {
        visit(value, [...path, key]);
      }
    }
    if (path.length === 0 || Object.keys(settings).length === 0) return;
    const joined = path.join(".");
    const readable = path.length === joined.split(".").length;
    const entry = joined.replaceAll(".", "%2E");
    if (!entries[entry] || (readable && !entries[entry].readable)) {
      entries[entry] = { value: settings, readable };
    }
  };
  visit(tree, []);
  return Object.fromEntries(Object.entries(entries).map(([key, { value }]) => [key, value]));
}

let migration: Promise<void> | undefined;
function migrateScriptEnhancements(): Promise<void> {
  migration ??= Promise.resolve()
    .then(() => trpc.store.get.query({ key: SCRIPT_ENHANCEMENT_KEY }))
    .then(async (tree) => {
      if (!tree || typeof tree !== "object") return;
      const flat = flattenScriptEnhancements(tree);
      if (JSON.stringify(flat) === JSON.stringify(tree)) return;
      await trpc.store.set.mutate({ key: SCRIPT_ENHANCEMENT_KEY, value: flat });
    })
    .catch((error: unknown) => {
      console.warn("Failed to migrate per-script enhancement settings", error);
    });
  return migration;
}

const defaultsKey = "game.funscript.enhancementDefaults";
let defaultsRead: Promise<ScriptEnhancement> | undefined;

export function readScriptEnhancementDefaults(): Promise<ScriptEnhancement> {
  defaultsRead ??= trpc.store.get
    .query({ key: defaultsKey })
    .then(normalizeScriptEnhancement)
    .catch((error: unknown) => {
      defaultsRead = undefined;
      throw error;
    });
  return defaultsRead;
}

export async function saveScriptEnhancementDefaults(value: ScriptEnhancement) {
  const normalized = normalizeScriptEnhancement(value);
  await trpc.store.set.mutate({ key: defaultsKey, value: normalized });
  defaultsRead = Promise.resolve(normalized);
  return normalized;
}

export async function resetAllScriptEnhancements() {
  await migrateScriptEnhancements();
  await trpc.store.set.mutate({ key: SCRIPT_ENHANCEMENT_KEY, value: {} });
  reads.clear();
}

// Cache only overrides so scripts without one follow the latest defaults.
function readOverride(uri: string) {
  const existing = reads.get(uri);
  if (existing) return existing;
  const pending = migrateScriptEnhancements()
    .then(() => trpc.store.get.query({ key: keyFor(uri) }))
    .then((value) => (value == null ? undefined : normalizeScriptEnhancement(value)))
    .catch((error: unknown) => {
      reads.delete(uri);
      throw error;
    });
  reads.set(uri, pending);
  return pending;
}

export async function saveScriptEnhancement(
  uri: string,
  value: ScriptEnhancement
): Promise<ScriptEnhancement> {
  const normalized = normalizeScriptEnhancement(value);
  await migrateScriptEnhancements();
  await trpc.store.set.mutate({ key: keyFor(uri), value: normalized });
  reads.set(uri, Promise.resolve(normalized));
  return normalized;
}

export async function readScriptEnhancement(uri: string): Promise<ScriptEnhancement> {
  return (await readOverride(uri)) ?? readScriptEnhancementDefaults();
}

export async function resetScriptEnhancement(uri: string) {
  const defaults = await readScriptEnhancementDefaults();
  await migrateScriptEnhancements();
  await trpc.store.set.mutate({ key: keyFor(uri), value: null });
  reads.set(uri, Promise.resolve(undefined));
  return defaults;
}
