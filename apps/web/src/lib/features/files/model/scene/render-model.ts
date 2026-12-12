import {
  Bone,
  Box3,
  Group,
  InstancedMesh,
  Light,
  Line,
  Mesh,
  Points,
  Raycaster,
  SkinnedMesh,
  Sphere,
  Texture,
  Vector3,
  type Material,
  type Object3D,
  type OrthographicCamera,
  type Vector2,
} from "three";
import { isString } from "#lib/shared/json.ts";
import type { Appearance, SceneData, SceneInfo } from "./types.ts";

export function modelBounds(object: Object3D) {
  const box = new Box3();

  if (!(object instanceof Bone)) box.setFromObject(object, true);

  if (box.isEmpty()) {
    const point = new Vector3();
    box.expandByPoint(point.setFromMatrixPosition(object.matrixWorld));
    object.traverse((child) => {
      if (child instanceof Bone) box.expandByPoint(point.setFromMatrixPosition(child.matrixWorld));
    });
  }

  return box;
}

/** Preserve the source transforms and the common bind space of meshes and their bones. */
export function frameModel(root: Object3D) {
  const pivot = new Group();
  pivot.rotation.x = Math.PI / 2;
  pivot.add(root);
  pivot.updateMatrixWorld(true);
  const bounds = modelBounds(root);
  const { center, radius } = bounds.getBoundingSphere(new Sphere());

  if (!Number.isFinite(radius) || !Number.isFinite(center.length())) throw new Error("Invalid scene bounds");
  const scale = 1 / (radius || 1);
  pivot.position.copy(center).multiplyScalar(-scale);
  pivot.scale.setScalar(scale);
  pivot.updateMatrixWorld(true);

  return { pivot, floor: (bounds.min.z - center.z) * scale };
}

function isolatedNodes(selection: Object3D, meshes: Mesh[]) {
  const visible = new Set<Object3D>();
  selection.traverse((node) => visible.add(node));

  // A skin and its armature can occupy separate branches of the hierarchy.
  for (const mesh of meshes) {
    if (!(mesh instanceof SkinnedMesh)) continue;

    if (visible.has(mesh)) {
      for (const bone of mesh.skeleton.bones) visible.add(bone);
    } else if (selection instanceof Bone && mesh.skeleton.bones.includes(selection)) visible.add(mesh);
  }

  return visible;
}

export function modelGraph({ root, clips }: SceneData) {
  const nodes: SceneInfo["nodes"] = [];
  const objects: Object3D[] = [];
  const ids = new Map<Object3D, number>();
  const meshes: Mesh[] = [];
  const bones: Bone[] = [];
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  let triangles = 0;

  root.traverse((node) => {
    const id = objects.push(node);
    const parent = node.parent && ids.get(node.parent);
    const level = parent ? nodes[parent - 1]!.level + 1 : 0;
    // GLTFLoader sanitizes node.name for animation bindings, preserving the label in userData.
    const original = node.userData["name"];
    const name = (isString(original) && original) || node.name || `${node.type} ${id}`;
    ids.set(node, id);
    nodes.push({ id, name, level, bone: node instanceof Bone });

    if (node instanceof Bone) bones.push(node);

    if (node instanceof Mesh) {
      meshes.push(node);
      const count = node instanceof InstancedMesh ? node.count : 1;
      const geometry = node.geometry;
      triangles += count * Math.floor((geometry.index ?? geometry.getAttribute("position")).count / 3);

      // A skinned mesh can move outside its initial sphere during animation.
      if (node instanceof SkinnedMesh) node.frustumCulled = false;
    }

    if (node instanceof Mesh || node instanceof Points || node instanceof Line) {
      for (const material of [node.material].flat()) materials.add(material);
    }

    // Only the viewer's light rig should contribute to the preview.
    if (node instanceof Light) node.layers.disableAll();
  });

  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) textures.add(value);
    }
  }

  const info: SceneInfo = {
    nodes,
    clips: clips.map(({ name, duration }, i) => ({ name: name || `Clip ${i + 1}`, duration })),
    triangles,
    meshes: meshes.length,
    bones: bones.length,
    materials: materials.size,
    textures: textures.size,
  };

  function visibility(options: Appearance) {
    const selected = objects[options.selected - 1];
    const isolated = options.isolate && selected && isolatedNodes(selected, meshes);
    const hidden = new Set(options.hidden.map((id) => objects[id - 1]));

    for (const node of objects) {
      if (!node.visible || (node.parent && hidden.has(node.parent))) hidden.add(node);
      const show = !hidden.has(node) && (!isolated || isolated.has(node));

      // Layers let a nested mesh render even when its parent mesh is outside the selection.
      if (show && !(node instanceof Light)) node.layers.enable(0);
      else node.layers.disable(0);
    }

    return selected;
  }

  function pick(point: Vector2, camera: OrthographicCamera) {
    const ray = new Raycaster();
    ray.setFromCamera(point, camera);

    for (const mesh of meshes) {
      if (mesh instanceof SkinnedMesh && mesh.layers.test(camera.layers)) mesh.computeBoundingSphere();
    }

    const hit = ray.intersectObjects(meshes, false)[0];

    return hit && ids.get(hit.object);
  }

  return { info, objects, ids, bones, meshes, visibility, pick };
}
