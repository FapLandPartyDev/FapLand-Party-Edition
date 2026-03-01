import { PrimeTagPicker } from "../../../prime-tags/PrimeTags";
import { Trans, useLingui } from "@lingui/react/macro";
import { Modal, ModalField, modalInputClass } from "../ui/Modal";
import type { PlaylistMembership } from "../../../../routes/roundsSelectors";
import type { EroScriptsDialogContext, HeroEditDraft } from "../types";

export function EditHeroDialog({
  draft,
  memberships,
  checkingPlaylists,
  playlistError,
  disabled,
  onClose,
  onChange,
  onSubmit,
  onDestructiveAction,
  onEroScriptsRequest,
}: {
  draft: HeroEditDraft;
  memberships?: Map<string, PlaylistMembership[]> | null;
  checkingPlaylists?: boolean;
  playlistError?: boolean;
  disabled: boolean;
  onClose: () => void;
  onChange: (updater: (current: HeroEditDraft) => HeroEditDraft) => void;
  onSubmit: () => void;
  onDestructiveAction: () => void;
  onEroScriptsRequest: (context: EroScriptsDialogContext) => void;
}) {
  const { t } = useLingui();
  const affected = new Map<string, string>();
  for (const cut of draft.availability ?? []) {
    if (!cut.dirty || cut.enabled || cut.locked) continue;
    for (const entry of memberships?.get(cut.id) ?? [])
      affected.set(entry.playlistId, entry.playlistName);
  }
  const set = (patch: Partial<HeroEditDraft>) => onChange((prev) => ({ ...prev, ...patch }));

  return (
    <Modal
      size="lg"
      title={t`Edit Hero`}
      onClose={onClose}
      onSubmit={onSubmit}
      submitLabel={disabled ? t`Saving...` : t`Save Hero`}
      disabled={disabled}
      destructiveActionLabel={disabled ? t`Deleting...` : t`Delete Hero`}
      onDestructiveAction={onDestructiveAction}
    >
      <div className="grid grid-cols-1 gap-3">
        <ModalField label={t`Name`}>
          <input
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            className={modalInputClass}
          />
        </ModalField>
        <ModalField label={t`Author`}>
          <input
            value={draft.author}
            onChange={(e) => set({ author: e.target.value })}
            className={modalInputClass}
          />
        </ModalField>
        <ModalField label={t`Tags`}>
          <input
            value={draft.tagsText}
            onChange={(e) => set({ tagsText: e.target.value })}
            placeholder={t`tag-one, tag-two`}
            className={modalInputClass}
          />
        </ModalField>
        <PrimeTagPicker value={draft.tagsText} onChange={(tagsText) => set({ tagsText })} />
        <section className="space-y-2 rounded-xl border border-cyan-300/20 bg-black/25 p-3 text-xs text-zinc-300">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="mr-auto font-semibold text-cyan-100">
              <Trans>Rounds</Trans>{" "}
              {draft.availability &&
                ` · ${draft.availability.filter((row) => row.enabled).length}/${draft.availability.length}`}
            </h3>
            {[true, false].map((enabled) => (
              <button
                key={String(enabled)}
                type="button"
                className="text-cyan-300 hover:text-white disabled:opacity-40"
                disabled={
                  disabled ||
                  checkingPlaylists ||
                  !draft.availability?.some((row) => !row.locked && row.enabled !== enabled)
                }
                onClick={() =>
                  set({
                    availability: draft.availability?.map((row) =>
                      row.locked || row.enabled === enabled ? row : { ...row, enabled, dirty: true }
                    ),
                  })
                }
              >
                {enabled ? t`Enable all` : t`Disable all`}
              </button>
            ))}
          </div>
          <p>
            <Trans>
              Disabled cuts stay saved. Use Show Disabled Rounds in the library to find them again.
            </Trans>
          </p>
          {playlistError ? (
            <p role="alert" className="text-amber-300">
              <Trans>
                Could not check playlist usage. Disabled cuts may appear missing in playlists.
              </Trans>
            </p>
          ) : checkingPlaylists ? (
            <p role="status">
              <Trans>Checking playlist usage…</Trans>
            </p>
          ) : (
            affected.size > 0 && (
              <div
                role="alert"
                className="space-y-1 rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-amber-100"
              >
                <p>{t`Playlists affected: ${affected.size}. Disabled cuts may appear missing or prompt for a replacement. Re-enable them here to restore playback.`}</p>
                <p className="max-h-20 overflow-auto break-words font-semibold">
                  {[...affected.values()].join(" · ")}
                </p>
              </div>
            )
          )}
          {draft.availability === null ? (
            <p className="text-amber-300">
              <Trans>Could not load rounds. Reopen this editor to retry.</Trans>
            </p>
          ) : !draft.availability ? (
            <Trans>Loading rounds…</Trans>
          ) : (
            <div className="max-h-52 divide-y divide-white/5 overflow-auto">
              {draft.availability.map((row) => (
                <label
                  key={row.id}
                  className="flex cursor-pointer items-center gap-3 rounded px-2 py-2 hover:bg-white/5"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-cyan-400"
                    disabled={disabled || checkingPlaylists || row.locked}
                    aria-label={row.name}
                    aria-describedby={`cut-${row.id}`}
                    checked={row.enabled}
                    onChange={() =>
                      set({
                        availability: draft.availability?.map((item) =>
                          item.id === row.id
                            ? { ...item, enabled: !item.enabled, dirty: true }
                            : item
                        ),
                      })
                    }
                  />
                  <span className={row.enabled ? "text-zinc-100" : "text-zinc-500"}>
                    {row.name}
                  </span>
                  <span id={`cut-${row.id}`} className="ml-auto flex gap-2">
                    {!!memberships?.get(row.id)?.length && (
                      <span className="text-cyan-200">{t`Playlists: ${memberships.get(row.id)?.length}`}</span>
                    )}
                    {row.locked && (
                      <span className="text-amber-300">
                        <Trans>Disabled by source</Trans>
                      </span>
                    )}
                    {row.startTime != null && row.endTime != null && (
                      <span className="ml-auto whitespace-nowrap font-mono text-zinc-400">
                        {Math.round(row.startTime / 1000)}s – {Math.round(row.endTime / 1000)}s
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}
        </section>
        <ModalField label={t`Description`}>
          <textarea
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            className={`min-h-28 ${modalInputClass}`}
          />
        </ModalField>
        <div>
          <span className="mb-2 block font-[family-name:var(--font-jetbrains-mono)] text-[10px] uppercase tracking-[0.24em] text-zinc-300">
            <Trans>Funscript</Trans>
          </span>
          <div className="space-y-3 rounded-xl border border-violet-300/30 bg-black/45 p-3">
            <div className="rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">
              {draft.funscriptUri ? (
                <span className="break-all">{draft.funscriptUri}</span>
              ) : (
                <span className="text-zinc-500">
                  <Trans>No funscript attached</Trans>
                </span>
              )}
            </div>
            <div>
              <label
                htmlFor="hero-funscript-offset"
                className="mb-1 block text-xs uppercase tracking-[0.18em] text-zinc-500"
              >
                <Trans>Funscript Offset for All Hero Rounds (ms)</Trans>
              </label>
              <input
                id="hero-funscript-offset"
                value={draft.funscriptOffsetMs}
                disabled={disabled}
                inputMode="numeric"
                placeholder="0"
                onChange={(e) =>
                  set({ funscriptOffsetMs: e.target.value, funscriptOffsetDirty: true })
                }
                className={modalInputClass}
              />
              <p className="mt-1 text-xs text-zinc-500">
                <Trans>Changing this applies the same offset to every round in this hero.</Trans>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  void window.electronAPI.dialog.selectConverterFunscriptFile().then((filePath) => {
                    if (!filePath) return;
                    set({
                      funscriptUri: window.electronAPI.file.convertFileSrc(filePath),
                      funscriptDirty: true,
                    });
                  });
                }}
                className="rounded-xl border border-cyan-300/35 bg-cyan-500/12 px-3 py-2 text-xs uppercase tracking-[0.18em] text-cyan-100 transition-all duration-200 hover:border-cyan-200/75 hover:bg-cyan-500/24 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {draft.funscriptUri ? t`Replace Funscript` : t`Attach Funscript`}
              </button>
              <button
                type="button"
                disabled={disabled || !draft.funscriptUri}
                onClick={() => set({ funscriptUri: null, funscriptDirty: true })}
                className="rounded-xl border border-orange-300/35 bg-orange-500/12 px-3 py-2 text-xs uppercase tracking-[0.18em] text-orange-100 transition-all duration-200 hover:border-orange-200/75 hover:bg-orange-500/24 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trans>Detach Funscript</Trans>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onEroScriptsRequest("edit-hero")}
                className="rounded-xl border border-emerald-300/35 bg-emerald-500/12 px-3 py-2 text-xs uppercase tracking-[0.18em] text-emerald-100 transition-all duration-200 hover:border-emerald-200/75 hover:bg-emerald-500/24 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trans>Search EroScripts</Trans>
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
