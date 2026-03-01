import skyUrl from "./astral.svg?url";
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from "three";
import type { BoardModel, BoardSkin, BoardSurface, BoardView } from "./boardPresentation";

// The ground plane projects exactly to Pixi's board coordinates. Height alone adds
// relief, so any legacy layout, including diagonal gates, retains its hit targets.
const pitch = Math.asin(0.72);
export function createBoardCamera() {
  return new OrthographicCamera(-1, 1, 1, -1, 0.1);
}
export function positionBoardCamera(
  camera: OrthographicCamera,
  { width, height, scale, x, y }: BoardView
) {
  camera.left = -x / scale;
  camera.right = (width - x) / scale;
  camera.top = y / scale;
  camera.bottom = (y - height) / scale;
  // After pitching the ground, each unit down the map also moves the ground
  // toward the camera by cot(pitch). Follow the visible strip in depth too,
  // including when an outlying annotation shifts the entire board origin.
  const slope = 1 / Math.tan(pitch);
  const midDepth = -(camera.top + camera.bottom) * 0.5 * slope;
  const halfDepth = Math.max(200000, (camera.top - camera.bottom) * 0.5 * slope + 1024);
  camera.position.z = midDepth + halfDepth;
  camera.far = 2 * halfDepth;
  camera.updateProjectionMatrix();
}
export function buildBoardWorld(model: BoardModel, skin: Exclude<BoardSkin, "flat">) {
  const ruin = skin === "astral",
    scene = new Scene();
  const light = new DirectionalLight(0xffe6c6, 2.1);
  light.position.set(-4, 7, 5);
  scene.add(light, new HemisphereLight(0xdbe5ff, 0xa08acb, 1.58));
  const stone = ruin ? 0xb99781 : 0x444c79,
    cap = ruin ? 0xffd490 : 0x859cc2;
  const rock = ruin ? 0x443352 : 0x171933,
    trim = ruin ? 0xf9aa54 : 0x8edeff;
  const sides = ruin ? 10 : 8;
  const solid = new MeshStandardMaterial({ flatShading: true, roughness: 0.84 });
  const luminous = new MeshBasicMaterial();
  // Each primitive uses one instanced draw across all platforms, independent of graph size.
  const batches = new Map<
    string,
    { geometry: BufferGeometry; lit: boolean; instances: Array<{ matrix: Matrix4; color: number }> }
  >();
  function part(
    shape: string,
    color: number,
    x: number,
    h: number,
    z: number,
    w: number,
    height: number,
    depth: number,
    angle = 0,
    lit = false
  ) {
    const key = shape + lit;
    let batch = batches.get(key);
    if (!batch) {
      const geometry =
        shape === "block"
          ? new BoxGeometry()
          : new CylinderGeometry(
              1,
              shape === "shard" ? 0.14 : shape === "keel" ? 0.53 : 1,
              1,
              shape === "column" || shape === "shard" ? 6 : sides
            );
      batch = { geometry, lit, instances: [] };
      batches.set(key, batch);
    }
    const matrix = new Matrix4().makeRotationY(angle);
    matrix.multiply(new Matrix4().makeScale(w, height, depth));
    matrix.setPosition(x, h, z);
    batch.instances.push({ matrix, color });
  }
  const { palette } = model;
  for (const { from, to } of model.edges) {
    const dx = to.x - from.x,
      dy = to.y - from.y,
      length = Math.hypot(dx, dy);
    if (length < 1) continue;
    const a = Math.atan2(dx, dy),
      x = (from.x + to.x) / 2,
      z = (from.y + to.y) / 2;
    part("block", palette.body, x, -8, z, 17, 7, length, a);
    for (const sign of [-1, 1]) {
      const u = x + (sign * 7.6 * dy) / length,
        v = z - (sign * 7.6 * dx) / length;
      part("block", palette.glow, u, -5, v, 3, 3, length, a);
      part(
        "block",
        sign === 1 ? palette.railA : palette.railB,
        u,
        -3,
        v,
        1.7,
        1.5,
        length,
        a,
        true
      );
    }
    part("block", palette.center, x, -4, z, 1, 1, length, a);
    if (length > 118)
      for (const sign of [-1, 1]) {
        part(
          "block",
          palette.marker,
          x + (sign * 2.7 * dy) / length,
          -2,
          z - (sign * 2.7 * dx) / length,
          2.1,
          1,
          8,
          a - sign * 0.74,
          true
        );
      }
  }
  for (const tile of model.tiles) {
    const { x, y: z, accent, kind, size: s } = tile;
    const landmark = kind === "start" || kind === "end" || kind === "safePoint";
    const r = s * (kind === "path" ? 41 : 47);
    const level = (
      shape: string,
      color: number,
      h: number,
      radius: number,
      height: number,
      lit = false
    ) => {
      part(shape, color, x, h * s, z, r * radius, height * s, r * radius * 0.7, 0, lit);
    };
    level("keel", rock, -44, 0.91, 28);
    level("disc", ruin ? 0x826055 : rock, -26, 0.93, 16);
    level("disc", trim, -33, 0.94, 2, true);
    level("disc", trim, -23, 0.89, 2, true);
    level("disc", accent, -17, 0.97, 6, true);
    level("disc", stone, -10, 0.99, 10);
    level("disc", cap, -5, 1, 3);
    level("disc", rock, -2, 0.94, 5);
    level("disc", accent, 1, 0.84, 2, true);
    level("disc", 0x12162d, 2, 0.77, 2);
    if (ruin) {
      // Broken courses of masonry around a recessed, illuminated altar.
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI) / 5 + Math.PI / 10;
        part(
          "column",
          i % 2 ? stone : rock,
          x + Math.cos(a) * r * 0.77,
          -21 * s,
          z + Math.sin(a) * r * 0.53,
          5 * s,
          12 * s,
          4 * s
        );
      }
      for (const sign of [-1, 1]) {
        const u = x + sign * r * 0.7,
          v = z - r * 0.3;
        const height = landmark ? 43 : kind === "path" ? 0 : sign === 1 ? 27 : 36;
        if (height) {
          part("column", stone, u, (height / 2 + 1) * s, v, 5 * s, height * s, 5 * s);
          part("column", cap, u, (height + 1) * s, v, 7 * s, 5 * s, 6 * s);
          part("column", trim, u, (height - 3) * s, v, 5.5 * s, 2 * s, 5.5 * s, 0, true);
        }
        part("shard", stone, x + sign * r * 0.46, -38 * s, z + r * 0.39, 6 * s, 24 * s, 6 * s);
      }
      if (kind === "end" || kind === "start")
        part("block", cap, x, 45 * s, z - r * 0.3, 1.83 * r, 5 * s, 8 * s);
    } else {
      level("disc", accent, -33, 0.75, 3, true);
      level("disc", rock, -40, 0.69, 9);
      for (let k = 0; k < 8; k++) {
        const angle = (Math.PI * k) / 4;
        part(
          "block",
          accent,
          x + Math.sin(angle) * r * 0.9,
          2 * s,
          z + Math.cos(angle) * r * 0.62,
          6 * s,
          2 * s,
          2.5 * s,
          angle,
          true
        );
      }
    }
  }
  const meshes: InstancedMesh[] = [];
  for (const { geometry, lit, instances } of batches.values()) {
    const mesh = new InstancedMesh(geometry, lit ? luminous : solid, instances.length);
    instances.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new Color(color));
    });
    mesh.rotation.x = pitch;
    mesh.scale.z = 1 / Math.sin(pitch);
    scene.add(mesh);
    meshes.push(mesh);
  }
  return {
    scene,
    dispose() {
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
      }
      solid.dispose();
      luminous.dispose();
      scene.clear();
    },
  };
}

export function createBoardSurface(
  parent: HTMLElement,
  model: BoardModel,
  skin: Exclude<BoardSkin, "flat">,
  onLoss: () => void
): BoardSurface {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
  });
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) throw new Error("WebGL2 unavailable");
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const camera = createBoardCamera();
  const world = buildBoardWorld(model, skin);
  const lost = () => onLoss();
  canvas.addEventListener("webglcontextlost", lost);
  parent.prepend(canvas);
  let previous: BoardView | undefined;
  return {
    render(view) {
      if (!previous || view.width !== previous.width || view.height !== previous.height) {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(view.width, view.height, false);
      } else if (
        view.x === previous.x &&
        view.y === previous.y &&
        view.scale === previous.scale &&
        view.media === previous.media
      )
        return;
      if (!previous || previous.media !== view.media)
        canvas.style.background = view.media
          ? "transparent"
          : `url(${JSON.stringify(skyUrl)}) center / cover no-repeat, #090c23`;
      positionBoardCamera(camera, view);
      renderer.render(world.scene, camera);
      previous = view;
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.remove();
      world.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
