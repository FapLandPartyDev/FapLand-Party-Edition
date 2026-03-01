/**
 * Which playback record a cum report is about: the media actually on screen. During an
 * interjection countdown / loading screen nothing is on screen, so the report captures
 * nothing and a confirmation records only the run loss (no per-playback annotation).
 */
export function selectReportedPlayback<T>({
  countdownActive,
  segmentKind,
  main,
  intermediary,
}: {
  countdownActive: boolean;
  segmentKind: "main" | "intermediary";
  main: T | null;
  intermediary: T | null;
}): T | null {
  if (countdownActive) return null;
  return segmentKind === "main" ? main : intermediary;
}

/**
 * The single guard every device-motion path checks (sync, generated sequences, resume,
 * resync, bootstrap), before starting and again after every await: a manual stop or a
 * pending report blocks motion, and a command started before a report (older `epoch`)
 * can never restart motion or publish a stale "Synced".
 */
export function deviceMotionBlocked(
  manualStop: { readonly current: boolean },
  reportSuspension: { readonly current: boolean },
  motionEpoch?: { readonly current: number },
  startedAtEpoch?: number
): boolean {
  if (manualStop.current) return true;
  if (reportSuspension.current) return true;
  return motionEpoch !== undefined && startedAtEpoch !== undefined
    ? motionEpoch.current !== startedAtEpoch
    : false;
}

/**
 * Snapshot the motion epoch now and return the `isCurrent` check that device commands
 * re-run right before dispatch (also inside the device queue): false once a manual stop,
 * a report, a newer epoch — or the optional extra condition — says the command is stale.
 */
export function createMotionGuard(
  manualStop: { readonly current: boolean },
  reportSuspension: { readonly current: boolean },
  motionEpoch: { readonly current: number },
  extraCondition?: () => boolean
): () => boolean {
  const startedAtEpoch = motionEpoch.current;
  return () =>
    !deviceMotionBlocked(manualStop, reportSuspension, motionEpoch, startedAtEpoch) &&
    (extraCondition ? extraCondition() : true);
}
