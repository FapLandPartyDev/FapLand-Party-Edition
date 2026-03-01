import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useLingui } from "@lingui/react/macro";
import { clearRecovery, readRecovery, RECOVERY_WINDOW_MS } from "../../game/crashRecovery";
import { formatDurationLabel } from "../../utils/duration";
import { ConfirmDialog } from "../ui/ConfirmDialog";

export function CrashRecoveryPrompt({ hideNames }: { hideNames: boolean }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const [run, setRun] = useState<ReturnType<typeof readRecovery>>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    // Let a departing game clear its record before checking the menu.
    let disposed = false;
    let timer: number | undefined;
    const refresh = () => {
      if (disposed) return;
      const saved = readRecovery();
      setRun(saved);
      if (saved) {
        timer = window.setTimeout(refresh, saved.savedAtMs + RECOVERY_WINDOW_MS - Date.now());
      }
    };
    queueMicrotask(refresh);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, []);
  if (!run) return null;
  const time = formatDurationLabel(run.position.timeSec);
  const expires = new Date(run.savedAtMs + RECOVERY_WINDOW_MS).toLocaleTimeString();
  return (
    <ConfirmDialog
      isOpen
      variant="default"
      title={t`Recover interrupted round?`}
      message={t`Resume playback at ${time}? Recovery expires at ${expires}, two hours after the interruption.`}
      confirmLabel={t`Recover round`}
      cancelLabel={t`Discard recovery`}
      isPending={pending}
      onCancel={() => {
        clearRecovery();
        setRun(null);
      }}
      onConfirm={() => {
        if (readRecovery()?.savedAtMs !== run.savedAtMs) {
          setRun(null);
          return;
        }
        setPending(true);
        void navigate({
          to: "/game",
          search: { playlistId: run.playlistId, recoverAt: run.savedAtMs },
        }).finally(() => setPending(false));
      }}
    >
      {!hideNames && (
        <p className="mt-3 break-words text-sm text-zinc-200">
          {run.playlistName} · {run.gameState.activeRound?.roundName}
        </p>
      )}
    </ConfirmDialog>
  );
}
