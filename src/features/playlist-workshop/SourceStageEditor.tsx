import { Trans, useLingui } from "@lingui/react/macro";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState, type ReactNode } from "react";
import {
  changeStageCount,
  moveStage,
  removeStage,
  splitStage,
  evenlySpacedStages,
  resizeStages,
  type DifficultyStage,
} from "../../game/sourceStages";
import type { SourcePlan } from "../../game/heroSources";

type Props = {
  plan: SourcePlan;
  hasSources: boolean;
  onChange: (stages: DifficultyStage[]) => void;
};

function PositionInput({
  id,
  label,
  value,
  min,
  max,
  onCommit,
}: {
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <input
      id={id}
      type="number"
      aria-label={label}
      min={min}
      max={max}
      className="w-[4.5rem] rounded-lg border border-white/10 bg-black/35 px-2 py-1 text-center text-sm font-semibold tabular-nums text-zinc-100 focus:border-violet-400 focus:outline-none"
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      onBlur={() => {
        if (draft) {
          const next = Math.max(min, Math.min(max, Math.floor(Number(draft))));
          if (Number.isFinite(next) && next !== value) onCommit(next);
        }
        setDraft(undefined);
      }}
    />
  );
}

const tones = ["bg-emerald-400", "bg-lime-400", "bg-amber-400", "bg-orange-400", "bg-rose-400"];

function StageCard({
  number,
  stage,
  empty,
  disabled,
  children,
}: {
  number: number;
  stage: DifficultyStage;
  empty: boolean;
  disabled: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: number, disabled });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 10 : undefined,
      }}
      role="group"
      aria-label={t`Stage ${number}`}
      className={`relative min-w-0 ${isDragging ? "ring-2 ring-violet-400 shadow-xl bg-zinc-900" : ""} rounded-xl border p-3 ${empty ? "border-rose-400/50 bg-rose-500/5" : "border-white/10 bg-white/[0.03]"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            disabled={disabled}
            title={t`Drag to reorder`}
            aria-label={t`Drag to reorder` + " · " + t`Stage ${number}`}
            className="-ml-1 grid size-6 touch-none cursor-grab place-items-center rounded text-zinc-400 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-violet-400 active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
          >
            <svg aria-hidden="true" width="14" height="18" viewBox="0 0 14 18" fill="currentColor">
              {[4, 10].map((x) =>
                [3, 9, 15].map((y) => <circle key={x + "-" + y} cx={x} cy={y} r="1.5" />)
              )}
            </svg>
          </button>
          <span className={`size-2 rounded-full ${tones[stage.minDifficulty - 1]}`} />
          <Trans>Stage {number}</Trans>
        </span>
        <strong className="text-sm tabular-nums text-white">
          {stage.startIndex}–{stage.endIndex}
        </strong>
      </div>

      {children}
    </div>
  );
}

export function SourceStageEditor({ plan, hasSources, onChange }: Props) {
  const { t } = useLingui();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const stages = plan.map((item) => item.stage);
  const total = stages[stages.length - 1].endIndex;
  const playable = stages.reduce((sum, s) => sum + s.endIndex - s.startIndex + 1, 0);

  return (
    <section
      aria-label={t`Difficulty stages`}
      className="rounded-2xl border border-white/10 bg-zinc-950/50 p-4 text-zinc-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-white">
            <Trans>Difficulty stages</Trans>
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            <Trans>
              {playable} playable rounds · {total - playable} checkpoints
            </Trans>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-300">
          <label htmlFor="source-round-count" className="flex items-center gap-2">
            <Trans>Round Count</Trans>
            <PositionInput
              id="source-round-count"
              label={t`Round Count`}
              value={total}
              min={1}
              max={500}
              onCommit={(count) => onChange(resizeStages(stages, count))}
            />
          </label>
          <label htmlFor="source-stage-count" className="flex items-center gap-2">
            <Trans>Stages</Trans>
            <PositionInput
              id="source-stage-count"
              label={t`Stages`}
              value={stages.length}
              min={1}
              max={playable}
              onCommit={(count) => onChange(changeStageCount(stages, count))}
            />
          </label>
          <button
            type="button"
            className="rounded-lg bg-violet-500 px-3 py-1.5 font-semibold text-white hover:bg-violet-400 disabled:opacity-40"
            disabled={playable === stages.length}
            title={t`Split the longest stage`}
            onClick={() => onChange(changeStageCount(stages, stages.length + 1))}
          >
            <span aria-hidden="true">+ </span>
            <Trans>Add stage</Trans>
          </button>
          <button
            type="button"
            className="rounded-lg border border-violet-300/20 bg-violet-500/10 px-2.5 py-1.5 font-semibold text-violet-200 hover:bg-violet-500/20 disabled:opacity-40"
            disabled={total < 7}
            onClick={() => onChange(evenlySpacedStages(total, 4))}
          >
            <Trans>4-stage preset</Trans>
          </button>
        </div>
      </div>
      <div
        className="my-4 flex h-2 gap-1 overflow-hidden rounded-full bg-white/5"
        aria-hidden="true"
      >
        {stages.map((s, i) => (
          <div
            key={i}
            style={{ flex: s.endIndex - s.startIndex + 1 }}
            className={tones[s.minDifficulty - 1]}
          />
        ))}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id)
            onChange(moveStage(stages, Number(active.id) - 1, Number(over.id) - 1));
        }}
      >
        <SortableContext items={stages.map((_, i) => i + 1)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2">
            {plan.map(({ stage, ids }, i) => {
              const number = i + 1;
              const next = stages[i + 1];
              const checkpoint = next && next.startIndex > stage.endIndex + 1;
              const empty = hasSources && !ids.length;
              const setBounds = (minDifficulty: number, maxDifficulty: number) =>
                onChange(
                  stages.map((s, j) => (i === j ? { ...s, minDifficulty, maxDifficulty } : s))
                );
              const setBoundary = (end: number, withCheckpoint: boolean) => {
                const updated = [...stages];
                updated[i] = { ...stage, endIndex: end };
                updated[i + 1] = { ...next, startIndex: end + (withCheckpoint ? 2 : 1) };
                onChange(updated);
              };
              return (
                <StageCard
                  key={number}
                  number={number}
                  stage={stage}
                  empty={empty}
                  disabled={stages.length === 1}
                >
                  <div className="my-3 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    {(["minDifficulty", "maxDifficulty"] as const).map((key) => (
                      <label key={key} className="flex items-center gap-1.5">
                        {key === "minDifficulty" ? t`Min` : t`Max`}
                        <select
                          value={stage[key]}
                          className="rounded-lg border border-white/10 bg-zinc-900 px-1.5 py-1 text-sm font-semibold text-white focus:border-violet-400"
                          onChange={(event) => {
                            const level = Number(event.target.value);
                            if (key === "minDifficulty")
                              setBounds(level, Math.max(level, stage.maxDifficulty));
                            else setBounds(Math.min(level, stage.minDifficulty), level);
                          }}
                        >
                          {[1, 2, 3, 4, 5].map((level) => (
                            <option key={level}>{level}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {next ? (
                    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-white/5 pt-2 text-xs text-zinc-300">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          className="accent-violet-400"
                          checked={checkpoint}
                          disabled={!checkpoint && next.endIndex - stage.startIndex < 2}
                          onChange={() =>
                            setBoundary(
                              Math.min(stage.endIndex, next.endIndex - (checkpoint ? 1 : 2)),
                              !checkpoint
                            )
                          }
                        />
                        <Trans>Checkpoint</Trans>
                      </label>
                      <label className="flex items-center gap-1">
                        {!checkpoint && <Trans>End</Trans>}
                        <PositionInput
                          label={
                            checkpoint
                              ? t`Checkpoint after stage ${number}`
                              : t`End of stage ${number}`
                          }
                          min={stage.startIndex + Number(checkpoint)}
                          max={next.endIndex - 1}
                          value={stage.endIndex + Number(checkpoint)}
                          onCommit={(value) => setBoundary(value - Number(checkpoint), checkpoint)}
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="flex min-h-10 items-center border-t border-white/5 pt-2 text-xs text-zinc-400">
                      <Trans>Finish at {total}</Trans>
                    </div>
                  )}
                  {hasSources && (
                    <p className={`mt-2 text-xs ${empty ? "text-rose-300" : "text-emerald-300"}`}>
                      {empty ? t`No matching rounds` : t`${ids.length} matching`}
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/5 pt-2 text-xs font-medium">
                    <button
                      type="button"
                      className="rounded-md px-1.5 py-1 text-violet-300 enabled:hover:bg-violet-400/10 disabled:opacity-35"
                      disabled={stage.startIndex === stage.endIndex}
                      aria-label={t`Split stage ${number}`}
                      onClick={() => onChange(splitStage(stages, i))}
                    >
                      <Trans>Split</Trans>
                    </button>
                    <button
                      type="button"
                      className="rounded-md px-1.5 py-1 text-zinc-400 enabled:hover:bg-rose-400/10 enabled:hover:text-rose-300 disabled:opacity-35"
                      disabled={stages.length === 1}
                      aria-label={t`Remove stage ${number}`}
                      onClick={() => onChange(removeStage(stages, i))}
                    >
                      <Trans>Remove</Trans>
                    </button>
                  </div>
                </StageCard>
              );
            })}
          </div>
        </SortableContext>
      </DndContext>
    </section>
  );
}
