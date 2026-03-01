import { describe, expect, it, vi } from "vitest";

vi.mock("pixi.js", () => {
  class DisplayObject {
    x = 0;
    y = 0;
    alpha = 1;
    rotation = 0;
    visible = true;
    tint = 0xffffff;
    interactiveChildren = true;
    children: DisplayObject[] = [];
    context = { batchMode: "auto" };
    calls: string[] = [];
    position = {
      x: 0,
      y: 0,
      set: (x: number, y?: number) => {
        this.position.x = x;
        this.position.y = y ?? x;
      },
    };
    scale = {
      x: 1,
      y: 1,
      set: (x: number, y?: number) => {
        this.scale.x = x;
        this.scale.y = y ?? x;
      },
    };
    addChild(...children: DisplayObject[]) {
      this.children.push(...children);
      return children[0];
    }
    removeChild(child: DisplayObject) {
      this.children = this.children.filter((entry) => entry !== child);
      return child;
    }
    destroy() {}
  }
  class Graphics extends DisplayObject {
    constructor() {
      super();
      return new Proxy(this, {
        get: (target, prop, receiver) => {
          if (prop in target) return Reflect.get(target, prop, receiver);
          return () => {
            target.calls.push(String(prop));
            return receiver;
          };
        },
      });
    }
  }
  class Container extends DisplayObject {}
  return { Container, Graphics };
});

import {
  ClearableGraphics,
  RedrawGate,
  createIsolatedLayer,
  computeConstellationLinks,
  computeConstellationNodes,
  connectorFlowProgress,
  createAvatarToken,
  createConstellationBackground,
  createConnectorFlow,
  createTwinklingStars,
} from "./boardPixiLayers";

type FakeGraphics = {
  calls: string[];
  alpha: number;
  visible: boolean;
  context: { batchMode: string };
  children: FakeGraphics[];
  position: { x: number; y: number };
};

describe("RedrawGate", () => {
  it("redraws only when the key changes", () => {
    const gate = new RedrawGate();
    const draw = vi.fn();
    expect(gate.run("a", draw)).toBe(true);
    expect(gate.run("a", draw)).toBe(false);
    expect(gate.run("b", draw)).toBe(true);
    gate.invalidate();
    expect(gate.run("b", draw)).toBe(true);
    expect(draw).toHaveBeenCalledTimes(3);
  });
});

describe("ClearableGraphics", () => {
  it("only clears after something was drawn", () => {
    const graphics = { clear: vi.fn() };
    const clearable = new ClearableGraphics(graphics as never);
    clearable.clear();
    expect(graphics.clear).not.toHaveBeenCalled();
    clearable.begin();
    clearable.clear();
    clearable.clear();
    expect(graphics.clear).toHaveBeenCalledTimes(1);
  });
});

describe("constellation background maths", () => {
  it("links exactly the node pairs closer than the link distance", () => {
    for (const t of [0, 3.7, 41.2]) {
      const nodes = computeConstellationNodes(2560, 1600, t);
      expect(nodes).toHaveLength(75);
      const expected = new Set<string>();
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dist = Math.hypot(nodes[j]!.x - nodes[i]!.x, nodes[j]!.y - nodes[i]!.y);
          if (dist < 200) expected.add(`${i}:${j}`);
        }
      }
      const links = computeConstellationLinks(nodes);
      expect(new Set(links.map((link) => `${link.from}:${link.to}`))).toEqual(expected);
      expect(links).toHaveLength(expected.size);
    }
  });

  it("keeps the link order of the previous grid walk", () => {
    // The previous implementation: string-keyed grid, neighbour cells in (x, y) order.
    const referenceLinks = (nodes: Array<{ x: number; y: number }>) => {
      const grid = new Map<string, number[]>();
      nodes.forEach((node, i) => {
        const key = `${Math.floor(node.x / 200)}:${Math.floor(node.y / 200)}`;
        grid.set(key, [...(grid.get(key) ?? []), i]);
      });
      const pairs: string[] = [];
      nodes.forEach((n1, i) => {
        const cx = Math.floor(n1.x / 200);
        const cy = Math.floor(n1.y / 200);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            for (const j of grid.get(`${cx + ox}:${cy + oy}`) ?? []) {
              if (j <= i) continue;
              const n2 = nodes[j]!;
              if ((n2.x - n1.x) ** 2 + (n2.y - n1.y) ** 2 >= 200 * 200) continue;
              pairs.push(`${i}:${j}`);
            }
          }
        }
      });
      return pairs;
    };
    for (const t of [0, 7.3, 19.9, 120.4]) {
      const nodes = computeConstellationNodes(2560, 1600, t);
      expect(computeConstellationLinks(nodes).map((link) => `${link.from}:${link.to}`)).toEqual(
        referenceLinks(nodes)
      );
    }
  });

  it("reuses the node and link arrays between frames", () => {
    const nodes = computeConstellationNodes(1280, 800, 1);
    const firstNode = nodes[0];
    expect(computeConstellationNodes(1280, 800, 2, nodes)).toBe(nodes);
    expect(nodes[0]).toBe(firstNode);
    const links = computeConstellationLinks(nodes);
    expect(computeConstellationLinks(nodes, links)).toBe(links);
  });

  it("builds its shapes once and only moves them per frame", () => {
    const background = createConstellationBackground(1280, 800);
    const [gradient, , nodeLayer, shapeLayer] = background.container.children as unknown as [
      FakeGraphics,
      FakeGraphics,
      FakeGraphics,
      FakeGraphics,
    ];
    const gradientCalls = gradient.calls.length;
    const nodeCalls = nodeLayer.children[0]!.calls.length;
    const shapeCalls = shapeLayer.children[0]!.calls.length;
    background.update(1);
    background.update(2);
    expect(gradient.calls.length).toBe(gradientCalls);
    expect(nodeLayer.children[0]!.calls.length).toBe(nodeCalls);
    expect(shapeLayer.children[0]!.calls.length).toBe(shapeCalls);
    expect(nodeLayer.children[0]!.position.x).not.toBe(0);
    background.resize(1280, 800);
    expect(gradient.calls.length).toBe(gradientCalls);
    background.resize(1920, 1080);
    expect(gradient.calls.length).toBeGreaterThan(gradientCalls);
  });
});

describe("twinkling stars", () => {
  it("fades the prebuilt stars", () => {
    const stars = createTwinklingStars([{ x: 1, y: 2, r: 1, twinkle: 1.5 }]);
    const star = stars.container.children[0] as unknown as FakeGraphics;
    const calls = star.calls.length;
    stars.update(0.4);
    expect(star.alpha).toBeCloseTo(0.16 + 0.5 * Math.abs(Math.sin(0.4 * 1.5)), 10);
    expect(star.calls.length).toBe(calls);
  });
});

describe("connector flow", () => {
  it("moves the dots along each road like the old immediate-mode drawing", () => {
    const flow = createConnectorFlow(
      [
        { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } },
        { from: { x: 5, y: 5 }, to: { x: 5.2, y: 5.2 } },
      ],
      () => 0xff0000,
      0.9
    );
    const dotLayer = flow.container.children[1] as unknown as FakeGraphics;
    // The zero-length road gets no dots.
    expect(dotLayer.children).toHaveLength(3);
    flow.update(2);
    dotLayer.children.forEach((dot, i) => {
      expect(dot.position.x).toBeCloseTo(100 * connectorFlowProgress(2, i), 10);
    });
    expect(connectorFlowProgress(2, 1)).toBeCloseTo((2 * 0.22 + 0.31) % 1, 10);
  });
});

describe("avatar token", () => {
  it("rebuilds the crystal only when its stretch changes", () => {
    const token = createAvatarToken(0x123456);
    const crystal = token.container.children[3] as unknown as FakeGraphics;
    token.update(10, 20, 2, 1, 0.5);
    const clears = crystal.calls.filter((call) => call === "clear").length;
    token.update(11, 21, 3, 1, 0.6);
    expect(crystal.calls.filter((call) => call === "clear").length).toBe(clears);
    token.update(11, 21, 3, 1.2, 0.7);
    expect(crystal.calls.filter((call) => call === "clear").length).toBe(clears + 1);
    expect(token.container.position.x).toBe(11);
    expect(token.container.position.y).toBe(21 - 3 - 8);
  });
});

describe("createIsolatedLayer", () => {
  it("wraps children in their own render group", () => {
    const child = createConstellationBackground(10, 10).container;
    const layer = createIsolatedLayer(child) as unknown as {
      isRenderGroup: boolean;
      children: unknown[];
    };
    expect(layer.isRenderGroup).toBe(true);
    expect(layer.children).toEqual([child]);
  });
});
