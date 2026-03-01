import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InstancedMesh, Vector3 } from "three";
import {
  gateOpening,
  fitBoard,
  moveRemote,
  remotePosition,
  type BoardModel,
} from "./boardPresentation";
import { buildBoardWorld, createBoardCamera, positionBoardCamera } from "./boardThree";
import { ZPlaylistEnvelopeV1 } from "../../game/playlistSchema";

function loadModel(file: string): BoardModel {
  const board = ZPlaylistEnvelopeV1.parse(JSON.parse(readFileSync(file, "utf8"))).config
    .boardConfig;
  if (board.mode !== "graph") throw Error("Expected graph");
  const tiles = board.nodes.map((node) => ({
    x: node.styleHint!.x!,
    y: node.styleHint!.y!,
    accent: 0xabcdef,
    size: node.styleHint!.size ?? 1,
    kind: node.kind,
  }));
  const byId = new Map(board.nodes.map((node, i) => [node.id, tiles[i]!]));
  return {
    tiles,
    edges: board.edges.map((e) => ({ from: byId.get(e.fromNodeId)!, to: byId.get(e.toNodeId)! })),
    palette: { railA: 1, railB: 2, body: 3, center: 4, glow: 5, marker: 6 },
  };
}

describe("board presentation", () => {
  it.each(["astral", "orbital"] as const)(
    "keeps %s instanced at both map sizes and aligned to the Pixi layer",
    (skin) => {
      const camera = createBoardCamera();
      for (const file of ["docs/astral-ruins.fplay", "docs/astral-ruins-xl.fplay"]) {
        const model = loadModel(file);
        const world = buildBoardWorld(model, skin);
        world.scene.updateMatrixWorld();
        const meshes = world.scene.children.filter(
          (c): c is InstancedMesh => c instanceof InstancedMesh
        );
        expect(meshes.length).toBeGreaterThan(0);
        expect(meshes.length).toBeLessThan(12);
        for (const scale of [0.18, 0.68, 1.5, 4.2]) {
          const view = { x: -139.5, y: 253.75, width: 1280, height: 720, scale, media: true };
          positionBoardCamera(camera, view);
          camera.updateMatrixWorld();
          for (const tile of model.tiles) {
            const point = new Vector3(tile.x, 0, tile.y)
              .applyMatrix4(meshes[0]!.matrixWorld)
              .project(camera);
            expect(((point.x + 1) * view.width) / 2).toBeCloseTo(view.x + tile.x * scale);
            expect(((1 - point.y) * view.height) / 2).toBeCloseTo(view.y + tile.y * scale);
            expect(Math.abs(point.z)).toBeLessThan(1);
          }
        }
        world.dispose();
        expect(world.scene.children).toHaveLength(0);
      }
    }
  );
  it("keeps distant legacy coordinates inside the depth range when following and fitting", () => {
    const model = loadModel("docs/astral-ruins.fplay");
    const world = buildBoardWorld(model, "astral");
    world.scene.updateMatrixWorld();
    const mesh = world.scene.children.find((c) => c instanceof InstancedMesh)!;
    const camera = createBoardCamera();
    for (const y of [-600000, 600000]) {
      for (const scale of [0.34, 1, 0.0005]) {
        const offset = scale === 0.0005 ? 360 : 360 - y * scale;
        positionBoardCamera(camera, {
          width: 1280,
          height: 720,
          x: 640,
          y: offset,
          scale,
          media: false,
        });
        camera.updateMatrixWorld();
        const point = new Vector3(0, 0, y).applyMatrix4(mesh.matrixWorld).project(camera);
        expect(Math.abs(point.z)).toBeLessThan(1);
        expect((1 - point.y) * 360).toBeCloseTo(offset + y * scale);
      }
    }
    world.dispose();
  });

  it("keeps fork destinations above the panel and clear of the HUD", () => {
    const points = [
      { x: 0, y: -800 },
      { x: 440, y: 930 },
      { x: 1300, y: 95 },
    ];
    const fit = fitBoard(points, 76, 36, 82, 604, 384, 1.5);
    for (const p of points) {
      expect(fit.x + (p.x - 76) * fit.scale).toBeGreaterThanOrEqual(35.999);
      expect(fit.x + (p.x + 76) * fit.scale).toBeLessThanOrEqual(604.001);
      expect(fit.y + (p.y - 76) * fit.scale).toBeGreaterThanOrEqual(81.999);
      expect(fit.y + (p.y + 76) * fit.scale).toBeLessThanOrEqual(384.001);
    }
  });
  it("retargets a remote player in flight without traversing unrelated node indices", () => {
    const start = moveRemote(undefined, { x: 10, y: 15 }, 0);
    const move = moveRemote(start, { x: 410, y: 315 }, 1);
    const half = 1 + move.duration / 2;
    const mid = remotePosition(move, half);
    expect(mid.x).toBeCloseTo(210);
    expect(mid.y).toBeCloseTo(165);
    expect(moveRemote(move, move.to, half)).toBe(move);
    const next = moveRemote(move, { x: 900, y: -200 }, half);
    expect(remotePosition(next, half)).toMatchObject({ x: mid.x, y: mid.y });
    expect(remotePosition(next, 3)).toMatchObject(next.to);
  });
});

it("opens the gate before mid-hop and closes smoothly on landing", () => {
  expect([0, 0.16, 0.4, 0.6, 1].map(gateOpening)).toEqual([0, 0.5, 1, 1, 0]);
  expect(gateOpening(0.84)).toBeCloseTo(0.5);
});
