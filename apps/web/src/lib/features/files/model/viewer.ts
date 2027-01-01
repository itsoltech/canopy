import {
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { plateView } from "./plate-view.ts";
import { cameraMotion, fitCamera } from "./camera.ts";
import type { Drawing } from "./drawing.ts";
import type { Geometry } from "./geometry.ts";
import type { StaticMaterials } from "./static-materials.ts";

function bufferGeometry(model: Geometry) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(model.positions, 3));

  if (model.indices) geometry.setIndex(new BufferAttribute(model.indices, 1));
  geometry.boundingSphere = new Sphere(new Vector3(), 1);

  return geometry;
}

function modelMesh(model: Geometry, invalidate: () => void) {
  const color = 0x7bb5cb;

  const plain = {
    lit: new MeshStandardMaterial({ color, roughness: 0.69, flatShading: true, side: DoubleSide }),
    unlit: new MeshBasicMaterial({ color, side: DoubleSide }),
    wire: new MeshBasicMaterial({ color: 0x4089a4, wireframe: true }),
  };

  type Mode = keyof typeof plain | "material" | "material-unlit";

  let geometry = bufferGeometry(model);
  const mesh = new Mesh<BufferGeometry, Material | Material[]>(geometry, plain.lit);
  let layout: ReturnType<typeof plateView> | undefined;
  let loaded: StaticMaterials | undefined;
  let mode: Mode = "lit";

  function surface(next: Mode) {
    mode = next;

    if (mode === "material" || mode === "material-unlit") {
      const lighting = mode === "material" ? "lit" : "unlit";
      mesh.geometry = loaded?.geometry ?? geometry;
      mesh.material = loaded?.[lighting] ?? plain[lighting];
    } else {
      mesh.geometry = layout?.geometry ?? geometry;
      mesh.material = plain[mode];
    }

    invalidate();
  }

  function plates(selected?: number) {
    if (layout) {
      layout.root.removeFromParent();
      layout.dispose();
      layout = undefined;
      mesh.position.set(0, 0, 0);
      mesh.scale.setScalar(1);
    }

    const project = model.project;

    if (selected !== undefined && project?.area) {
      layout = plateView(model, project, project.area, selected);
      mesh.position.copy(layout.center);
      mesh.scale.setScalar(layout.scale);
      layout.root.add(mesh);
    }

    plain.lit.color.set(layout?.color ?? color);
    plain.unlit.color.copy(plain.lit.color);
    surface(mode);

    return layout?.root;
  }

  function materials(result: StaticMaterials | undefined) {
    if (loaded !== result) loaded?.dispose();
    loaded = result;
    surface(mode);
  }

  function replace(next: Geometry) {
    model = next;
    geometry.dispose();
    geometry = bufferGeometry(next);
    materials(undefined);
  }

  function dispose() {
    layout?.dispose();
    loaded?.dispose();
    geometry.dispose();

    for (const material of Object.values(plain)) material.dispose();
  }

  return { mesh, plates, surface, materials, replace, dispose };
}

export type Axis = { name: string; x: number; y: number };

function projectAxes(camera: OrthographicCamera) {
  const view = camera.matrixWorldInverse.elements;

  return ["X", "Y", "Z"].map((name, i) => ({ name, x: view[i * 4]!, y: -view[i * 4 + 1]! }));
}

export function mountViewer(canvas: HTMLCanvasElement, model: Geometry, axes: (value: Axis[]) => void) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  camera.up.set(0, 0, 1);
  camera.position.set(3.6, -5, 3.2);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.25;
  controls.maxZoom = 50;
  controls.zoomToCursor = true;

  const object = modelMesh(model, invalidate);
  scene.add(object.mesh);
  const key = new DirectionalLight(0xfffaf3, 2.25);
  key.position.set(-4, -3, 7);
  const rim = new DirectionalLight(0xe4f6ff, 1.65);
  rim.position.set(2, 5, 3);
  const sky = new HemisphereLight(0xf6faff, 0xa2b4d3, 1.25);
  sky.position.set(0, 0, 1);
  scene.add(key, rim, sky);

  const plan = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
  const motion = cameraMotion(camera, controls, invalidate);
  let frame = 0;

  function invalidate() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, controls.enabled ? camera : plan);

      if (controls.enabled) axes(projectAxes(camera));
    });
  }

  function resize(width: number, height: number, drawing?: Drawing) {
    if (!width || !height) return;

    if (drawing) motion.stop();
    controls.enabled = !drawing;
    fitCamera(drawing ? plan : camera, width, height, drawing);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.sqrt(4_000_000 / (width * height))));
    renderer.setSize(width, height, false);
    invalidate();
  }

  controls.addEventListener("change", invalidate);
  controls.saveState();

  function zoom(direction: number) {
    motion.stop();

    if (direction > 0) controls.dollyIn(0.8);
    else controls.dollyOut(0.8);
  }

  let plate: number | undefined;

  function plates(selected?: number) {
    if (selected === undefined && plate === undefined) return;
    scene.add(object.plates(selected) ?? object.mesh);

    if (plate === selected) return;
    plate = selected;
    motion.stop();
    controls.reset();
    camera.position.set(3.6, -5, 3.2);

    if (plate !== undefined) camera.position.set(0, -2.6, 6.5);
    controls.update();
    controls.saveState();
    invalidate();
  }

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const angle = Math.PI / 12;

    const actions = new Map<string, () => void>([
      ["ArrowLeft", () => controls.rotateLeft(angle)],
      ["ArrowRight", () => controls.rotateLeft(-angle)],
      ["ArrowUp", () => controls.rotateUp(angle)],
      ["ArrowDown", () => controls.rotateUp(-angle)],
      ["+", () => zoom(1)],
      ["=", () => zoom(1)],
      ["-", () => zoom(-1)],
      ["Home", () => controls.reset()],
    ]);

    const action = actions.get(event.key);

    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    motion.stop();
    action();
  }

  return {
    resize,
    plates,
    move: motion.move,
    zoom,
    // Let ordinary wheel events reach the feed. Keep pinch (Ctrl+wheel) and touch zoom.
    enableZoom(enabled: boolean) {
      controls.enableZoom = enabled;
    },
    keydown,
    reset() {
      motion.stop();
      controls.reset();
    },
    replace: object.replace,
    surface: object.surface,
    materials: object.materials,
    dispose() {
      motion.stop();
      controls.removeEventListener("change", invalidate);
      controls.dispose();
      cancelAnimationFrame(frame);
      object.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export type Viewer = ReturnType<typeof mountViewer>;
