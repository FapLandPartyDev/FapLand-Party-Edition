import { multifunplayerAdapter, type MultiFunPlayerSession } from "./multifunplayerAdapter";
import type { FunscriptAction } from "../../game/media/playback";
import { enhancedSourceId, getEnhancedTrajectory } from "./enhancedTrajectory";
import { syncedHapticsTrajectories } from "./syncedTrajectory";
import { intifaceAdapter, type IntifaceHapticsSession } from "./intifaceAdapter";
import { tcodeAdapter, type TCodeHapticsSession } from "./tcodeAdapter";
import { thehandyAdapter, type TheHandyHapticsSession } from "./thehandyAdapter";
import type {
  HapticsConnectionConfig,
  HapticsConnectionResult,
  HapticsRuntimeAdapter,
  HapticsSession,
  HapticsSyncOptions,
  HapticsStrokeState,
} from "./types";

export type ProviderHapticsSession =
  TheHandyHapticsSession | IntifaceHapticsSession | TCodeHapticsSession | MultiFunPlayerSession;

export type AnyHapticsSession = ProviderHapticsSession | HapticsGroupSession;

export type HapticsDeviceTarget = {
  id: string;
  config: HapticsConnectionConfig;
  offsetMs: number;
};

export type HapticsGroupConfig = {
  provider: "group";
  devices: HapticsDeviceTarget[];
};

export type HapticsTargetConfig = HapticsConnectionConfig | HapticsGroupConfig;

export type HapticsGroupSession = {
  provider: "group";
  expiresAtMs: number;
  sessions: Map<string, AnyHapticsSession>;
};

/** Sessions are renewed this long before they expire. */
export const HAPTICS_SESSION_RENEW_MARGIN_MS = 30_000;
/** A group retries devices that could not connect about this often. */
const GROUP_RETRY_MS = 60_000;

const closedGroups = new WeakSet<HapticsGroupSession>();
const busyDevices = new WeakMap<AnyHapticsSession, Promise<unknown>>();

function assertMatchingProvider(config: HapticsConnectionConfig, session: HapticsSession): void {
  if (config.provider !== session.provider) {
    throw new Error("Haptics session provider does not match active provider.");
  }
}

function getAdapter(
  provider: HapticsConnectionConfig["provider"]
): HapticsRuntimeAdapter<ProviderHapticsSession> {
  if (provider === "thehandy") {
    return thehandyAdapter as HapticsRuntimeAdapter<ProviderHapticsSession>;
  }
  if (provider === "intiface") {
    return intifaceAdapter as HapticsRuntimeAdapter<ProviderHapticsSession>;
  }
  if (provider === "multifunplayer")
    return multifunplayerAdapter as HapticsRuntimeAdapter<ProviderHapticsSession>;
  return tcodeAdapter as HapticsRuntimeAdapter<ProviderHapticsSession>;
}

export async function verifyHapticsConnection(
  config: HapticsConnectionConfig
): Promise<HapticsConnectionResult> {
  return getAdapter(config.provider).verifyConnection(config);
}

/**
 * A renewed group keeps the sessions of its healthy devices, so only the
 * others reconnect and an external player keeps its loaded script.
 */
export async function createHapticsSession(
  config: HapticsTargetConfig,
  previous?: AnyHapticsSession | null
): Promise<AnyHapticsSession> {
  if (config.provider === "group") {
    const reusable = previous?.provider === "group" ? previous.sessions : null;
    const group: HapticsGroupSession = { provider: "group", expiresAtMs: 0, sessions: new Map() };
    await runGroup(
      config.devices.map(async (device) => {
        const current = reusable?.get(device.id);
        const session =
          current && current.expiresAtMs - Date.now() > HAPTICS_SESSION_RENEW_MARGIN_MS
            ? current
            : await createHapticsSession(device.config);
        // A slow device joins the group after it started playing.
        if (closedGroups.has(group)) void disconnectHapticsSession(device.config, session);
        else group.sessions.set(device.id, session);
      })
    );
    const expirations = [...group.sessions.values()].map((session) => session.expiresAtMs);
    if (group.sessions.size < config.devices.length) {
      expirations.push(Date.now() + GROUP_RETRY_MS + HAPTICS_SESSION_RENEW_MARGIN_MS);
    }
    group.expiresAtMs = Math.min(...expirations);
    return group;
  }
  return getAdapter(config.provider).createSession(config);
}

function groupEntries(
  config: HapticsGroupConfig,
  session: HapticsGroupSession
): Array<{ target: HapticsDeviceTarget; session: AnyHapticsSession }> {
  return config.devices.flatMap((target) => {
    const childSession = session.sessions.get(target.id);
    return childSession ? [{ target, session: childSession }] : [];
  });
}

/**
 * Resolves as soon as one device succeeded, so an unreachable device cannot
 * hold back the others; it finishes on its own. Fails when every device failed.
 */
async function runGroup<T>(
  tasks: Array<Promise<T>>,
  emptyMessage = "No connected haptics devices."
): Promise<T> {
  if (tasks.length === 0) throw new Error(emptyMessage);
  return new Promise<T>((resolve, reject) => {
    const failures: FanOutResult[] = [];
    let failed = 0;
    tasks.forEach((task, index) => {
      task.then(resolve, (reason: unknown) => {
        failures[index] = { status: "rejected", reason };
        if (++failed === tasks.length) reject(new Error(settledErrors(failures).join("; ")));
      });
    });
  });
}

/**
 * Group sync: resolves with the first child that actually sent. Otherwise waits for every
 * child to settle: rejects (with all errors) when every child failed, and resolves null when
 * none sent but not all failed (cancelled as stale).
 */
async function runGroupFirstSent<T>(
  tasks: Array<Promise<T | null>>,
  emptyMessage = "No connected haptics devices."
): Promise<T | null> {
  if (tasks.length === 0) throw new Error(emptyMessage);
  return new Promise<T | null>((resolve, reject) => {
    const failures: FanOutResult[] = [];
    let failed = 0;
    let settled = 0;
    const settle = () => {
      if (++settled < tasks.length) return;
      if (failed === tasks.length) reject(new Error(settledErrors(failures).join("; ")));
      else resolve(null);
    };
    tasks.forEach((task, index) => {
      task.then(
        (value) => {
          if (value !== null) resolve(value);
          settle();
        },
        (reason: unknown) => {
          failures[index] = { status: "rejected", reason };
          failed += 1;
          settle();
        }
      );
    });
  });
}

/** A device still answering an earlier call skips this one while another device takes it. */
function callIdleDevices<T>(
  entries: Array<{ target: HapticsDeviceTarget; session: AnyHapticsSession }>,
  call: (entry: { target: HapticsDeviceTarget; session: AnyHapticsSession }) => Promise<T>
): Array<Promise<T>> {
  const idle = entries.filter(({ session }) => !busyDevices.has(session));
  return (idle.length > 0 ? idle : entries).map((entry) => {
    const task = call(entry);
    busyDevices.set(entry.session, task);
    const release = () => {
      if (busyDevices.get(entry.session) === task) busyDevices.delete(entry.session);
    };
    task.then(release, release);
    return task;
  });
}

export async function preloadHapticsScript(
  config: HapticsTargetConfig,
  session: AnyHapticsSession,
  sourceId: string,
  actions: FunscriptAction[],
  skipToMs = 0
): Promise<void> {
  if (config.provider === "group" && session.provider === "group") {
    await runGroup(
      callIdleDevices(groupEntries(config, session), ({ target, session: child }) =>
        preloadHapticsScript(target.config, child, sourceId, actions, skipToMs + target.offsetMs)
      )
    );
    return;
  }
  if (config.provider === "group" || session.provider === "group") {
    throw new Error("Haptics group configuration does not match its session.");
  }
  assertMatchingProvider(config, session);
  const enhanced = await getEnhancedTrajectory(config, actions);
  await getAdapter(session.provider).preloadScript(
    config,
    session,
    enhancedSourceId(sourceId, actions, enhanced),
    enhanced,
    skipToMs
  );
}

/**
 * Sync options plus an optional cancellation check. `isCurrent` is re-run after script
 * preparation and again right before the command is dispatched (inside the device queue);
 * when it returns false the sync is dropped, so a command started before a Stop can never
 * reach the device after it.
 */
export type HapticsSyncRequestOptions = HapticsSyncOptions & { isCurrent?: () => boolean };

/** "cancelled": the request went stale before dispatch and nothing reached the device. */
export type HapticsSyncResult = "sent" | "cancelled";

export async function sendHapticsSync(
  config: HapticsTargetConfig,
  session: AnyHapticsSession,
  timeMs: number,
  playbackRate: number,
  sourceId: string,
  actions: FunscriptAction[],
  options?: HapticsSyncRequestOptions
): Promise<HapticsSyncResult> {
  if (options?.isCurrent && !options.isCurrent()) return "cancelled";
  if (config.provider === "group" && session.provider === "group") {
    // The first device that actually sent drives the overlay. All failed → error;
    // nothing sent otherwise → "cancelled".
    const synced = await runGroupFirstSent(
      callIdleDevices(groupEntries(config, session), async ({ target, session: child }) => {
        const result = await sendHapticsSync(
          target.config,
          child,
          Math.max(0, timeMs + target.offsetMs),
          playbackRate,
          sourceId,
          actions,
          options?.scriptOffsetMs === undefined
            ? options
            : { ...options, scriptOffsetMs: options.scriptOffsetMs + target.offsetMs }
        );
        if (result === "cancelled") return null;
        const trajectory = syncedHapticsTrajectories.get(child);
        return { trajectory: trajectory && { ...trajectory, deviceOffsetMs: target.offsetMs } };
      })
    );
    if (!synced) return "cancelled";
    if (synced.trajectory) syncedHapticsTrajectories.set(session, synced.trajectory);
    return "sent";
  }
  if (config.provider === "group" || session.provider === "group") {
    throw new Error("Haptics group configuration does not match its session.");
  }
  assertMatchingProvider(config, session);
  const adapter = getAdapter(session.provider);
  const enhanced = await getEnhancedTrajectory(config, actions, playbackRate);
  // Script preparation can take a while: drop the sync if it went stale meanwhile.
  if (options?.isCurrent && !options.isCurrent()) return "cancelled";
  const preparedSourceId = enhancedSourceId(sourceId, actions, enhanced);
  // Adapters that check `isCurrent` at their real dispatch point (TheHandy, inside its
  // device queue) report "cancelled" when they dropped the request; others resolve void.
  const dispatchOutcome: unknown =
    options === undefined
      ? await adapter.sendSync(config, session, timeMs, playbackRate, preparedSourceId, enhanced)
      : await adapter.sendSync(
          config,
          session,
          timeMs,
          playbackRate,
          preparedSourceId,
          enhanced,
          options
        );
  if (dispatchOutcome === "cancelled") return "cancelled";

  const processed =
    session.provider === "thehandy" || session.provider === "intiface"
      ? session.processedActions
      : undefined;
  const output = processed?.length ? processed : enhanced;
  const previous = syncedHapticsTrajectories.get(session);
  if (previous?.source !== actions || previous.timeline.actions !== output) {
    syncedHapticsTrajectories.set(session, {
      source: actions,
      timeline: { actions: output },
      modified:
        output !== actions &&
        (output.length !== actions.length ||
          output.some((point, i) => point.at !== actions[i]!.at || point.pos !== actions[i]!.pos)),
      deviceOffsetMs: 0,
    });
  }
  return "sent";
}

export async function pauseHapticsPlayback(
  config: HapticsTargetConfig,
  session: AnyHapticsSession | null
): Promise<void> {
  if (!session) return;
  if (config.provider === "group" && session.provider === "group") {
    await runGroup(
      groupEntries(config, session).map(({ target, session: child }) =>
        pauseHapticsPlayback(target.config, child)
      )
    );
    return;
  }
  if (config.provider === "group" || session.provider === "group") return;
  assertMatchingProvider(config, session);
  await getAdapter(session.provider).pausePlayback(config, session);
}

export async function resumeHapticsPlayback(
  config: HapticsTargetConfig,
  session: AnyHapticsSession,
  resumeAtMs: number,
  playbackRate = 1
): Promise<void> {
  if (config.provider === "group" && session.provider === "group") {
    await runGroup(
      groupEntries(config, session).map(({ target, session: child }) =>
        resumeHapticsPlayback(
          target.config,
          child,
          Math.max(0, resumeAtMs + target.offsetMs),
          playbackRate
        )
      )
    );
    return;
  }
  if (config.provider === "group" || session.provider === "group") return;
  assertMatchingProvider(config, session);
  await getAdapter(session.provider).resumePlayback(config, session, resumeAtMs, playbackRate);
}

export async function stopHapticsPlayback(
  config: HapticsTargetConfig,
  session: AnyHapticsSession | null
): Promise<void> {
  if (!session) return;
  if (config.provider === "group" && session.provider === "group") {
    await runGroup(
      groupEntries(config, session).map(({ target, session: child }) =>
        stopHapticsPlayback(target.config, child)
      )
    );
    return;
  }
  if (config.provider === "group" || session.provider === "group") return;
  assertMatchingProvider(config, session);
  await getAdapter(session.provider).stopPlayback(config, session);
}

export async function disconnectHapticsSession(
  config: HapticsTargetConfig,
  session: AnyHapticsSession | null
): Promise<void> {
  if (!session) return;
  if (config.provider === "group" && session.provider === "group") {
    closedGroups.add(session);
    await runGroup(
      groupEntries(config, session).map(({ target, session: child }) =>
        disconnectHapticsSession(target.config, child)
      )
    );
    session.sessions.clear();
    return;
  }
  if (config.provider === "group" || session.provider === "group") return;
  assertMatchingProvider(config, session);
  await getAdapter(session.provider).disconnect?.(config, session);
}

export async function getHapticsStroke(
  config: HapticsConnectionConfig
): Promise<HapticsStrokeState> {
  return getAdapter(config.provider).getStroke!(config);
}

export async function updateHapticsStroke(
  config: HapticsConnectionConfig,
  stroke: Pick<HapticsStrokeState, "min" | "max">
): Promise<HapticsStrokeState> {
  return getAdapter(config.provider).updateStroke!(config, stroke);
}

export type ActiveDevice = {
  config: HapticsConnectionConfig;
  session: AnyHapticsSession;
  offsetMs: number;
};

type FanOutResult = PromiseSettledResult<unknown>;

function settledErrors(results: readonly FanOutResult[]): string[] {
  return results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => {
      const reason = result.reason;
      return reason instanceof Error ? reason.message : String(reason);
    });
}

export async function preloadHapticsScriptAll(
  devices: readonly ActiveDevice[],
  sourceId: string,
  actions: FunscriptAction[],
  skipToMs = 0
): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) =>
      preloadHapticsScript(device.config, device.session, sourceId, actions, skipToMs)
    )
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export async function sendHapticsSyncAll(
  devices: readonly ActiveDevice[],
  timeMs: number,
  playbackRate: number,
  sourceId: string,
  actions: FunscriptAction[],
  options?: HapticsSyncOptions
): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) => {
      const adjustedTimeMs = Math.max(0, timeMs - device.offsetMs);
      return sendHapticsSync(
        device.config,
        device.session,
        adjustedTimeMs,
        playbackRate,
        sourceId,
        actions,
        options
      );
    })
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export async function pauseHapticsPlaybackAll(devices: readonly ActiveDevice[]): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) => pauseHapticsPlayback(device.config, device.session))
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export async function resumeHapticsPlaybackAll(
  devices: readonly ActiveDevice[],
  resumeAtMs: number,
  playbackRate = 1
): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) => {
      const adjustedResumeMs = Math.max(0, resumeAtMs - device.offsetMs);
      return resumeHapticsPlayback(device.config, device.session, adjustedResumeMs, playbackRate);
    })
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export async function stopHapticsPlaybackAll(devices: readonly ActiveDevice[]): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) => stopHapticsPlayback(device.config, device.session))
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export async function disconnectHapticsAll(devices: readonly ActiveDevice[]): Promise<void> {
  const results = await Promise.allSettled(
    devices.map((device) => disconnectHapticsSession(device.config, device.session))
  );
  const errors = settledErrors(results);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

export type {
  HapticsConnectionConfig,
  HapticsConnectionResult,
  HapticsStrokeState,
  HapticsSyncOptions,
};
