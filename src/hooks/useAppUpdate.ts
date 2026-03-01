import { useCallback, useEffect, useMemo, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import type { AppUpdateState } from "../../electron/services/updater";
import { trpc } from "../services/trpc";

const FALLBACK_STATE: AppUpdateState = {
  status: "idle",
  currentVersion: import.meta.env.VITE_APP_VERSION,
  latestVersion: null,
  checkedAtIso: null,
  releasePageUrl: "",
  downloadUrl: null,
  releaseNotes: null,
  publishedAtIso: null,
  canAutoUpdate: false,
  errorMessage: null,
  multiplayerUpdateRequired: false,
};

function isStale(checkedAtIso: string | null): boolean {
  if (!checkedAtIso) return true;
  const checkedAtMs = Date.parse(checkedAtIso);
  if (!Number.isFinite(checkedAtMs)) return true;
  return Date.now() - checkedAtMs >= 15 * 60 * 1000;
}

/** True when this build has no update feed configured (e.g. local/dev builds). */
export function isUpdateFeedUnavailable(state: AppUpdateState): boolean {
  return (
    state.status === "error" && (state.errorMessage ?? "").toLowerCase().includes("not configured")
  );
}

export function useAppUpdate() {
  const { t } = useLingui();
  const [state, setState] = useState<AppUpdateState>(FALLBACK_STATE);
  const [isActing, setIsActing] = useState(false);

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      try {
        const initial = await trpc.updater.getState.query();
        if (!mounted) return;
        setState(initial);

        if (initial.status === "idle" || isStale(initial.checkedAtIso)) {
          const fresh = await trpc.updater.ensureFresh.mutate();
          if (mounted) {
            setState(fresh);
          }
        }
      } catch (error) {
        console.error("Failed to load update state", error);
      }
    };

    void load();
    const unsubscribe = window.electronAPI.updates.subscribe((nextState) => {
      if (mounted) {
        setState(nextState);
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const runWithBusyState = useCallback(async (action: () => Promise<AppUpdateState>) => {
    setIsActing(true);
    try {
      const nextState = await action();
      setState(nextState);
    } catch (error) {
      console.error("Update action failed", error);
    } finally {
      setIsActing(false);
    }
  }, []);

  const isUnavailable = isUpdateFeedUnavailable(state);

  const actionLabel = useMemo(() => {
    if (isActing || state.status === "checking") {
      return t`Checking...`;
    }
    if (state.status === "update_available") {
      return state.downloadUrl ? t`Download Latest Version` : t`Open Latest Release`;
    }
    if (state.status === "up_to_date") {
      return t`Check Again`;
    }
    if (isUnavailable) {
      return t`Updates Unavailable`;
    }
    if (state.status === "error") {
      return t`Retry Check`;
    }
    return t`Check for Updates`;
  }, [isActing, isUnavailable, state.downloadUrl, state.status, t]);

  const systemMessage = useMemo(() => {
    if (state.status === "checking") {
      return t`Checking GitHub Releases for a newer build.`;
    }
    if (state.status === "update_available") {
      const targetLabel = state.downloadUrl?.toLowerCase().endsWith(".appimage")
        ? t`AppImage download ready.`
        : t`Newer version available.`;
      const latestVersion = state.latestVersion;
      return latestVersion ? t`${targetLabel} Latest: v${latestVersion}.` : targetLabel;
    }
    if (state.status === "up_to_date") {
      return t`Installed build is current.`;
    }
    if (isUnavailable) {
      return t`Updates aren't available in this build.`;
    }
    if (state.status === "error") {
      return state.errorMessage ?? t`Update check failed.`;
    }
    return t`No update check has run yet.`;
  }, [isUnavailable, state.downloadUrl, state.errorMessage, state.latestVersion, state.status, t]);

  const menuBadge =
    state.status === "update_available" && state.latestVersion
      ? `v${state.latestVersion}`
      : state.status === "error" && !isUnavailable
        ? t`Retry`
        : undefined;

  const menuTone: "default" | "success" | "warning" | "danger" =
    state.status === "update_available"
      ? "warning"
      : state.status === "error" && !isUnavailable
        ? "danger"
        : state.status === "up_to_date"
          ? "success"
          : "default";

  const triggerPrimaryAction = useCallback(async () => {
    if (isActing || isUnavailable) return;

    if (state.status === "update_available") {
      await runWithBusyState(() => trpc.updater.openLatestDownload.mutate());
      return;
    }

    await runWithBusyState(() => trpc.updater.check.mutate({ force: true }));
  }, [isActing, isUnavailable, runWithBusyState, state.status]);

  return {
    state,
    isBusy: isActing || state.status === "checking",
    isUnavailable,
    actionLabel,
    menuBadge,
    menuTone,
    systemMessage,
    triggerPrimaryAction,
  };
}
