import type { FunscriptAction } from "../../game/media/playback";

export type HapticsProviderId = "thehandy" | "intiface" | "tcode" | "multifunplayer";
export type TCodeTransportKind = "serial" | "websocket" | "udp";
export type TCodePrecision = 3 | 4;
export type TCodeAxis = "L0";

export type HapticsSyncState = "disconnected" | "connecting" | "missing-key" | "synced" | "error";

export type HapticsStrokeState = {
  min: number;
  max: number;
  minAbsolute: number | null;
  maxAbsolute: number | null;
};

export type HapticsConnectionResult = {
  success: boolean;
  provider: HapticsProviderId;
  deviceType?: string;
  firmwareVersion?: string;
  unsupportedFirmware?: boolean;
  deviceName?: string | null;
  deviceIndex?: number | null;
  message?: string;
};

export type HapticsConnectionConfig =
  | {
      provider: "multifunplayer";
      stroke: HapticsStrokeState;
      videoUri?: string;
      scriptUri?: string | null;
      /** Shown as the script name in MultiFunPlayer. */
      roundName?: string;
    }
  | {
      provider: "thehandy";
      connectionKey: string;
      appApiKey: string;
      appApiKeyOverride: string;
      localIp: string;
      funscriptRateLimitEnabled: boolean;
      funscriptMaxRate?: number;
      funscriptRdpEpsilon?: number;
    }
  | {
      provider: "intiface";
      websocketUrl: string;
      deviceName: string | null;
      deviceIndex: number | null;
      stroke: HapticsStrokeState;
      vibrationSensitivity: number;
      funscriptRateLimitEnabled: boolean;
      funscriptMaxRate?: number;
      funscriptRdpEpsilon?: number;
    }
  | {
      provider: "tcode";
      transport: TCodeTransportKind;
      serialPath: string;
      baudRate: number;
      websocketHost: string;
      websocketUrl: string;
      udpHost: string;
      precision: TCodePrecision;
      axis: TCodeAxis;
      stroke: HapticsStrokeState;
    };

export type HapticsSession = {
  provider: HapticsProviderId;
  expiresAtMs: number;
};

export type HapticsSyncOptions = {
  /** Unadjusted video clock and script calibration for external media players. */
  mediaTimeMs?: number;
  scriptOffsetMs?: number;
  /** Actual media state for players that extrapolate between sync frames. */
  playing?: boolean;
  forceTimeSync?: boolean;
  /** Refresh both app and device clocks, bypassing cached measurements. */
  forceClockSync?: boolean;
  /** `null` deliberately omits the provider's smoothing filter. */
  timeFilter?: number | null;
};

export type DeviceSlotConfig = {
  id: string;
  label: string;
  enabled: boolean;
  config: HapticsConnectionConfig;
  stroke: HapticsStrokeState;
  offsetMs: number;
};

export type DeviceSlotStatus = {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  deviceName: string | null;
  synced: boolean;
  syncError: string | null;
};

export type HapticsRuntimeAdapter<TSession extends HapticsSession> = {
  provider: HapticsProviderId;
  verifyConnection(config: HapticsConnectionConfig): Promise<HapticsConnectionResult>;
  createSession(config: HapticsConnectionConfig): Promise<TSession>;
  preloadScript(
    config: HapticsConnectionConfig,
    session: TSession,
    sourceId: string,
    actions: FunscriptAction[],
    skipToMs?: number
  ): Promise<void>;
  /** Adapters that check a request's isCurrent() at dispatch report "cancelled" when they drop it. */
  sendSync(
    config: HapticsConnectionConfig,
    session: TSession,
    timeMs: number,
    playbackRate: number,
    sourceId: string,
    actions: FunscriptAction[],
    options?: HapticsSyncOptions
  ): Promise<void | "sent" | "cancelled">;
  pausePlayback(config: HapticsConnectionConfig, session: TSession | null): Promise<void>;
  resumePlayback(
    config: HapticsConnectionConfig,
    session: TSession,
    resumeAtMs: number,
    playbackRate?: number
  ): Promise<void>;
  stopPlayback(config: HapticsConnectionConfig, session: TSession | null): Promise<void>;
  disconnect?(config: HapticsConnectionConfig, session: TSession | null): Promise<void>;
  getStroke?(config: HapticsConnectionConfig): Promise<HapticsStrokeState>;
  updateStroke?(
    config: HapticsConnectionConfig,
    stroke: Pick<HapticsStrokeState, "min" | "max">
  ): Promise<HapticsStrokeState>;
};
