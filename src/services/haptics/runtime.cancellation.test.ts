import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const adapter = (provider: "thehandy" | "intiface" | "tcode") => ({
    provider,
    verifyConnection: vi.fn(),
    createSession: vi.fn(),
    preloadScript: vi.fn(async () => undefined),
    sendSync: vi.fn(async () => undefined),
    pausePlayback: vi.fn(async () => undefined),
    resumePlayback: vi.fn(async () => undefined),
    stopPlayback: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
  });
  return { handy: adapter("thehandy"), intiface: adapter("intiface"), tcode: adapter("tcode") };
});

vi.mock("./thehandyAdapter", () => ({ thehandyAdapter: mocks.handy }));
vi.mock("./intifaceAdapter", () => ({ intifaceAdapter: mocks.intiface }));
vi.mock("./tcodeAdapter", () => ({ tcodeAdapter: mocks.tcode }));

import { sendHapticsSync, type AnyHapticsSession } from "./runtime";
import { syncedHapticsTrajectories } from "./syncedTrajectory";

const handyConfig = {
  provider: "thehandy" as const,
  connectionKey: "handy-key",
  appApiKey: "app-key",
  appApiKeyOverride: "",
  localIp: "",
  funscriptRateLimitEnabled: true,
};

describe("sendHapticsSync cancellation", () => {
  const session = { provider: "thehandy" } as unknown as AnyHapticsSession;
  const actions = [
    { at: 0, pos: 10 },
    { at: 500, pos: 90 },
  ];

  it("drops a sync that went stale during script preparation (e.g. a Stop for a report)", async () => {
    let current = true;
    const isCurrent = vi.fn(() => {
      const value = current;
      // The report's Stop lands while the script is being prepared.
      current = false;
      return value;
    });

    const result = await sendHapticsSync(handyConfig, session, 1000, 1, "round", actions, {
      isCurrent,
    });

    expect(result).toBe("cancelled");
    expect(isCurrent).toHaveBeenCalledTimes(2);
    expect(mocks.handy.sendSync).not.toHaveBeenCalled();
  });

  it("uses the adapter's real dispatch outcome: dropped in its queue → cancelled, no bookkeeping", async () => {
    const queuedSession = { provider: "thehandy" } as unknown as AnyHapticsSession;
    mocks.handy.sendSync.mockResolvedValueOnce("cancelled" as never);

    const result = await sendHapticsSync(handyConfig, queuedSession, 1000, 1, "round", actions, {
      isCurrent: () => true,
    });

    expect(result).toBe("cancelled");
    expect(syncedHapticsTrajectories.get(queuedSession)).toBeUndefined();
  });

  it("does not relabel a command the adapter actually sent, even if it went stale afterwards", async () => {
    let current = true;
    mocks.handy.sendSync.mockImplementationOnce(async () => {
      current = false; // e.g. a report lands right after the command was dispatched
      return "sent" as never;
    });

    const result = await sendHapticsSync(handyConfig, session, 1000, 1, "round", actions, {
      isCurrent: () => current,
    });

    expect(result).toBe("sent");
  });

  it("dispatches a sync that is still current", async () => {
    const result = await sendHapticsSync(handyConfig, session, 1000, 1, "round", actions, {
      isCurrent: () => true,
    });
    expect(result).toBe("sent");
    expect(mocks.handy.sendSync).toHaveBeenCalled();
  });
});
