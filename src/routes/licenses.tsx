import { Trans, useLingui } from "@lingui/react/macro";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import licenseManifestUrl from "../generated/licenses.generated.json?url";
import { AnimatedBackground } from "../components/AnimatedBackground";

export const Route = createFileRoute("/licenses")({
  component: LicensesPage,
});

type LicenseFile = {
  fileName: string;
  content: string;
};

type LicenseEntry = {
  id: string;
  name: string;
  version: string;
  license: string;
  repository: string | null;
  homepage: string | null;
  licenseFiles: LicenseFile[];
};

type LicenseManifest = {
  generatedAt: string;
  project: {
    name: string;
    version: string;
    license: string;
    repository: string | null;
    licenseText: string;
  };
  dependencies: LicenseEntry[];
};

function LicensesPage() {
  const { t } = useLingui();
  const [licenseManifest, setLicenseManifest] = useState<LicenseManifest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isProjectLicenseOpen, setIsProjectLicenseOpen] = useState(false);
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    let cancelled = false;

    void fetch(licenseManifestUrl)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load license manifest: ${response.status}`);
        }

        return (await response.json()) as LicenseManifest;
      })
      .then((manifest) => {
        if (cancelled) {
          return;
        }

        setLicenseManifest(manifest);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        setLoadError(error instanceof Error && error.message ? error.message : "");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const filteredDependencies = useMemo(() => {
    if (!licenseManifest) {
      return [];
    }

    const normalizedQuery = deferredQuery.trim().toLowerCase();
    if (normalizedQuery.length === 0) {
      return licenseManifest.dependencies;
    }

    return licenseManifest.dependencies.filter((dependency) => {
      return (
        dependency.name.toLowerCase().includes(normalizedQuery) ||
        dependency.version.toLowerCase().includes(normalizedQuery) ||
        dependency.license.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [deferredQuery, licenseManifest]);

  useEffect(() => {
    if (filteredDependencies.length === 0) {
      setSelectedId(null);
      return;
    }

    const hasSelectedDependency = filteredDependencies.some(
      (dependency) => dependency.id === selectedId
    );
    if (!hasSelectedDependency) {
      setSelectedId(filteredDependencies[0].id);
    }
  }, [filteredDependencies, selectedId]);

  const selectedDependency =
    filteredDependencies.find((dependency) => dependency.id === selectedId) ?? null;

  const linkClass =
    "rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-sm font-medium text-zinc-200 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white";
  const externalLinkClass = "text-cyan-200 underline decoration-cyan-200/40 hover:text-cyan-100";
  const panelClass = "rounded-2xl border border-white/10 bg-zinc-950/70 backdrop-blur-xl";
  const preClass =
    "overflow-x-auto whitespace-pre-wrap rounded-xl border border-white/[0.07] bg-black/40 p-3 font-[family-name:var(--font-jetbrains-mono)] text-xs leading-relaxed text-zinc-300";

  const header = (
    <header className="flex shrink-0 flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="app-theme-heading text-3xl font-black tracking-tight">
          <Trans>Licenses</Trans>
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          {licenseManifest ? (
            <Trans>{licenseManifest.dependencies.length} production dependencies</Trans>
          ) : loadError !== null ? null : (
            <Trans>Loading license manifest...</Trans>
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className={linkClass} to="/settings">
          <Trans>Back to settings</Trans>
        </Link>
        <Link className={linkClass} to="/">
          <Trans>Main menu</Trans>
        </Link>
      </div>
    </header>
  );

  return (
    <div className="fixed inset-0 overflow-hidden text-zinc-100">
      <AnimatedBackground />
      <main className="relative z-10 mx-auto flex h-full max-w-6xl flex-col gap-4 px-4 py-6 sm:px-8">
        {header}

        {loadError !== null ? (
          <p className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {loadError || t`Failed to load license manifest.`}
          </p>
        ) : null}

        {licenseManifest ? (
          <>
            <section className={`shrink-0 ${panelClass}`}>
              <button
                type="button"
                aria-expanded={isProjectLicenseOpen}
                onClick={() => setIsProjectLicenseOpen((current) => !current)}
                className="flex w-full items-center justify-between gap-4 rounded-2xl px-4 py-3 text-left transition-colors hover:bg-white/[0.04]"
              >
                <div>
                  <h2 className="text-lg font-semibold text-white">
                    {licenseManifest.project.name}{" "}
                    {import.meta.env.VITE_APP_VERSION || licenseManifest.project.version}
                  </h2>
                  <p className="mt-0.5 text-sm text-zinc-400">
                    <Trans>License: {licenseManifest.project.license}</Trans>
                  </p>
                </div>
                <span className="shrink-0 text-sm text-zinc-400">
                  {isProjectLicenseOpen ? t`Hide project license` : t`Show project license`}
                </span>
              </button>
              {isProjectLicenseOpen ? (
                <div className="max-h-[40vh] overflow-y-auto border-t border-white/10 p-4">
                  {licenseManifest.project.repository ? (
                    <p className="break-all text-sm text-zinc-300">
                      <Trans>Repository:</Trans>{" "}
                      <a
                        className={externalLinkClass}
                        href={licenseManifest.project.repository}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {licenseManifest.project.repository}
                      </a>
                    </p>
                  ) : null}
                  {licenseManifest.project.licenseText ? (
                    <pre className={`mt-4 ${preClass}`}>{licenseManifest.project.licenseText}</pre>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className={`flex min-h-0 flex-1 flex-col overflow-hidden ${panelClass}`}>
              <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-white/10 p-3">
                <input
                  aria-label={t`Find a dependency`}
                  className="h-10 min-w-[14rem] flex-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 text-sm text-zinc-100 outline-none transition focus:border-cyan-300/40 focus:bg-white/[0.06]"
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t`Search by package, version, or license`}
                  type="text"
                  value={query}
                />
                <p className="text-xs tabular-nums text-zinc-500">
                  <Trans>
                    Showing {filteredDependencies.length} of {licenseManifest.dependencies.length}{" "}
                    packages
                  </Trans>
                </p>
              </div>

              <div className="flex min-h-0 flex-1">
                <div className="flex w-[clamp(12rem,32vw,19rem)] shrink-0 flex-col border-r border-white/10">
                  <h2 className="shrink-0 border-b border-white/10 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    <Trans>Packages</Trans>
                  </h2>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                    {filteredDependencies.length > 0 ? (
                      <div className="flex flex-col">
                        {filteredDependencies.map((dependency) => {
                          const isSelected = dependency.id === selectedDependency?.id;

                          return (
                            <button
                              key={dependency.id}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setSelectedId(dependency.id)}
                              className={`block w-full border-b border-l-2 border-b-white/[0.05] px-4 py-2.5 text-left transition-colors ${
                                isSelected
                                  ? "border-l-cyan-300 bg-white/[0.07]"
                                  : "border-l-transparent hover:bg-white/[0.04]"
                              }`}
                            >
                              <div className="truncate text-sm font-semibold text-zinc-100">
                                {dependency.name}
                              </div>
                              <div className="mt-0.5 flex gap-2 text-xs text-zinc-500">
                                <span className="truncate">{dependency.version}</span>
                                <span className="text-zinc-700">·</span>
                                <span className="truncate">{dependency.license}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-4 text-sm text-zinc-400">
                        <Trans>No dependencies match this search.</Trans>
                      </div>
                    )}
                  </div>
                </div>

                <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4">
                  {selectedDependency ? (
                    <section>
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                        <Trans>License Details</Trans>
                      </p>
                      <h2 className="break-all text-xl font-semibold text-white">
                        {selectedDependency.name} {selectedDependency.version}
                      </h2>
                      <p className="mt-1 text-sm text-zinc-300">
                        <Trans>License: {selectedDependency.license}</Trans>
                      </p>
                      {selectedDependency.repository ? (
                        <p className="mt-1 break-all text-sm text-zinc-300">
                          <Trans>Repository:</Trans>{" "}
                          <a
                            className={externalLinkClass}
                            href={selectedDependency.repository}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {selectedDependency.repository}
                          </a>
                        </p>
                      ) : selectedDependency.homepage ? (
                        <p className="mt-1 break-all text-sm text-zinc-300">
                          <Trans>Homepage:</Trans>{" "}
                          <a
                            className={externalLinkClass}
                            href={selectedDependency.homepage}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {selectedDependency.homepage}
                          </a>
                        </p>
                      ) : null}
                      {selectedDependency.licenseFiles.length > 0 ? (
                        selectedDependency.licenseFiles.map((licenseFile) => (
                          <div key={licenseFile.fileName} className="mt-4">
                            <h3 className="text-sm font-semibold text-zinc-200">
                              {licenseFile.fileName}
                            </h3>
                            <pre className={`mt-2 ${preClass}`}>{licenseFile.content}</pre>
                          </div>
                        ))
                      ) : (
                        <p className="mt-3 text-sm text-zinc-400">
                          <Trans>
                            No license file was found in this package directory. The SPDX
                            identifier above was read from the installed package metadata.
                          </Trans>
                        </p>
                      )}
                    </section>
                  ) : (
                    <p className="text-sm text-zinc-400">
                      <Trans>Select a dependency to inspect its license.</Trans>
                    </p>
                  )}
                </div>
              </div>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
