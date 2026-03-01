import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ScriptEnhancement } from "../services/haptics/scriptEnhancement";

function EnhancementSlider({
  label,
  value,
  disabled,
  commit,
}: {
  label: string;
  value: number;
  disabled: boolean;
  commit: (value: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const persist = async () => {
    if (draft !== value && !(await commit(draft))) setDraft(value);
  };
  return (
    <label className="block">
      <span className="flex justify-between">
        <span>{label}</span>
        <output>{draft}%</output>
      </span>
      <input
        className="w-full accent-cyan-400"
        type="range"
        min={0}
        max={100}
        step={1}
        aria-label={label}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={() => void persist()}
        onKeyUp={() => void persist()}
        onBlur={() => void persist()}
      />
    </label>
  );
}

export function ScriptEnhancementFields({
  settings,
  disabled,
  save,
  enableLabel,
}: {
  settings: ScriptEnhancement;
  disabled: boolean;
  save: (value: ScriptEnhancement) => Promise<boolean>;
  enableLabel: string;
}) {
  const { t } = useLingui();
  return (
    <>
      <div className="space-y-3">
        {" "}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={disabled}
            onChange={(event) => {
              void save({ ...settings, enabled: event.target.checked });
            }}
          />
          {enableLabel}
        </label>
        <EnhancementSlider
          key={`punch:${settings.beatPunch ?? settings.wildness}`}
          label={t`Beat punch`}
          value={settings.beatPunch ?? settings.wildness}
          disabled={disabled}
          commit={(value) => save({ ...settings, beatPunch: value })}
        />
        <EnhancementSlider
          key={`variation:${settings.variation ?? settings.wildness}`}
          label={t`Variation`}
          value={settings.variation ?? settings.wildness}
          disabled={disabled}
          commit={(value) => save({ ...settings, variation: value })}
        />
        <label className="block space-y-1">
          <span>
            <Trans>Phrase length</Trans>
          </span>
          <select
            className="w-full rounded border border-zinc-700 bg-zinc-900 p-1"
            aria-label={t`Phrase length`}
            value={settings.phraseLength ?? 8}
            disabled={disabled}
            onChange={(event) => {
              const length = Number(event.target.value);
              void save({
                ...settings,
                phraseLength: length === 4 || length === 16 ? length : 8,
              });
            }}
          >
            <option value={4}>{t`4 strokes`}</option>
            <option value={8}>{t`8 strokes`}</option>
            <option value={16}>{t`16 strokes`}</option>
          </select>
        </label>
      </div>
      <div className="space-y-3">
        {" "}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.delimitedEnabled ?? (settings.delimited ?? 0) > 0}
            disabled={disabled}
            onChange={(event) => {
              const enabled = event.target.checked;
              void save({
                ...settings,
                enabled: enabled || settings.enabled,
                delimitedEnabled: enabled,
                delimited: settings.delimited || 100,
              });
            }}
          />
          <Trans>Delimited</Trans>
        </label>
        <EnhancementSlider
          key={`delimited:${settings.delimited ?? 0}`}
          label={t`Delimited intensity`}
          value={settings.delimited ?? 0}
          disabled={disabled}
          commit={(value) => save({ ...settings, delimited: value })}
        />
        <p className="text-xs leading-relaxed text-zinc-400">
          <Trans>
            Expands narrow strokes for scripts optimized for low-power devices such as The Handy 1.
            0% keeps the original range; 100% targets full width and depth within the device speed
            limit. Applied during playback; original files stay unchanged.
          </Trans>
        </p>
      </div>
    </>
  );
}
