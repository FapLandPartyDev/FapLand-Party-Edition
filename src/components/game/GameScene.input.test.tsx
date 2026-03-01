import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { flushSync } from "react-dom";
import { ControllerProvider, useControllerSurface } from "../../controller";
import { createInitialGameState } from "../../game/engine";
import type { GameConfig, GameState } from "../../game/types";
import { GameScene } from "./GameScene";
import { buildPixiLayoutKey } from "./gameSceneLayoutKey";

type PixiDisplayObject = {
  cursor?: string;
  eventHandlers?: Record<string, Array<() => void>>;
  children?: PixiDisplayObject[];
  text?: string;
};

const {
  mockedUseGameAnimation,
  pixiDisplayObjects,
  pointerTapHandlers,
  rafCallbacks,
  inventoryDockButtonProps,
  handyMock,
  roundVideoOverlayProps,
  pixiRenderCalls,
} = vi.hoisted(() => ({
  pixiRenderCalls: { count: 0 },
  roundVideoOverlayProps: [] as Array<Record<string, unknown>>,
  mockedUseGameAnimation: vi.fn(),
  pixiDisplayObjects: [] as PixiDisplayObject[],
  pointerTapHandlers: [] as Array<() => void>,
  rafCallbacks: [] as FrameRequestCallback[],
  inventoryDockButtonProps: [] as Array<Record<string, unknown>>,
  handyMock: {
    connected: false,
    manuallyStopped: false,
    offsetMs: 0,
    toggleManualStop: vi.fn(),
    forceStop: vi.fn(),
    adjustOffset: vi.fn(async (deltaMs: number) => deltaMs),
    resetOffset: vi.fn(async () => undefined),
  },
}));

vi.mock("../../hooks/useSfwMode", () => ({
  useSfwMode: () => false,
}));

vi.mock("pixi.js", () => {
  class DisplayObject {
    x = 0;
    y = 0;
    width = 120;
    height = 32;
    visible = true;
    alpha = 1;
    rotation = 0;
    interactive = false;
    interactiveChildren = true;
    eventMode = "auto";
    cursor = "";
    children: PixiDisplayObject[] = [];
    text = "";
    style: Record<string, unknown> = {};
    eventHandlers: Record<string, Array<() => void>> = {};
    scale = {
      x: 1,
      y: 1,
      set: vi.fn((x: number, y?: number) => {
        this.scale.x = x;
        this.scale.y = y ?? x;
      }),
    };
    anchor = {
      x: 0,
      y: 0,
      set: vi.fn((x: number, y?: number) => {
        this.anchor.x = x;
        this.anchor.y = y ?? x;
      }),
    };
    pivot = {
      x: 0,
      y: 0,
      set: vi.fn((x: number, y?: number) => {
        this.pivot.x = x;
        this.pivot.y = y ?? x;
      }),
    };
    position = {
      x: 0,
      y: 0,
      set: vi.fn((x: number, y?: number) => {
        this.position.x = x;
        this.position.y = y ?? x;
      }),
    };

    constructor(options?: { text?: string; style?: Record<string, unknown> }) {
      if (options?.text) this.text = options.text;
      if (options?.style) this.style = options.style;
      const proxy: this = new Proxy(this, {
        get: (target, prop, receiver) => {
          if (prop in target) return Reflect.get(target, prop, receiver);
          const fn = vi.fn(() => proxy);
          Reflect.set(target, prop, fn);
          return fn;
        },
      });
      return proxy;
    }

    addChild(...children: PixiDisplayObject[]) {
      this.children.push(...children);
      return children[0] ?? null;
    }

    removeChild(...children: PixiDisplayObject[]) {
      this.children = this.children.filter((child) => !children.includes(child));
      return children[0] ?? null;
    }

    removeChildren() {
      this.children = [];
      return [];
    }

    destroy() {}

    on(eventName: string, handler?: () => void) {
      if (handler) {
        const handlers = this.eventHandlers[eventName] ?? [];
        handlers.push(handler);
        this.eventHandlers[eventName] = handlers;
        if (eventName === "pointertap") {
          pointerTapHandlers.push(handler);
        }
      }
      return this;
    }
  }

  class Application {
    canvas = document.createElement("canvas");
    stage = new DisplayObject();
    renderer = { resize: vi.fn() };
    ticker = { add: vi.fn(), remove: vi.fn() };

    async init() {}

    render() {
      pixiRenderCalls.count += 1;
    }

    destroy() {}
  }

  class Graphics extends DisplayObject {}
  class Container extends DisplayObject {}
  class Text extends DisplayObject {}
  class TrackedContainer extends Container {
    constructor() {
      super();
      pixiDisplayObjects.push(this);
    }
  }
  class TrackedGraphics extends Graphics {
    constructor() {
      super();
      pixiDisplayObjects.push(this);
    }
  }
  class TrackedText extends Text {
    constructor() {
      super();
      pixiDisplayObjects.push(this);
    }
  }
  class Rectangle {
    constructor(
      public x: number,
      public y: number,
      public width: number,
      public height: number
    ) {}
  }
  class TextStyle {
    constructor(public options: Record<string, unknown>) {}
  }

  pixiDisplayObjects.length = 0;
  pointerTapHandlers.length = 0;

  return {
    Application,
    Container: TrackedContainer,
    Graphics: TrackedGraphics,
    Rectangle,
    Text: TrackedText,
    TextStyle,
  };
});

vi.mock("../../game/useGameAnimation", () => ({
  DICE_RESULT_REVEAL_DURATION: 0.4,
  DICE_ROLL_DURATION: 0.8,
  LANDING_DURATION: 0.3,
  PERK_REVEAL_DURATION: 0.3,
  STEP_DURATION: 0.25,
  useGameAnimation: mockedUseGameAnimation,
}));

vi.mock("../../contexts/HandyContext", () => ({
  useHandy: () => handyMock,
}));

vi.mock("../../services/trpc", () => ({
  trpc: {
    store: {
      get: {
        query: vi.fn(async () => false),
      },
    },
  },
}));

vi.mock("../../utils/audio", () => ({
  playRoundRewardSound: vi.fn(),
  playRoundRewardTickSound: vi.fn(),
}));

vi.mock("./RoundVideoOverlay", () => ({
  RoundVideoOverlay: (props: Record<string, unknown>) => {
    roundVideoOverlayProps.push(props);
    return null;
  },
}));

vi.mock("./RoundStartTransition", () => ({
  RoundStartTransition: () => null,
}));

vi.mock("./InventoryDockButton", () => ({
  InventoryDockButton: (props: Record<string, unknown>) => {
    inventoryDockButtonProps.push(props);
    return null;
  },
}));

vi.mock("./PerkInventoryPanel", () => ({
  PerkInventoryPanel: () => null,
}));

vi.mock("./ControllerHints", () => ({
  default: () => null,
}));

function makeConfig(): GameConfig {
  return {
    board: [
      { id: "start", name: "Start", kind: "start" },
      { id: "path-1", name: "Path 1", kind: "path" },
    ],
    runtimeGraph: {
      startNodeId: "start",
      pathChoiceTimeoutMs: 6000,
      edges: [{ id: "edge-1", fromNodeId: "start", toNodeId: "path-1", gateCost: 0, weight: 1 }],
      edgesById: {
        "edge-1": { id: "edge-1", fromNodeId: "start", toNodeId: "path-1", gateCost: 0, weight: 1 },
      },
      outgoingEdgeIdsByNodeId: {
        start: ["edge-1"],
      },
      randomRoundPoolsById: {},
      nodeIndexById: {
        start: 0,
        "path-1": 1,
      },
    },
    dice: { min: 1, max: 6 },
    perkSelection: {
      optionsPerPick: 3,
      triggerChancePerCompletedRound: 0.35,
    },
    perkPool: {
      enabledPerkIds: ["loaded-dice", "shield", "steady-steps"],
      enabledAntiPerkIds: [],
    },
    probabilityScaling: {
      initialIntermediaryProbability: 0,
      initialAntiPerkProbability: 0,
      intermediaryIncreasePerRound: 0.02,
      antiPerkIncreasePerRound: 0.015,
      maxIntermediaryProbability: 1,
      maxAntiPerkProbability: 0.75,
    },
    singlePlayer: {
      totalIndices: 1,
      safePointIndices: [],
      normalRoundIdsByIndex: {},
      cumRoundIds: [],
    },
    economy: {
      startingMoney: 200,
      moneyPerCompletedRound: 50,
      startingScore: 0,
      scorePerCompletedRound: 100,
      scorePerIntermediary: 30,
      scorePerActiveAntiPerk: 25,
      scorePerCumRoundSuccess: 420,
    },
    roundStartDelayMs: 2000,
  };
}

function withPendingPerkSelection(
  base: GameState,
  options: Array<{ id: string; name: string; cost: number }>
): GameState {
  return {
    ...base,
    pendingPerkSelection: {
      playerId: base.players[0]!.id,
      fromFieldId: "perk-1",
      options: options.map((option) => ({
        id: option.id,
        name: option.name,
        description: option.name,
        iconKey: "loadedDice",
        cost: option.cost,
        kind: "perk",
        target: "self",
        application: "persistent",
        effects: [],
      })),
    },
  };
}

function withAntiPerk(base: GameState, perkId: "milker" | "jackhammer" | "no-rest"): GameState {
  return {
    ...base,
    players: base.players.map((player, index) =>
      index === base.currentPlayerIndex
        ? {
            ...player,
            antiPerks: [...player.antiPerks, perkId],
          }
        : player
    ),
  };
}

function getPerkOverlayPointerTapHandlers(): Array<() => void> {
  return pointerTapHandlers.slice(-5);
}

function flushAnimationFrames() {
  const callbacks = [...rafCallbacks];
  rafCallbacks.length = 0;
  for (const callback of callbacks) {
    callback(16);
  }
}

describe("GameScene keyboard perk selection", () => {
  const handleRoll = vi.fn();
  const handleStartQueuedRound = vi.fn();
  const handleCompleteRound = vi.fn();
  const handleSelectPathEdge = vi.fn();
  const handleSelectPerk = vi.fn();
  const handleSkipPerk = vi.fn();
  const handleApplyInventoryItemToSelf = vi.fn();
  const handleConsumeInventoryItem = vi.fn();
  const handleApplyExternalPerk = vi.fn();
  const handleAdjustPlayerMoney = vi.fn();
  const handleUseRoundControl = vi.fn();
  const handleConsumeAntiPerkById = vi.fn();
  const tickAnim = vi.fn(() => ({ kind: "idle" as const }));

  let currentState: GameState;

  beforeEach(() => {
    cleanup();
    pixiDisplayObjects.length = 0;
    pointerTapHandlers.length = 0;
    rafCallbacks.length = 0;
    handyMock.connected = false;
    handyMock.manuallyStopped = false;
    handyMock.offsetMs = 0;
    handyMock.toggleManualStop.mockReset();
    handyMock.forceStop.mockReset();
    handyMock.adjustOffset.mockReset();
    handyMock.adjustOffset.mockImplementation(async (deltaMs: number) => deltaMs);
    handyMock.resetOffset.mockReset();
    handyMock.resetOffset.mockImplementation(async () => undefined);
    mockedUseGameAnimation.mockImplementation(() => ({
      state: currentState,
      stateRef: {
        get current() {
          return currentState;
        },
      },
      animPhase: { kind: "idle" as const },
      getAnimPhase: () => ({ kind: "idle" as const }),
      subscribeAnimPhase: () => () => undefined,
      nextAutoRollInSec: null,
      nextAutoRollInSecRef: { current: null },
      pathChoiceRemainingMs: null,
      handleRoll,
      handleStartQueuedRound,
      handleCompleteRound,
      handleSelectPathEdge,
      handleSelectPerk,
      handleSkipPerk,
      handleApplyInventoryItemToSelf,
      handleConsumeInventoryItem,
      handleApplyExternalPerk,
      handleAdjustPlayerMoney,
      handleUseRoundControl,
      handleConsumeAntiPerkById,
      tickAnim,
    }));

    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    );

    let frameId = 0;
    const callbacks = new Map<number, FrameRequestCallback>();
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        const nextId = ++frameId;
        callbacks.set(nextId, callback);
        rafCallbacks.push(callback);
        return nextId;
      })
    );
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn((id: number) => {
        callbacks.delete(id);
      })
    );

    Object.defineProperty(window.navigator, "getGamepads", {
      configurable: true,
      value: vi.fn(() => []),
    });

    handleRoll.mockReset();
    handleStartQueuedRound.mockReset();
    handleCompleteRound.mockReset();
    handleSelectPathEdge.mockReset();
    handleSelectPerk.mockReset();
    handleSkipPerk.mockReset();
    handleApplyInventoryItemToSelf.mockReset();
    handleConsumeInventoryItem.mockReset();
    handleApplyExternalPerk.mockReset();
    handleAdjustPlayerMoney.mockReset();
    handleUseRoundControl.mockReset();
    handleConsumeAntiPerkById.mockReset();
    tickAnim.mockClear();
    inventoryDockButtonProps.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup();
  });

  async function renderScene(onReady?: () => void) {
    const initialState = createInitialGameState(makeConfig());
    currentState ??= initialState;
    const view = render(
      <ControllerProvider>
        <GameScene
          initialState={initialState}
          sessionStartedAtMs={Date.now()}
          installedRounds={[]}
          onGiveUp={vi.fn()}
          intermediaryLoadingPrompt="Loading"
          intermediaryLoadingDurationSec={5}
          intermediaryReturnPauseSec={4}
          onApplyPerkDirectlyChange={vi.fn()}
          onReady={onReady}
        />
      </ControllerProvider>
    );
    await Promise.resolve();
    flushAnimationFrames();
    return view;
  }

  it("reports readiness after Pixi renders its first complete frame", async () => {
    const onReady = vi.fn();

    await renderScene(onReady);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("resets perk selection to the first option when a new prompt opens", async () => {
    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "loaded-dice", name: "Loaded Dice", cost: 10 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    const view = await renderScene();

    fireEvent.keyDown(window, { key: "ArrowDown" });

    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "steady-steps", name: "Steady Steps", cost: 15 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    view.rerender(
      <ControllerProvider>
        <GameScene
          initialState={createInitialGameState(makeConfig())}
          sessionStartedAtMs={Date.now()}
          installedRounds={[]}
          onGiveUp={vi.fn()}
          intermediaryLoadingPrompt="Loading"
          intermediaryLoadingDurationSec={5}
          intermediaryReturnPauseSec={4}
          onApplyPerkDirectlyChange={vi.fn()}
        />
      </ControllerProvider>
    );
    await Promise.resolve();
    flushAnimationFrames();

    fireEvent.keyDown(window, { key: " " });

    expect(handleSkipPerk).not.toHaveBeenCalled();
    expect(handleSelectPerk).toHaveBeenCalledTimes(1);
    expect(handleSelectPerk).toHaveBeenCalledWith("steady-steps", { applyDirectly: false });
  });

  it("handles space as a single perk selection action", async () => {
    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "loaded-dice", name: "Loaded Dice", cost: 10 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    await renderScene();

    fireEvent.keyDown(window, { key: " " });

    expect(handleSelectPerk).toHaveBeenCalledTimes(1);
    expect(handleSelectPerk).toHaveBeenCalledWith("loaded-dice", { applyDirectly: false });
    expect(handleRoll).not.toHaveBeenCalled();
  });

  it("adjusts the global TheHandy offset with physical bracket hotkeys", async () => {
    handyMock.offsetMs = 10;
    await renderScene();

    fireEvent.keyDown(window, { code: "BracketLeft" });
    fireEvent.keyDown(window, { code: "BracketRight" });
    fireEvent.keyDown(window, { code: "BracketLeft", shiftKey: true });
    fireEvent.keyDown(window, { code: "BracketRight", shiftKey: true });
    fireEvent.keyDown(window, { code: "Backslash" });

    expect(handyMock.adjustOffset).toHaveBeenNthCalledWith(1, -25);
    expect(handyMock.adjustOffset).toHaveBeenNthCalledWith(2, 25);
    expect(handyMock.adjustOffset).toHaveBeenNthCalledWith(3, -1);
    expect(handyMock.adjustOffset).toHaveBeenNthCalledWith(4, 1);
    expect(handyMock.resetOffset).toHaveBeenCalledTimes(1);
  });

  it("does not trigger TheHandy offset hotkeys while typing in an input", async () => {
    await renderScene();

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    fireEvent.keyDown(input, { code: "BracketLeft" });
    fireEvent.keyDown(input, { code: "BracketRight", shiftKey: true });
    fireEvent.keyDown(input, { code: "Backslash" });

    expect(handyMock.adjustOffset).not.toHaveBeenCalled();
    expect(handyMock.resetOffset).not.toHaveBeenCalled();

    input.remove();
  });

  it("selects an affordable perk via pointer tap", async () => {
    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "loaded-dice", name: "Loaded Dice", cost: 10 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    await renderScene();

    const tapHandler = getPerkOverlayPointerTapHandlers()[0];
    expect(tapHandler).toBeDefined();

    tapHandler?.();

    expect(handleSelectPerk).toHaveBeenCalledTimes(1);
    expect(handleSelectPerk).toHaveBeenCalledWith("loaded-dice", { applyDirectly: false });
  });

  it("does not select an unaffordable perk via pointer tap", async () => {
    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "loaded-dice", name: "Loaded Dice", cost: 999 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    await renderScene();

    const tapHandler = getPerkOverlayPointerTapHandlers()[0];
    expect(tapHandler).toBeDefined();

    tapHandler?.();

    expect(handleSelectPerk).not.toHaveBeenCalled();
  });

  it("skips perk selection via pointer tap", async () => {
    currentState = withPendingPerkSelection(createInitialGameState(makeConfig()), [
      { id: "loaded-dice", name: "Loaded Dice", cost: 10 },
      { id: "shield", name: "Shield", cost: 20 },
    ]);

    await renderScene();

    const overlayHandlers = getPerkOverlayPointerTapHandlers();
    const tapHandler = overlayHandlers[4] ?? overlayHandlers[3];
    expect(tapHandler).toBeDefined();

    tapHandler?.();

    expect(handleSkipPerk).toHaveBeenCalledTimes(1);
  });

  it("moves the inventory dock away from the anti-perk prompt during board sequences", async () => {
    currentState = withAntiPerk(createInitialGameState(makeConfig()), "milker");

    await renderScene();

    const inventoryProps = inventoryDockButtonProps.at(-1);
    expect(inventoryProps).toBeDefined();
    expect(inventoryProps?.position).toBe("video-view");
  });

  function optionsHeading() {
    return screen.queryByRole("heading", { name: "Options" });
  }

  it("opens Options with Escape and closes it with a second Escape", async () => {
    await renderScene();
    expect(optionsHeading()).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(optionsHeading()).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(optionsHeading()).toBeNull();
  });

  it("cancels the Give Up confirmation with Escape before closing Options", async () => {
    await renderScene();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Give Up" }));
    expect(screen.getByText("Abandon this run?")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Abandon this run?")).toBeNull();
    expect(optionsHeading()).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(optionsHeading()).toBeNull();
  });

  it("opens Options when the controller handles Escape before the scene's own key listener", async () => {
    const view = await renderScene();

    // Browsers flush React's sync updates between window listeners. Reproduce the live
    // order [ControllerProvider, flush, GameScene]: add a flushing listener after the
    // controller's, then force GameScene to re-register its keydown listener last.
    const flushBetweenListeners = () => flushSync(() => undefined);
    window.addEventListener("keydown", flushBetweenListeners);
    try {
      handyMock.adjustOffset = vi.fn(async (deltaMs: number) => deltaMs);
      view.rerender(
        <ControllerProvider>
          <GameScene
            initialState={createInitialGameState(makeConfig())}
            sessionStartedAtMs={Date.now()}
            installedRounds={[]}
            onGiveUp={vi.fn()}
            intermediaryLoadingPrompt="Loading"
            intermediaryLoadingDurationSec={5}
            intermediaryReturnPauseSec={4}
            onApplyPerkDirectlyChange={vi.fn()}
          />
        </ControllerProvider>
      );

      // Dispatch outside act() so React does not batch the whole event like a test would.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(optionsHeading()).not.toBeNull();
    } finally {
      window.removeEventListener("keydown", flushBetweenListeners);
    }
  });

  it("keeps input in the Options dialog above a higher-priority round video surface", async () => {
    const videoOnBack = vi.fn(() => true);
    function FakeRoundVideoSurface() {
      // Mirrors RoundVideoOverlay: priority 90, Back re-opens Options.
      useControllerSurface({
        id: "round-video-overlay",
        priority: 90,
        initialFocusId: "fake-video-control",
        onBack: videoOnBack,
      });
      return (
        <button type="button" data-controller-focus-id="fake-video-control">
          video control
        </button>
      );
    }
    currentState = createInitialGameState(makeConfig());
    const opener = document.createElement("button");
    opener.textContent = "opener";
    document.body.appendChild(opener);
    try {
      render(
        <ControllerProvider>
          <FakeRoundVideoSurface />
          <GameScene
            initialState={createInitialGameState(makeConfig())}
            sessionStartedAtMs={Date.now()}
            installedRounds={[]}
            onGiveUp={vi.fn()}
            intermediaryLoadingPrompt="Loading"
            intermediaryLoadingDurationSec={5}
            intermediaryReturnPauseSec={4}
            onApplyPerkDirectlyChange={vi.fn()}
          />
        </ControllerProvider>
      );
      await Promise.resolve();
      flushAnimationFrames();

      // Keyboard-focused opener (only those get focus back on close), Options via Escape.
      fireEvent.keyDown(document.body, { key: "Tab" }); // keyboard modality → :focus-visible
      opener.focus();
      fireEvent.keyDown(window, { key: "Escape" });
      const dialog = screen.getByRole("dialog", { name: "Options" });
      expect(dialog.contains(document.activeElement)).toBe(true);

      // Focus pulled outside (e.g. by the video overlay) is moved back into the dialog.
      screen.getByText("video control").focus();
      expect(dialog.contains(document.activeElement)).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: "Give Up" }));
      expect(screen.getByText("Abandon this run?")).toBeTruthy();

      // Esc dismisses the confirmation first, then Options; the video surface never sees it.
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByText("Abandon this run?")).toBeNull();
      expect(optionsHeading()).not.toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(optionsHeading()).toBeNull();
      expect(videoOnBack).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(opener);
    } finally {
      opener.remove();
    }
  });

  it("scopes focus to the Give Up confirmation and restores it to Give Up on cancel", async () => {
    await renderScene();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Give Up" }));
    const confirmation = screen.getByRole("alertdialog");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);

    // Focus that escapes to other Options controls is pulled back into the confirmation.
    // The rest of Options is inert (and hidden from assistive tech) behind the confirmation.
    const perkInventory = screen.getByRole("button", { name: "Perk Inventory", hidden: true });
    expect(perkInventory.closest("[inert]")).not.toBeNull();
    perkInventory.focus();
    expect(confirmation.contains(document.activeElement)).toBe(true);
    expect(confirmation.getAttribute("aria-describedby")).toBe("game-options-give-up-description");

    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Give Up" }));
  });

  it("ignores gameplay hotkeys while Options is open", async () => {
    await renderScene();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { code: "BracketLeft" });
    fireEvent.keyDown(window, { key: "c" });

    expect(handyMock.adjustOffset).not.toHaveBeenCalled();
    expect(screen.queryByText("Self-Reported Finish")).toBeNull();
  });

  function renderedTexts(): string[] {
    const texts = new Set<string>();
    const visit = (node: PixiDisplayObject) => {
      if (node.text) texts.add(node.text);
      node.children?.forEach(visit);
    };
    pixiDisplayObjects.forEach(visit);
    return [...texts];
  }

  it("moves focus between Roll Dice and Play with Left/Right and activates it with Space", async () => {
    const base = createInitialGameState(makeConfig());
    currentState = {
      ...base,
      queuedRound: {
        fieldId: "path-1",
        nodeId: "path-1",
        roundId: "round-1",
        roundName: "Round 1",
        skippable: true,
        selectionKind: "fixed",
        poolId: null,
        phaseKind: "normal",
        campaignIndex: null,
      },
    };
    await renderScene();
    flushAnimationFrames();

    // Default: Roll Dice is the focused dock action and owns the key hint.
    expect(renderedTexts()).toContain("ROLL DICE (SPACE)");
    expect(renderedTexts()).toContain("PLAY (Q/E)");

    fireEvent.keyDown(window, { key: " " });
    expect(handleRoll).toHaveBeenCalledTimes(1);
    expect(handleStartQueuedRound).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    flushAnimationFrames();
    expect(renderedTexts()).toContain("PLAY (SPACE)");
    expect(renderedTexts()).toContain("ROLL DICE (Q/E)");

    fireEvent.keyDown(window, { key: " " });
    expect(handleStartQueuedRound).toHaveBeenCalledTimes(1);
    expect(handleRoll).toHaveBeenCalledTimes(1);

    // Left / Right are directional: Right again keeps Play, Left selects Roll Dice.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: " " });
    expect(handleStartQueuedRound).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: " " });
    expect(handleRoll).toHaveBeenCalledTimes(2);

    // Q / E (LB / RB) toggle.
    fireEvent.keyDown(window, { key: "q" });
    fireEvent.keyDown(window, { key: " " });
    expect(handleStartQueuedRound).toHaveBeenCalledTimes(3);
  });

  it("moves activation off a focused DOM control when switching the dock action", async () => {
    const base = createInitialGameState(makeConfig());
    currentState = {
      ...base,
      queuedRound: {
        fieldId: "path-1",
        nodeId: "path-1",
        roundId: "round-1",
        roundName: "Round 1",
        skippable: true,
        selectionKind: "fixed",
        poolId: null,
        phaseKind: "normal",
        campaignIndex: null,
      },
    };
    await renderScene();
    flushAnimationFrames();

    screen.getByRole("button", { name: "Cum (C)" }).focus();
    fireEvent.keyDown(window, { key: "e" });
    flushAnimationFrames();
    expect(renderedTexts()).toContain("PLAY (SPACE)");

    // Space now triggers the selected dock action, not the previously focused Cum button.
    fireEvent.keyDown(window, { key: " " });
    expect(handleStartQueuedRound).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Self-Reported Finish")).toBeNull();
  });

  it("lets Space activate a keyboard-focused DOM button instead of rolling", async () => {
    currentState = createInitialGameState(makeConfig());
    await renderScene();
    flushAnimationFrames();
    expect(renderedTexts()).toContain("ROLL DICE (SPACE)");

    // Tab to Options: it now owns Space, and the dock drops its shortcut hint.
    fireEvent.keyDown(document.body, { key: "Tab" }); // keyboard modality → :focus-visible
    screen.getByRole("button", { name: "Options" }).focus();
    flushAnimationFrames();
    expect(renderedTexts()).toContain("ROLL DICE");
    expect(renderedTexts()).not.toContain("ROLL DICE (SPACE)");

    fireEvent.keyDown(window, { key: " " });
    expect(handleRoll).not.toHaveBeenCalled();
    expect(optionsHeading()).not.toBeNull();
  });

  it("lets the board own keyboard C even with TheHandy connected", async () => {
    currentState = createInitialGameState(makeConfig());
    handyMock.connected = true;
    await renderScene();

    fireEvent.keyDown(window, { key: "c" });

    expect(handyMock.toggleManualStop).not.toHaveBeenCalled();
    expect(screen.getByText("Self-Reported Finish")).toBeTruthy();
  });

  function activeRoundState(phaseKind: "normal" | "cum" | "cumPoint"): GameState {
    return {
      ...createInitialGameState(makeConfig()),
      activeRound: {
        fieldId: "path-1",
        nodeId: "path-1",
        roundId: "round-1",
        roundName: "Round 1",
        selectionKind: phaseKind === "normal" ? "fixed" : phaseKind,
        poolId: null,
        phaseKind,
        campaignIndex: null,
      },
    };
  }

  it("keeps the game ticking but skips board rendering while the round video covers it", async () => {
    currentState = activeRoundState("normal");
    await renderScene();
    const cover = document.createElement("div");
    cover.className = "fixed inset-0 z-50 bg-black";
    cover.setAttribute("data-board-cover", "opaque");
    document.body.appendChild(cover);
    // A new round is checked against the DOM at once.
    currentState = { ...currentState, activeRound: { ...currentState.activeRound! } };
    try {
      const rendersBefore = pixiRenderCalls.count;
      tickAnim.mockClear();
      flushAnimationFrames();
      flushAnimationFrames();
      expect(tickAnim).toHaveBeenCalledTimes(2);
      expect(pixiRenderCalls.count).toBe(rendersBefore);

      // The round ends: the very next frame renders the board again.
      currentState = { ...currentState, activeRound: null };
      flushAnimationFrames();
      expect(pixiRenderCalls.count).toBe(rendersBefore + 1);
    } finally {
      cover.remove();
    }
  });

  it("sends one C press at a Cum Point to the overlay's outcome dialog without looping", async () => {
    currentState = activeRoundState("cumPoint");
    roundVideoOverlayProps.length = 0;
    await renderScene();
    const before = roundVideoOverlayProps.at(-1)!;
    expect(before.showCumRoundOutcomeMenuOnCumRequest).toBe(true);
    const signalBefore = before.cumRequestSignal as number;

    fireEvent.keyDown(window, { key: "c" });

    const after = roundVideoOverlayProps.at(-1)!;
    expect(after.cumRequestSignal).toBe(signalBefore + 1);
    expect(screen.queryByText("Self-Reported Finish")).toBeNull();

    // If the overlay hands the request back (its normal-round path), the board opens its
    // confirmation exactly once and does not re-signal the overlay.
    act(() => {
      (after.onRequestCum as () => void)();
    });
    expect(screen.getAllByText("Self-Reported Finish")).toHaveLength(1);
    expect(roundVideoOverlayProps.at(-1)!.cumRequestSignal).toBe(signalBefore + 1);
  });

  it("routes C during a normal round through the overlay once and opens one confirmation", async () => {
    currentState = activeRoundState("normal");
    roundVideoOverlayProps.length = 0;
    await renderScene();
    const signalBefore = roundVideoOverlayProps.at(-1)!.cumRequestSignal as number;

    // C goes to the overlay (which stops the device) exactly once...
    fireEvent.keyDown(window, { key: "c" });
    expect(roundVideoOverlayProps.at(-1)!.cumRequestSignal).toBe(signalBefore + 1);
    // ...and the overlay's callback opens exactly one board confirmation.
    act(() => {
      (roundVideoOverlayProps.at(-1)!.onRequestCum as () => void)();
    });
    expect(screen.getAllByText("Self-Reported Finish")).toHaveLength(1);
    expect(roundVideoOverlayProps.at(-1)!.cumRequestSignal).toBe(signalBefore + 1);
  });

  it("returns focus to the board after closing Options opened from its own button", async () => {
    currentState = createInitialGameState(makeConfig());
    await renderScene();

    fireEvent.keyDown(document.body, { key: "Tab" });
    const optionsButton = screen.getByRole("button", { name: "Options" });
    optionsButton.focus();
    fireEvent.keyDown(window, { key: " " });
    expect(optionsHeading()).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(optionsHeading()).toBeNull();
    expect(document.activeElement).not.toBe(optionsButton);
    expect(document.activeElement?.getAttribute("data-controller-keyboard-c")).toBe("native");

    fireEvent.keyDown(window, { key: " " });
    expect(handleRoll).toHaveBeenCalledTimes(1);
  });

  it("shows a keyboard hint to return to the board while a side control owns Space", async () => {
    currentState = createInitialGameState(makeConfig());
    await renderScene();
    expect(screen.queryByText("Q/E: back to board")).toBeNull();

    fireEvent.keyDown(document.body, { key: "Tab" });
    await act(async () => {
      screen.getByRole("button", { name: "Options" }).focus();
      await Promise.resolve();
    });
    expect(screen.getByText("Q/E: back to board")).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(window, { key: "e" });
      await Promise.resolve();
    });
    expect(screen.queryByText("Q/E: back to board")).toBeNull();
  });

  it("records a manual loss only when the finish report is confirmed", async () => {
    currentState = activeRoundState("normal");
    roundVideoOverlayProps.length = 0;
    handyMock.forceStop.mockResolvedValue(undefined);
    await renderScene();
    const initialSignal = roundVideoOverlayProps.at(-1)!.manualLossSignal as number;
    expect(roundVideoOverlayProps.at(-1)!.deferManualLossAnnotation).toBe(true);

    const initialResume = roundVideoOverlayProps.at(-1)!.resumeAfterReportSignal as number;

    // Report (the overlay calls back after stopping the device), then cancel: no loss is
    // recorded, and the overlay is told to resume device sync.
    act(() => {
      (roundVideoOverlayProps.at(-1)!.onRequestCum as () => void)();
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Self-Reported Finish")).toBeNull();
    expect(roundVideoOverlayProps.at(-1)!.manualLossSignal).toBe(initialSignal);
    expect(roundVideoOverlayProps.at(-1)!.resumeAfterReportSignal).toBe(initialResume + 1);

    // Report again, then confirm: exactly one manual-loss signal, no resume.
    act(() => {
      (roundVideoOverlayProps.at(-1)!.onRequestCum as () => void)();
    });
    fireEvent.click(screen.getByRole("button", { name: "End run as a loss" }));
    expect(roundVideoOverlayProps.at(-1)!.manualLossSignal).toBe(initialSignal + 1);
    expect(roundVideoOverlayProps.at(-1)!.resumeAfterReportSignal).toBe(initialResume + 1);
  });

  it("still records the manual loss when the video ends while the confirmation is open", async () => {
    currentState = activeRoundState("normal");
    roundVideoOverlayProps.length = 0;
    handyMock.forceStop.mockResolvedValue(undefined);
    const view = await renderScene();
    const initialSignal = roundVideoOverlayProps.at(-1)!.manualLossSignal as number;

    act(() => {
      (roundVideoOverlayProps.at(-1)!.onRequestCum as () => void)();
    });
    // The round's video ends: the engine clears activeRound.
    currentState = { ...currentState, activeRound: null };
    view.rerender(
      <ControllerProvider>
        <GameScene
          initialState={createInitialGameState(makeConfig())}
          sessionStartedAtMs={Date.now()}
          installedRounds={[]}
          onGiveUp={vi.fn()}
          intermediaryLoadingPrompt="Loading"
          intermediaryLoadingDurationSec={5}
          intermediaryReturnPauseSec={4}
          onApplyPerkDirectlyChange={vi.fn()}
        />
      </ControllerProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "End run as a loss" }));
    expect(roundVideoOverlayProps.at(-1)!.manualLossSignal).toBe(initialSignal + 1);
  });

  it("routes a report during a board anti-perk sequence through the overlay and resumes on cancel", async () => {
    currentState = withAntiPerk(createInitialGameState(makeConfig()), "milker");
    roundVideoOverlayProps.length = 0;
    await renderScene();
    const before = roundVideoOverlayProps.at(-1)!;
    expect(before.boardSequence).toBe("milker");

    // C goes to the overlay first (it suspends the generated sequence's device motion).
    fireEvent.keyDown(window, { key: "c" });
    expect(roundVideoOverlayProps.at(-1)!.cumRequestSignal).toBe(
      (before.cumRequestSignal as number) + 1
    );
    act(() => {
      (roundVideoOverlayProps.at(-1)!.onRequestCum as () => void)();
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(roundVideoOverlayProps.at(-1)!.resumeAfterReportSignal).toBe(
      (before.resumeAfterReportSignal as number) + 1
    );
    // No round was playing: nothing to annotate.
    expect(roundVideoOverlayProps.at(-1)!.manualLossSignal).toBe(before.manualLossSignal);
  });

  it("changes the Pixi layout key when Endless extends the board", () => {
    const state = createInitialGameState({
      ...makeConfig(),
      endlessGeneration: {
        roundCounter: 2,
        initialBatchSize: 2,
        extendBatchSize: 4,
        safePointEveryN: 5,
        perkNodeEveryN: 3,
      },
    });
    const extended: GameState = {
      ...state,
      config: {
        ...state.config,
        board: [...state.config.board, { id: "endless-3", name: "Round 3", kind: "randomRound" }],
        runtimeGraph: {
          ...state.config.runtimeGraph,
          edges: [
            ...state.config.runtimeGraph.edges,
            {
              id: "edge-path-1-endless-3",
              fromNodeId: "path-1",
              toNodeId: "endless-3",
              gateCost: 0,
              weight: 1,
            },
          ],
        },
        endlessGeneration: {
          ...state.config.endlessGeneration!,
          roundCounter: 3,
        },
      },
    };

    expect(buildPixiLayoutKey(extended)).not.toBe(buildPixiLayoutKey(state));
  });
});
