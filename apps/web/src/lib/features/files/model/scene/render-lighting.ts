import {
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  NeutralToneMapping,
  NoToneMapping,
  PlaneGeometry,
  PMREMGenerator,
  ShadowMaterial,
  type Scene,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Appearance } from "./types.ts";

function studioMap(renderer: WebGLRenderer) {
  const room = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);

  try {
    return generator.fromScene(room, 0.04, 0.1, 100, { size: 128 });
  } finally {
    generator.dispose();
    room.traverse((object) => {
      if (object instanceof InstancedMesh) object.dispose();
    });
    room.dispose();
  }
}

export function previewLighting(scene: Scene, renderer: WebGLRenderer, floor: number) {
  const key = new DirectionalLight(0xfffaf3, 2.25);
  const rim = new DirectionalLight(0xe4f6ff, 1.65);
  const sky = new HemisphereLight(0xf6faff, 0xa2b4d3, 1.25);
  key.position.set(-4, -3, 7);
  rim.position.set(2, 5, 3);
  sky.position.set(0, 0, 1);
  scene.environmentRotation.x = Math.PI / 2;

  const shadow = key.shadow;
  shadow.mapSize.set(1024, 1024);
  shadow.normalBias = 0.002;
  shadow.bias = -0.0002;
  Object.assign(shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 4, far: 13 });
  shadow.camera.updateProjectionMatrix();
  const ground = new Mesh(new PlaneGeometry(6, 6), new ShadowMaterial({ opacity: 0.24, depthWrite: false }));
  ground.position.z = floor - 0.001;
  ground.receiveShadow = true;
  ground.visible = false;
  scene.add(key, rim, sky, ground);

  let studio = false;
  let map: ReturnType<typeof studioMap> | undefined;

  return {
    apply(options: Appearance) {
      const lit = options.lighting && (options.surface === "material" || options.surface === "solid");
      studio = lit && options.studio;
      const power = options.intensity;
      key.intensity = (studio ? 1.6 : 2.25) * power;
      rim.intensity = (studio ? 0.7 : 1.65) * power;
      sky.intensity = (studio ? 0.25 : 1.25) * power;
      scene.environmentIntensity = power;
      renderer.toneMapping = lit ? NeutralToneMapping : NoToneMapping;
      ground.visible = key.castShadow = renderer.shadowMap.enabled = lit && options.shadows;
    },
    prepare() {
      if (studio) map ??= studioMap(renderer);
      scene.environment = studio && map ? map.texture : null;
    },
    dispose() {
      map?.dispose();
      key.dispose();
      rim.dispose();
      sky.dispose();
      ground.geometry.dispose();
      ground.material.dispose();
    },
  };
}
