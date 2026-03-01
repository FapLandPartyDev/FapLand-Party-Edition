import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ScriptEnhancement } from "../services/haptics/scriptEnhancement";
import type { EnhancementPatterns } from "../services/haptics/enhancementPatterns";
import {
  readScriptEnhancementDefaults,
  resetAllScriptEnhancements,
  saveScriptEnhancementDefaults,
} from "../services/scriptEnhancementSettings";
import { ScriptEnhancementFields } from "./ScriptEnhancementFields";
import { ScriptEnhancementPreview } from "./ScriptEnhancementPreview";

export function ScriptEnhancementDefaults({
  enabled,
  patterns,
}: {
  enabled: boolean;
  patterns: EnhancementPatterns;
}) {
  const { t } = useLingui();
  const [settings, setSettings] = useState<ScriptEnhancement>();
  const [status, setStatus] = useState<"idle" | "confirm" | "saving" | "applied" | "error">("idle");
  const saving = status === "saving";
  useEffect(() => {
    void readScriptEnhancementDefaults().then(setSettings, () => setStatus("error"));
  }, []);

  async function save(value: ScriptEnhancement | null) {
    if (saving) return false;
    setStatus("saving");
    try {
      if (value) setSettings(await saveScriptEnhancementDefaults(value));
      else await resetAllScriptEnhancements();
      setStatus(value ? "idle" : "applied");
      return true;
    } catch {
      setStatus("error");
      return false;
    }
  }

  return (
    <>
      <section className="mb-4 space-y-3 rounded-3xl border border-violet-400/25 bg-zinc-950/70 p-4 text-sm text-zinc-100 sm:p-5">
        <h2 className="text-lg font-extrabold text-violet-100">
          <Trans>Script defaults</Trans>
        </h2>
        <p className="text-zinc-300">
          <Trans>
            Existing and new scripts follow these settings until you customize them individually.
          </Trans>
        </p>
        {!enabled && (
          <p className="text-amber-200">
            <Trans>
              Enhancement is paused. Turn on Auto enhance scripts below to use these settings during
              playback.
            </Trans>
          </p>
        )}
        {settings && (
          <>
            <div className="grid gap-4 accent-cyan-400 sm:grid-cols-2">
              <ScriptEnhancementFields
                settings={settings}
                disabled={saving || status === "confirm"}
                save={save}
                enableLabel={t`Enhance scripts by default`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-violet-400/20 pt-3">
              {status === "confirm" ? (
                <>
                  <p className="w-full text-amber-200">
                    <Trans>
                      This removes all individual enhancement settings. Every script will follow
                      these defaults. This cannot be undone.
                    </Trans>
                  </p>
                  <button
                    type="button"
                    className="rounded-lg border border-amber-300/50 bg-amber-400/10 px-3 py-2 text-amber-100 hover:bg-amber-400/20"
                    onClick={() => void save(null)}
                  >
                    <Trans>Replace individual settings</Trans>
                  </button>
                  <button
                    type="button"
                    className="rounded-lg px-3 py-2 hover:bg-white/10"
                    onClick={() => setStatus("idle")}
                  >
                    <Trans>Cancel</Trans>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="rounded-lg border border-cyan-300/40 bg-cyan-400/10 px-3 py-2 text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
                  disabled={saving}
                  onClick={() => setStatus("confirm")}
                >
                  <Trans>Apply defaults to all scripts</Trans>
                </button>
              )}
              {status === "applied" && (
                <span role="status" className="text-cyan-200">
                  <Trans>All scripts now follow the defaults.</Trans>
                </span>
              )}
            </div>
          </>
        )}
        {status === "error" && (
          <p role="alert" className="text-rose-300">
            <Trans>Could not load or save enhancement settings. Try again.</Trans>
          </p>
        )}
      </section>
      <ScriptEnhancementPreview enabled={enabled} patterns={patterns} defaults={settings} />
    </>
  );
}
