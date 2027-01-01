import {
  BackSide,
  Bone,
  DoubleSide,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  SkinnedMesh,
  type Material,
  type Mesh,
  type Object3D,
  type Skeleton,
} from "three";
import type { Appearance } from "./types.ts";

// Read the original skin attributes directly. Geometry can be shared by skins with different joint orders.
function weightMaterial() {
  const joint = { value: -1 };

  const material = new ShaderMaterial({
    uniforms: { joint },
    side: DoubleSide,
    toneMapped: false,
    vertexShader: `
      #include <common>
      #include <morphtarget_pars_vertex>
      #include <skinning_pars_vertex>
      uniform float joint;
      varying float weight;
      void main() {
        #include <morphinstance_vertex>
        #include <skinbase_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        weight = joint < -1.0
          ? max(max(skinWeight.x, skinWeight.y), max(skinWeight.z, skinWeight.w))
          : dot(vec4(equal(skinIndex, vec4(joint))), skinWeight);
      }
    `,
    fragmentShader: `
      varying float weight;
      void main() {
        vec3 color = mix(vec3(0.018, 0.038, 0.28), vec3(0.0, 0.6, 1.0), smoothstep(0.0, 0.25, weight));
        color = mix(color, vec3(0.04, 0.85, 0.2), smoothstep(0.25, 0.5, weight));
        color = mix(color, vec3(1.0, 0.84, 0.01), smoothstep(0.5, 0.75, weight));
        color = mix(color, vec3(1.0, 0.035, 0.01), smoothstep(0.75, 1.0, weight));
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });

  return { material, joint };
}

function baseColor(source: Material) {
  if (
    !(
      source instanceof MeshStandardMaterial ||
      source instanceof MeshPhongMaterial ||
      source instanceof MeshLambertMaterial
    )
  )
    return source;

  return new MeshBasicMaterial({
    color: source.color,
    map: source.map,
    alphaMap: source.alphaMap,
    vertexColors: source.vertexColors,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    depthWrite: source.depthWrite,
    side: source.side,
    toneMapped: false,
  });
}

export function previewMaterials(meshes: Mesh[]) {
  const original = new Map(meshes.map((mesh) => [mesh, mesh.material]));
  const unlit = new Map<Material, Material>();
  const weights = new Map<Skeleton, ReturnType<typeof weightMaterial>>();
  const solid = { color: 0x7bb5cb, side: DoubleSide } as const;
  const shaded = new MeshStandardMaterial({ ...solid, roughness: 0.69, shadowSide: BackSide });
  const faceted = new MeshStandardMaterial({ ...solid, roughness: 0.69, shadowSide: BackSide, flatShading: true });
  const flat = new MeshBasicMaterial(solid);
  const wire = new MeshBasicMaterial({ color: 0x4089a4, wireframe: true, side: DoubleSide });
  const unbound = new MeshBasicMaterial({ color: 0x697985, side: DoubleSide });

  function withoutLighting(source: Material) {
    const cached = unlit.get(source);

    if (cached) return cached;
    const material = baseColor(source);

    if (material !== source) unlit.set(source, material);

    return material;
  }

  function skin(mesh: Mesh, selected?: Object3D) {
    if (!(mesh instanceof SkinnedMesh)) return unbound;
    const skeleton = mesh.skeleton;
    const shader = weights.get(skeleton) ?? weightMaterial();
    weights.set(skeleton, shader);
    shader.joint.value = selected instanceof Bone ? skeleton.bones.indexOf(selected) : -2;

    return shader.material;
  }

  function apply({ surface, lighting, shadows }: Appearance, selected?: Object3D) {
    for (const [mesh, source] of original) {
      mesh.castShadow = mesh.receiveShadow = shadows;

      if (surface === "wire") mesh.material = wire;
      else if (surface === "solid")
        mesh.material = !lighting ? flat : mesh.geometry.hasAttribute("normal") ? shaded : faceted;
      else if (surface === "weights") mesh.material = skin(mesh, selected);
      else if (lighting) mesh.material = source;
      else mesh.material = Array.isArray(source) ? source.map(withoutLighting) : withoutLighting(source);
    }
  }

  return {
    apply,
    dispose() {
      for (const [mesh, source] of original) mesh.material = source;

      for (const material of unlit.values()) material.dispose();

      for (const shader of weights.values()) shader.material.dispose();
      shaded.dispose();
      faceted.dispose();
      flat.dispose();
      wire.dispose();
      unbound.dispose();
    },
  };
}
