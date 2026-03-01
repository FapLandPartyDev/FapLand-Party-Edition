import { beforeEach, describe, expect, it, vi } from "vitest";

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
  return {
    handy: adapter("thehandy"),
    intiface: adapter("intiface"),
    tcode: adapter("tcode"),
  };
});

vi.mock("./thehandyAdapter", () => ({ thehandyAdapter: mocks.handy }));
vi.mock("./intifaceAdapter", () => ({ intifaceAdapter: mocks.intiface }));
vi.mock("./tcodeAdapter", () => ({ tcodeAdapter: mocks.tcode }));

import {
  createHapticsSession,
  pauseHapticsPlayback,
  resumeHapticsPlayback,
  sendHapticsSync,
  type HapticsGroupConfig,
} from "./runtime";
import { syncedHapticsTrajectories } from "./syncedTrajectory";

const handyConfig = {
  provider: "thehandy" as const,
  connectionKey: "handy-key",
  appApiKey: "app-key",
  appApiKeyOverride: "",
  localIp: "",
  funscriptRateLimitEnabled: true,
};

const intifaceConfig = {
  provider: "intiface" as const,
  websocketUrl: "ws://127.0.0.1:12345",
  deviceName: "Vibrator",
  deviceIndex: 2,
  stroke: { min: 0, max: 1, minAbsolute: null, maxAbsolute: null },
  vibrationSensitivity: 1,
  funscriptRateLimitEnabled: true,
};

const group: HapticsGroupConfig = {
  provider: "group",
  devices: [
    { id: "handy", config: handyConfig, offsetMs: 10 },
    { id: "vibrator", config: intifaceConfig, offsetMs: -20 },
  ],
};

describe("multi-device haptics runtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handy.createSession.mockResolvedValue({
      provider: "thehandy",
      expiresAtMs: Date.now() + 60_000,
    });
    mocks.intiface.createSession.mockResolvedValue({
      provider: "intiface",
      expiresAtMs: Date.now() + 60_000,
    });
  });

  it("creates and synchronizes every configured device with its own offset", async () => {
    const session = await createHapticsSession(group);

    await sendHapticsSync(group, session, 1_000, 1, "script", [
      { at: 0, pos: 0 },
      { at: 1_000, pos: 100 },
    ]);

    expect(mocks.handy.createSession).toHaveBeenCalledWith(handyConfig);
    expect(mocks.intiface.createSession).toHaveBeenCalledWith(intifaceConfig);
    expect(mocks.handy.sendSync).toHaveBeenCalledWith(
      handyConfig,
      expect.anything(),
      1_010,
      1,
      "script",
      expect.any(Array)
    );
    expect(mocks.intiface.sendSync).toHaveBeenCalledWith(
      intifaceConfig,
      expect.anything(),
      980,
      1,
      "script",
      expect.any(Array)
    );
    expect(syncedHapticsTrajectories.get(session)?.deviceOffsetMs).toBe(10);
  });

  it("previews the processed trajectory from the first successful device", async () => {
    const processedActions = [{ at: 0, pos: 50 }];
    mocks.handy.sendSync.mockRejectedValueOnce(new Error("Device unavailable"));
    mocks.intiface.createSession.mockResolvedValueOnce({
      provider: "intiface",
      expiresAtMs: Date.now() + 60_000,
      processedActions,
    });
    const session = await createHapticsSession(group);
    const source = [{ at: 0, pos: 40 }];
    await sendHapticsSync(group, session, 1_000, 1, "script", source);
    expect(syncedHapticsTrajectories.get(session)).toEqual({
      source,
      timeline: { actions: processedActions },
      modified: true,
      deviceOffsetMs: -20,
    });
  });

  it("adds device calibration to the external player's script offset without shifting its video clock", async () => {
    const session = await createHapticsSession(group);
    await sendHapticsSync(group, session, 1125, 1, "script", [], {
      playing: true,
      mediaTimeMs: 1000,
      scriptOffsetMs: 125,
    });
    expect(mocks.intiface.sendSync).toHaveBeenCalledWith(
      intifaceConfig,
      expect.anything(),
      1105,
      1,
      "script",
      [],
      { playing: true, mediaTimeMs: 1000, scriptOffsetMs: 105 }
    );
  });

  it("pauses and resumes every device at its offset-adjusted playback position", async () => {
    const session = await createHapticsSession(group);

    await pauseHapticsPlayback(group, session);
    await resumeHapticsPlayback(group, session, 1_000, 1.25);

    expect(mocks.handy.pausePlayback).toHaveBeenCalledWith(handyConfig, expect.anything());
    expect(mocks.intiface.pausePlayback).toHaveBeenCalledWith(intifaceConfig, expect.anything());
    expect(mocks.handy.resumePlayback).toHaveBeenCalledWith(
      handyConfig,
      expect.anything(),
      1_010,
      1.25
    );
    expect(mocks.intiface.resumePlayback).toHaveBeenCalledWith(
      intifaceConfig,
      expect.anything(),
      980,
      1.25
    );
  });

  it("keeps healthy devices running when another device rejects a command", async () => {
    const session = await createHapticsSession(group);
    mocks.handy.sendSync.mockRejectedValueOnce(new Error("Handy offline"));

    await expect(
      sendHapticsSync(group, session, 500, 1, "script", [{ at: 0, pos: 50 }])
    ).resolves.toBe("sent");
    expect(mocks.intiface.sendSync).toHaveBeenCalledTimes(1);
  });

  it("reports an error when every connected device rejects a command", async () => {
    const session = await createHapticsSession(group);
    mocks.handy.sendSync.mockRejectedValueOnce(new Error("Handy offline"));
    mocks.intiface.sendSync.mockRejectedValueOnce(new Error("Intiface offline"));

    await expect(
      sendHapticsSync(group, session, 500, 1, "script", [{ at: 0, pos: 50 }])
    ).rejects.toThrow("Handy offline");
  });

  it("does not wait for an unreachable device once another device synced", async () => {
    const session = await createHapticsSession(group);
    mocks.handy.sendSync.mockReturnValue(new Promise(() => undefined));
    const actions = [{ at: 0, pos: 50 }];

    await expect(sendHapticsSync(group, session, 500, 1, "script", actions)).resolves.toBe("sent");
    await expect(sendHapticsSync(group, session, 750, 1, "script", actions)).resolves.toBe("sent");

    // The unreachable device is not sent more commands while it still owes an answer.
    expect(mocks.handy.sendSync).toHaveBeenCalledTimes(1);
    expect(mocks.intiface.sendSync).toHaveBeenCalledTimes(2);
  });

  it("resolves sent on the first device that actually sent", async () => {
    const session = await createHapticsSession(group);
    mocks.handy.sendSync.mockResolvedValueOnce("cancelled" as never);
    mocks.intiface.sendSync.mockResolvedValueOnce(undefined);

    await expect(
      sendHapticsSync(group, session, 500, 1, "script", [{ at: 0, pos: 50 }])
    ).resolves.toBe("sent");
  });

  it("resolves cancelled when no device sent and not all failed", async () => {
    const session = await createHapticsSession(group);
    mocks.handy.sendSync.mockResolvedValueOnce("cancelled" as never);
    mocks.intiface.sendSync.mockRejectedValueOnce(new Error("Intiface offline"));

    await expect(
      sendHapticsSync(group, session, 500, 1, "script", [{ at: 0, pos: 50 }])
    ).resolves.toBe("cancelled");
  });

  it("starts with the first ready device and lets a slow device join later", async () => {
    let connectHandy!: (session: unknown) => void;
    mocks.handy.createSession.mockReturnValueOnce(
      new Promise((resolve) => (connectHandy = resolve))
    );

    const session = await createHapticsSession(group);
    expect(session.provider === "group" && [...session.sessions.keys()]).toEqual(["vibrator"]);
    expect(session.expiresAtMs).toBeLessThanOrEqual(Date.now() + 90_000);

    connectHandy({ provider: "thehandy", expiresAtMs: Date.now() + 3_600_000 });
    await vi.waitFor(() => {
      expect(session.provider === "group" && session.sessions.has("handy")).toBe(true);
    });
  });

  it("keeps healthy device sessions when the group is renewed", async () => {
    mocks.handy.createSession.mockRejectedValueOnce(new Error("Handy offline"));
    const first = await createHapticsSession(group);
    const vibrator = first.provider === "group" ? first.sessions.get("vibrator") : undefined;
    mocks.intiface.createSession.mockClear();
    mocks.handy.createSession.mockResolvedValueOnce({
      provider: "thehandy",
      expiresAtMs: Date.now() + 3_600_000,
    });

    const renewed = await createHapticsSession(group, first);
    await vi.waitFor(() => {
      expect(renewed.provider === "group" && renewed.sessions.size).toBe(2);
    });

    expect(mocks.intiface.createSession).not.toHaveBeenCalled();
    expect(renewed.provider === "group" && renewed.sessions.get("vibrator")).toBe(vibrator);
  });
});
