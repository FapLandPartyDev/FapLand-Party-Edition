import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { getPerkById, getPerkDescription, getPerkDisplayName } from "../../game/data/perks";
import type { AntiPerkNotice } from "../../game/useGameAnimation";
import { playAntiPerkHitSound } from "../../utils/audio";
import { PerkIcon } from "./PerkIcon";
import "./antiPerkAlert.css";

type Hits = { hits: readonly AntiPerkNotice[] };

function HitDetails({ hit }: { hit: AntiPerkNotice }) {
  const { t } = useLingui();
  const source =
    hit.source === "computer"
      ? t`Computer`
      : hit.source === "board"
        ? t`Board`
        : hit.source === "self"
          ? t`You`
          : hit.source.name;
  return (
    <>
      <div className="hit-icon">
        <PerkIcon iconKey={getPerkById(hit.perkId)?.iconKey} />
      </div>
      <div className="hit-copy">
        <div className="hit-source">
          <span>{t`Anti-perk hit`}</span> · <bdi>{source}</bdi>
        </div>
        <strong>{getPerkDisplayName(hit.perkId)}</strong>
        <p>{getPerkDescription(hit.perkId)}</p>
        {hit.change && (
          <div className="hit-change">
            {hit.change.stat === "score"
              ? t`Score`
              : hit.change.stat === "diceMax"
                ? t`Max roll`
                : t`Min roll`}
            <span>
              {hit.change.before} → <b>{hit.change.after}</b>
            </span>
          </div>
        )}
      </div>
    </>
  );
}

export function AntiPerkAlert({
  hits,
  paused,
  playback,
}: Hits & { paused: boolean; playback: boolean }) {
  const [seen, setSeen] = useState(0);
  const [hidden, setHidden] = useState(() => document.hidden);
  const hit = hits.find((item) => item.sequence > seen);
  const sounded = useRef(0);

  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    if (!hit || paused || hidden) return;
    if (sounded.current !== hit.sequence) {
      sounded.current = hit.sequence;
      playAntiPerkHitSound();
    }
    const timer = window.setTimeout(() => setSeen(hit.sequence), 7000);
    return () => window.clearTimeout(timer);
  }, [hit, paused, hidden]);

  if (!hit || paused || hidden) return null;
  return (
    <div
      key={hit.sequence}
      className={playback ? "hit-stage hit-playback" : "hit-stage"}
      role="alert"
      aria-atomic="true"
    >
      <div className="hit-card">
        <HitDetails hit={hit} />
        <div className="hit-timer" aria-hidden="true" />
      </div>
    </div>
  );
}

export function AntiPerkHistory({ hits }: Hits) {
  const { t } = useLingui();
  if (!hits.length) return null;
  return (
    <details className="hit-history">
      <summary data-controller-focus-id="game-options-recent-hits">
        {t`Recent anti-perks`} ({hits.length})
      </summary>
      <ol>
        {[...hits].reverse().map((hit) => (
          <li key={hit.sequence}>
            <HitDetails hit={hit} />
            <small>
              {t`Turn`} {hit.turn}
            </small>
          </li>
        ))}
      </ol>
    </details>
  );
}
