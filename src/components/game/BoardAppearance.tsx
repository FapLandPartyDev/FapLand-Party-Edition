import { useLingui } from "@lingui/react/macro";
import { skins, cameras, type useBoardAppearance } from "./useBoardAppearance";
export function BoardAppearance({ settings }: { settings: ReturnType<typeof useBoardAppearance> }) {
  const { t } = useLingui();
  const names = {
    orbital: t`Orbital`,
    astral: t`Astral ruins`,
    follow: t`Follow`,
    steady: t`Steady`,
    overview: t`Overview`,
  };
  const button =
    "min-h-10 rounded-lg border border-white/10 bg-black/25 px-1 text-xs font-semibold text-slate-300 transition hover:border-indigo-300 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-40 aria-pressed:border-cyan-200/80 aria-pressed:bg-cyan-300/15 aria-pressed:text-cyan-50";
  return (
    <>
      <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-indigo-300">{t`Board style`}</p>
      <div role="group" aria-label={t`Board style`} className="grid grid-cols-2 gap-1">
        {skins.map((key) => (
          <button
            type="button"
            className={button}
            key={key}
            disabled={!settings.loaded || settings.unavailable}
            data-controller-focus-id={`game-options-board-${key}`}
            aria-pressed={settings.skin === key}
            onClick={() => settings.chooseSkin(key)}
          >
            {names[key]}
          </button>
        ))}
      </div>
      {settings.unavailable && (
        <p
          role="status"
          className="mt-2 text-xs text-amber-100"
        >{t`3D is unavailable. The board is using a 2D view.`}</p>
      )}
      <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-widest text-indigo-300">{t`Camera`}</p>
      <div role="group" aria-label={t`Camera`} className="mb-4 grid grid-cols-3 gap-1">
        {cameras.map((key) => (
          <button
            type="button"
            className={button}
            key={key}
            disabled={!settings.loaded}
            data-controller-focus-id={`game-options-camera-${key}`}
            aria-pressed={settings.camera === key}
            onClick={() => settings.chooseCamera(key)}
          >
            {names[key]}
          </button>
        ))}
      </div>
    </>
  );
}
