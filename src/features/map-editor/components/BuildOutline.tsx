import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Plus,
  Search,
  Trash2,
  Route,
  GitFork,
  GitMerge,
  Flag,
  Play,
  Clapperboard,
  Flame,
  Dices,
  Gift,
  Zap,
  FastForward,
  Shield,
  Footprints,
} from "lucide-react";
import "./outline.css";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { InstalledRound, InstalledRoundCatalogEntry } from "../../../services/db";
import { toPortableRoundRef } from "../../../game/playlistRuntime";
import { getNodeDisplayColor } from "../nodeVisuals";
import type { EditorEdge, EditorGraphConfig, EditorNode, EditorNodeKind } from "../EditorState";
import {
  removeChoice,
  sectionSteps,
  validDestinations,
  arrangeOutline,
  canRemoveStep,
  insertSteps,
  moveStep,
  readOutline,
  removeStep,
  swapRoutes,
  type Step,
} from "../outline";

import { RoundSearch } from "./RoundSearch";

type Props = {
  graph: EditorGraphConfig;
  selected: string | null;
  selectedEdge: string | null;
  rounds: readonly (InstalledRound | InstalledRoundCatalogEntry)[];
  tiles: readonly { kind: EditorNodeKind; label: string }[];
  makeNode: (kind: EditorNodeKind, nodes: EditorNode[], x: number, y: number) => EditorNode;
  commit: (next: EditorGraphConfig, selected: string | null) => void;
  select: (id: string) => void;
  inspect: (id: string) => void;
  automate: (id: string, ruleId?: string) => void;
  patchNode: (id: string, patch: Partial<EditorNode>) => void;
  patchEdge: (id: string, patch: Partial<EditorEdge>) => void;
  arrange: boolean;
  onArrange: (value: boolean) => void;
};

const icons = {
  start: Play,
  end: Flag,
  round: Clapperboard,
  campfire: Flame,
  randomRound: Dices,
  perk: Gift,
  event: Zap,
  catapult: FastForward,
  safePoint: Shield,
  path: Footprints,
};
function StepIcon({ kind }: { kind: EditorNodeKind }) {
  const Icon = icons[kind];
  return <Icon size={16} />;
}
const button =
  "rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs text-zinc-200 hover:bg-white/10 disabled:opacity-30";
const field =
  "min-w-0 rounded-md border border-white/15 bg-zinc-950 px-2 py-1.5 text-xs text-white focus:border-cyan-400";
const accent =
  "rounded-md bg-cyan-400/10 px-2 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20";

export function BuildOutline({
  graph,
  selected,
  selectedEdge,
  rounds,
  tiles,
  makeNode,
  commit,
  select,
  inspect,
  automate,
  patchNode,
  patchEdge,
  arrange,
  onArrange,
}: Props) {
  const { t } = useLingui();
  const rows = useMemo(() => readOutline(graph), [graph]);
  const [menu, setMenu] = useState<string | null>(null);
  const [steps, setSteps] = useState(false);
  const [replace, setReplace] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  function close() {
    setMenu(null);
    setReplace(null);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!menu && !replace) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      close();
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [menu, replace]);
  const nodes = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  function display(id: string) {
    const n = nodes.get(id);
    return n?.roundRef?.name || n?.name;
  }
  const [count, setCount] = useState<number | "">(1);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [drop, setDrop] = useState<string | null>(null);
  const dragging = useRef<Step | EditorEdge | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [targets, setTargets] = useState<Set<string> | null>(null);
  const active = useRef<HTMLDivElement>(null);
  const rules = graph.automations ?? [];
  const labels = new Map(tiles.map((tile) => [tile.kind, tile.label]));
  const [previousSelection, setPreviousSelection] = useState({ selected, selectedEdge });
  if (previousSelection.selected !== selected || previousSelection.selectedEdge !== selectedEdge) {
    setPreviousSelection({ selected, selectedEdge });
    setConfirm(null);
    setMoving(null);
    if (collapsed.size && rows) {
      const next = new Set(collapsed);
      function reveal(steps: Step[]): boolean {
        return steps.some((step) => {
          if (step.node.id === selected) return true;
          if (step.outgoing.some((e) => e.id === selectedEdge) || step.routes.some(reveal)) {
            next.delete(step.node.id);
            return true;
          }
          return false;
        });
      }
      reveal(rows);
      setCollapsed(next);
    }
    setMenu(null);
    setReplace(null);
  }
  useEffect(() => {
    active.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected, selectedEdge, collapsed, menu]);
  function apply(next: EditorGraphConfig, id: string | null) {
    if (next === graph) return;
    if (arrange) next = arrangeOutline(next);
    setMenu(null);
    setMoving(null);
    setConfirm(null);
    commit(next, id);
  }
  function add(
    edge: EditorEdge,
    kind: EditorNodeKind | "choice",
    round?: InstalledRound | InstalledRoundCatalogEntry
  ) {
    const source = graph.nodes.find((n) => n.id === edge.fromNodeId)!;
    const nodes: EditorNode[] = [];
    const all = [...graph.nodes];
    let y = (source.styleHint?.y ?? 0) + 160;
    const origin = source.styleHint?.x ?? 0;
    const kinds: EditorNodeKind[] =
      kind === "choice"
        ? ["path", "path", "path", "path"]
        : Array(kind === "path" ? count || 1 : 1).fill(kind);
    for (const [index, k] of kinds.entries()) {
      const x = origin + (kind === "choice" ? [0, -160, 160, 0][index] : 0);
      if (kind === "choice" && index === 2) y -= 160;
      while (
        !arrange &&
        all.some(
          (n) =>
            Math.abs((n.styleHint?.x ?? 0) - x) < 220 && Math.abs((n.styleHint?.y ?? 0) - y) < 120
        )
      )
        y += 160;
      const node = makeNode(k, all, x, y);
      nodes.push(node);
      all.push(node);
      y += 160;
    }
    if (kind === "choice") {
      nodes[0].name = t`Choice`;
      nodes[1].name = t`Route A`;
      nodes[2].name = t`Route B`;
      nodes[3].name = t`Merge`;
    }
    if (round) {
      const ref = toPortableRoundRef(round);
      Object.assign(nodes[0], { name: round.name, roundRef: ref, roundPlaylistRefs: [ref] });
    }
    const next = insertSteps(graph, edge, nodes, kind === "choice");
    apply(next, kind === "path" && Number(count) > 1 ? null : nodes[0].id);
    if (round && next !== graph) {
      setPreviousSelection({ selected: nodes[0].id, selectedEdge: null });
      setMenu(next.edges.at(-1)!.id);
    }
  }
  function showMenu(id: string) {
    const from = graph.edges.find((e) => e.id === id)?.fromNodeId;
    if (from && collapsed.has(from)) {
      const next = new Set(collapsed);
      next.delete(from);
      setCollapsed(next);
    }
    trigger.current = document.activeElement as HTMLElement;
    setReplace(null);
    setSteps(!rounds.length);
    setCount(1);
    setMenu(menu === id ? null : id);
  }
  function slot(edge: EditorEdge) {
    const after = display(edge.fromNodeId);
    const before = display(edge.toNodeId);
    const allowed = targets?.has(edge.id);

    const open = menu === edge.id;
    return (
      <div
        key={edge.id}
        className="build-gap"
        ref={open || (!menu && selectedEdge === edge.id) ? active : null}
        data-active={open || drop === edge.id || (!menu && selectedEdge === edge.id)}
        data-allowed={allowed}
        onDragOver={(e) => {
          if (allowed && dragging.current && "node" in dragging.current) {
            e.preventDefault();
            setDrop(edge.id);
          }
        }}
        onDrop={(e) => {
          const step = dragging.current;
          if (allowed && step && "node" in step) {
            e.preventDefault();
            apply(moveStep(graph, step, edge), step.node.id);
          }
          setDrop(null);
        }}
      >
        <button
          className="insert-step"

          aria-label={open ? t`Cancel` : t`Add step between ${after} and ${before}`}
          aria-expanded={open}
          onClick={() => showMenu(edge.id)}
        >
          <Plus size={14} />
          <span>{open ? t`Cancel` : t`＋ Add step`}</span>
        </button>
      </div>
    );
  }
  function properties(step: Step) {
    const { node } = step;
    const removable = step.join ? removeChoice(graph, step) : graph;
    const movable = step.incoming.length === 1 && (step.join ?? step).outgoing.length === 1;
    const destinations = movable ? validDestinations(graph, step) : new Set<string>();
    const linked = rules.filter((r) => r.scope.kind === "node" && r.scope.nodeId === node.id);
    return (
      <div className="space-y-2 border-t border-white/10 p-2">
        <label className="block space-y-1">
          <span>{t`Step name`}</span>
          <input
            className={field + " w-full"}
            aria-label={t`Step name`}
            key={node.name}
            defaultValue={node.name}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== node.name) patchNode(node.id, { name });
              else e.target.value = node.name;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </label>
        {node.kind !== "start" && node.kind !== "end" && !step.routes.length && (
          <label className="flex items-center justify-between">
            {t`Step type`}
            <select
              className={field}
              value={node.kind}
              onChange={(event) => {
                const kind = event.target.value as EditorNodeKind;
                const template = makeNode(
                  kind,
                  graph.nodes,
                  node.styleHint?.x ?? 0,
                  node.styleHint?.y ?? 0
                );
                const replacement = {
                  ...template,
                  id: node.id,
                  styleHint: { ...template.styleHint, x: node.styleHint?.x, y: node.styleHint?.y },
                };
                commit(
                  { ...graph, nodes: graph.nodes.map((n) => (n === node ? replacement : n)) },
                  node.id
                );
              }}
            >
              {tiles
                .filter((tile) => tile.kind !== "start" && tile.kind !== "end")
                .map((tile) => (
                  <option key={tile.kind} value={tile.kind}>
                    {tile.label}
                  </option>
                ))}
            </select>
          </label>
        )}
        {node.kind === "round" && (
          <>
            <button
              className={accent}
              onClick={(event) => {
                trigger.current = event.currentTarget;
                setReplace(node.id);
                setMenu(null);
                setSteps(false);
              }}
            >
              <Search size={16} />
              {t`Change round`}
            </button>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!node.forceStop}
                onChange={(e) => patchNode(node.id, { forceStop: e.target.checked })}
              />
              {t`Force stop`}
            </label>
          </>
        )}
        {node.kind === "campfire" && (
          <label>
            {t`Extra pause (ms)`}{" "}
            <input
              className={field + " w-24"}
              type="number"
              min="0"
              value={node.pauseBonusMs ?? 0}
              onChange={(e) =>
                patchNode(node.id, { pauseBonusMs: Math.max(0, Math.floor(+e.target.value)) })
              }
            />
          </label>
        )}
        {linked.map((rule) => (
          <button
            key={rule.id}
            className={accent + " block"}
            onClick={() => automate(node.id, rule.id)}
          >
            ϟ {rule.name}
          </button>
        ))}
        <div className="flex flex-wrap gap-1">
          <button className={button} onClick={() => inspect(node.id)}>{t`Details`}</button>
          <button className={button} onClick={() => automate(node.id)}>{t`＋ Automation`}</button>
          {destinations.size > 0 && (
            <button
              className={button}
              aria-expanded={moving === node.id}
              onClick={() => setMoving(moving === node.id ? null : node.id)}
            >
              <ArrowUpDown size={14} />
              {t`Move`}
            </button>
          )}
          {step.join && removable !== graph && (
            <button className={button + " text-rose-200"} onClick={() => setConfirm(node.id)}>
              <Trash2 size={14} />
              {t`Remove choice`}
            </button>
          )}
          {canRemoveStep(graph, step) && (
            <button
              className={button}
              onClick={() => apply(removeStep(graph, step), null)}
            >{t`Remove step`}</button>
          )}
        </div>
        {moving === node.id && (
          <label className="block">
            {t`Move between`}
            <select
              className={field + " mt-1 w-full"}
              value=""
              onChange={(event) => {
                const edge = graph.edges.find((e) => e.id === event.target.value);
                if (edge) apply(moveStep(graph, step, edge), node.id);
              }}
            >
              <option value="" disabled>{t`Choose a destination`}</option>
              {graph.edges
                .filter((e) => destinations.has(e.id))
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {nodes.get(e.fromNodeId)?.name} → {nodes.get(e.toNodeId)?.name} {e.label}
                  </option>
                ))}
            </select>
          </label>
        )}
        {step.join && removable === graph && (
          <p className="text-zinc-300">{t`This junction is shared or referenced. Review it in Design.`}</p>
        )}
        {confirm === node.id && removable !== graph && (
          <div role="alert" className="space-y-2 rounded-md bg-rose-950/50 p-3 text-rose-100">
            <p>{t`Remove all ${sectionSteps(step).length} steps, including every route and the merge?`}</p>
            <button className={button} onClick={() => setConfirm(null)}>{t`Cancel`}</button>{" "}
            <button
              className={button}
              onClick={() => apply(removable, null)}
            >{t`Remove all`}</button>
          </div>
        )}
      </div>
    );
  }
  function sequence(steps: Step[]): ReactNode {
    const output: ReactNode[] = [];
    const simple = (s: Step) =>
      s.node.kind === "path" &&
      s.incoming.length === 1 &&
      s.outgoing.length === 1 &&
      !s.outgoing[0].gateCost &&
      !s.outgoing[0].label &&
      !rules.some((r) => r.scope.kind === "node" && r.scope.nodeId === s.node.id);
    let expandedUntil = -1;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i],
        { node, outgoing, routes } = step;
      if (i > expandedUntil && simple(step)) {
        let end = i;
        while (end + 1 < steps.length && simple(steps[end + 1])) end++;
        if (end > i) {
          const run = steps.slice(i, end + 1);
          const containsSelection = run.some(
            (s) => s.node.id === selected || s.outgoing[0].id === selectedEdge
          );
          const open = expanded.has(node.id) || containsSelection;
          output.push(
            <button
              key={"group-" + node.id}
              className={"path-run " + button + " w-full text-left"}
              aria-expanded={open}
              onClick={() => {
                const next = new Set(expanded);
                if (open) {
                  next.delete(node.id);
                  if (containsSelection) commit(graph, null);
                } else next.add(node.id);
                setExpanded(next);
              }}
            >
              {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}{" "}
              <Footprints size={16} /> {t`Path`} × {run.length}
            </button>
          );
          if (!open) {
            output.push(slot(steps[end].outgoing[0]));
            i = end;
            continue;
          }
          expandedUntil = end;
        }
      }
      const picked = node.id === selected;
      const movable = step.incoming.length === 1 && (step.join ?? step).outgoing.length === 1;
      const closed = collapsed.has(node.id);
      const Icon = step.join ? GitFork : step.incoming.length > 1 ? GitMerge : icons[node.kind];
      const title = node.kind === "round" ? node.roundRef?.name || node.name : node.name;
      const color = step.join
        ? "#c4b5fd"
        : step.incoming.length > 1
          ? "#67e8f9"
          : node.kind === "path"
            ? "#afbed5"
            : getNodeDisplayColor(node);
      output.push(
        <div key={node.id}>
          <div
            ref={picked && !menu ? active : null}
            className={
              "step-card rounded-lg border " +
              (picked ? "border-cyan-400/60 bg-cyan-400/10" : "border-white/10 bg-white/5")
            }
          >
            <div className="flex items-center gap-1 px-2">
              {movable && (
                <span
                  className="cursor-grab px-1 py-2 text-zinc-400"
                  draggable
                  title={t`Drag to Add step`}
                  onDragStart={(e) => {
                    dragging.current = step;
                    setTargets(validDestinations(graph, step));
                    e.dataTransfer.setData("text/plain", node.id);
                  }}
                  onDragEnd={() => {
                    dragging.current = null;
                    setTargets(null);
                    setDrop(null);
                  }}
                >
                  <GripVertical size={17} />
                </span>
              )}
              <button
                className="step-name"
                title={title}
                aria-pressed={picked}
                onClick={() => {
                  setMenu(null);
                  setReplace(null);
                  select(node.id);
                }}
              >
                <span className="step-icon" style={{ color }}>
                  <Icon size={16} />
                </span>
                <span className="truncate">{title}</span>
              </button>
              {rules.some(
                (rule) => rule.scope.kind === "node" && rule.scope.nodeId === node.id
              ) && (
                <span className="text-amber-300" title={t`Automations`}>
                  ϟ
                </span>
              )}
              {title !== labels.get(node.kind) && !step.join && step.incoming.length < 2 && (
                <span className="max-w-[35%] truncate text-xs text-slate-400">
                  {node.roundRef?.author || labels.get(node.kind)}
                </span>
              )}
              {!!routes.length && (
                <button
                  className={accent}
                  aria-label={t`Routes at ${title}`}
                  aria-expanded={!closed}
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (closed) next.delete(node.id);
                    else next.add(node.id);
                    setCollapsed(next);
                  }}
                >
                  {closed ? <ChevronRight size={16} /> : <ChevronDown size={16} />} {routes.length}
                </button>
              )}
            </div>
            {picked && !menu && properties(step)}
          </div>
          {!!routes.length && outgoing.every((e) => (e.gateCost ?? 0) > 0) && (
            <p className="my-1 text-amber-300">{t`Leave one route free for players without coins.`}</p>
          )}
          {!closed &&
            routes.map((route, index) => {
              const edge = outgoing[index];
              return (
                <div
                  key={edge.id}
                  data-route={index % 2}
                  className={
                    "build-route my-2 ml-2 border-l-2 pl-3 " +
                    (selectedEdge === edge.id || drop === edge.id
                      ? "border-cyan-300"
                      : "border-cyan-300/25")
                  }
                >
                  <div
                    className="route-controls flex items-end gap-1.5"

                    onDragOver={(e) => {
                      const from = dragging.current;
                      if (from && "fromNodeId" in from && from.fromNodeId === node.id) {
                        e.preventDefault();
                        setDrop(edge.id);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = dragging.current;
                      if (from && "fromNodeId" in from)
                        apply(swapRoutes(graph, from, edge), node.id);
                      setDrop(null);
                    }}
                  >
                    <span
                      className="cursor-grab"
                      draggable
                      title={t`Drag to swap routes`}
                      onDragStart={(e) => {
                        dragging.current = edge;
                        e.dataTransfer.setData("text/plain", edge.id);
                      }}
                      onDragEnd={() => {
                        dragging.current = null;
                        setTargets(null);
                        setDrop(null);
                      }}
                    >
                      <GripVertical size={17} />
                    </span>
                    <label className="min-w-0 flex-1">
                      {t`Route ${index + 1}`}
                      <input
                        className={field + " w-full"}
                        aria-label={t`Route label`}
                        placeholder={t`Route label`}
                        value={edge.label ?? ""}
                        onChange={(e) => patchEdge(edge.id, { label: e.target.value || undefined })}
                      />
                    </label>
                    <label className="w-20">
                      {t`Gate cost`}
                      <input
                        className={field + " w-full"}
                        aria-label={t`Gate cost`}
                        type="number"
                        min="0"
                        value={edge.gateCost ?? 0}
                        onChange={(e) =>
                          patchEdge(edge.id, { gateCost: Math.max(0, Math.floor(+e.target.value)) })
                        }
                      />
                    </label>
                    <button
                      className={button}
                      aria-label={t`Swap route ${index + 1} with ${index === 0 ? 2 : index}`}
                      onClick={() =>
                        apply(
                          swapRoutes(graph, edge, outgoing[index === 0 ? 1 : index - 1]),
                          node.id
                        )
                      }
                    >
                      {index === 0 ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
                    </button>
                  </div>
                  {slot(edge)}
                  {sequence(route)}
                </div>
              );
            })}
          {outgoing.length === 1 && slot(outgoing[0])}
        </div>
      );
    }
    return output;
  }
  const last = rows?.at(-1);
  const selectedExit = selected ? graph.edges.filter((e) => e.fromNodeId === selected) : [];
  const selectedRoad = graph.edges.find((e) => e.id === selectedEdge);
  const destinations = selectedRoad
    ? [selectedRoad]
    : selectedExit.length
      ? selectedExit
      : (last?.incoming ?? []);
  const append = destinations.length === 1 ? destinations[0] : null;
  const edge = graph.edges.find((e) => e.id === menu);
  const replacing = replace ? nodes.get(replace) : undefined;
  const items = [
    { kind: "choice" as const, label: t`Add choice` },
    ...tiles.filter((tile) => tile.kind !== "start" && tile.kind !== "end"),
  ];
  const destination = edge
    ? [edge.label, display(edge.fromNodeId) + " → " + display(edge.toNodeId)]
        .filter(Boolean)
        .join(" · ")
    : replacing?.name;

  return (
    <aside className="build-outline flex h-full w-[34%] min-w-80 max-w-md flex-col border-r border-white/10 bg-zinc-950/85 text-xs text-zinc-300">
      <div className="space-y-2 border-b border-white/10 p-4">
        <div className="flex items-center justify-between gap-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Route size={19} className="text-cyan-300" />
            {t`Route outline`}
          </h2>
          {rows &&
            (edge || replacing ? (
              <button className="build-add" onClick={close}>{t`Done`}</button>
            ) : append ? (
              <button className="build-add" onClick={() => showMenu(append.id)}>
                <Plus size={16} />
                {rounds.length ? t`Add round` : t`Add step`}
              </button>
            ) : (
              <select
                aria-label={t`Choose a destination`}
                className={field + " max-w-[50%]"}
                value=""
                onChange={(event) => showMenu(event.target.value)}
              >
                <option disabled value="">{t`Choose a destination`}</option>
                {destinations.map((road, i) => (
                  <option key={road.id} value={road.id}>
                    {road.label || t`Route ${i + 1}`} · {display(road.fromNodeId)} →{" "}
                    {display(road.toNodeId)}
                  </option>
                ))}
              </select>
            ))}
        </div>
        {rows && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={arrange}
              onChange={(e) => onArrange(e.target.checked)}
            />
            {t`Auto-arrange when adding or moving steps`}
          </label>
        )}
      </div>
      {(edge || replacing) && (
        <div role="dialog" aria-label={destination} className="round-panel">
          <div className="flex items-center gap-2">
            <div
              role="status"
              title={destination}
              className="min-w-0 flex-1 truncate font-medium text-cyan-200"
            >
              {destination}
            </div>
          </div>
          {edge && (
            <div className="round-modes">
              <button aria-pressed={!steps} onClick={() => setSteps(false)}>
                <Clapperboard size={15} />
                {t`Rounds`}
              </button>
              <button aria-pressed={steps} onClick={() => setSteps(true)}>
                <GitFork size={15} />
                {t`Other steps`}
              </button>
            </div>
          )}
          {steps && edge ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                {items.map((item) => (
                  <button
                    key={item.kind}
                    className={"step-option " + (item.kind === "choice" ? accent : button)}
                    onClick={() => add(edge, item.kind)}
                  >
                    {item.kind === "choice" ? <GitFork size={16} /> : <StepIcon kind={item.kind} />}
                    {item.label}
                    {item.kind === "path" ? " × " + (count || 1) : ""}
                  </button>
                ))}
              </div>

              <label className="flex items-center justify-between">
                {t`Path length`}
                <input
                  type="number"
                  min={1}
                  max={100}
                  className={field + " w-20"}
                  value={count}
                  onBlur={() => {
                    if (!count) setCount(1);
                  }}
                  onChange={(e) =>
                    setCount(
                      e.target.value === ""
                        ? ""
                        : Math.min(100, Math.max(1, Math.floor(+e.target.value)))
                    )
                  }
                />
              </label>
            </div>
          ) : (
            <RoundSearch
              rounds={rounds}
              focusKey={edge?.id ?? replace ?? undefined}
              selectedId={replacing?.roundRef?.idHint}
              onPick={(round) => {
                if (edge) add(edge, "round", round);
                else if (replacing) {
                  const ref = toPortableRoundRef(round);
                  patchNode(replacing.id, {
                    name: replacing.name === replacing.roundRef?.name ? round.name : replacing.name,
                    roundRef: ref,
                    roundPlaylistRefs: [ref, ...(replacing.roundPlaylistRefs?.slice(1) ?? [])],
                  });
                  close();
                }
              }}
            />
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {rows ? (
          sequence(rows)
        ) : (
          <>
            <p className="mb-3 leading-relaxed">{t`This map has separate endings, loops or unconnected steps. Edit its roads in Design.`}</p>
            {graph.nodes.map((n) => (
              <button
                key={n.id}
                ref={(element) => {
                  if (n.id === selected) element?.scrollIntoView?.({ block: "nearest" });
                }}
                className={(n.id === selected ? accent : button) + " mb-1 w-full text-left"}
                onClick={() => select(n.id)}
              >
                {n.name}
              </button>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
