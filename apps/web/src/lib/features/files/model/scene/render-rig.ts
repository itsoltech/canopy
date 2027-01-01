import {
  Bone,
  Box3,
  Box3Helper,
  BufferAttribute,
  BufferGeometry,
  Color,
  Points,
  ShaderMaterial,
  Vector3,
  type Object3D,
  type OrthographicCamera,
  type Scene,
  type Vector2,
} from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { modelBounds } from "./render-model.ts";

const overlay = { depthTest: false, depthWrite: false, transparent: true, toneMapped: false };
const border = new Color(0x102336);

// WebGL native lines are often limited to one pixel. Share the link buffer between both strokes.
function rigLinks(scene: Scene, count: number) {
  const links = new LineSegmentsGeometry().setPositions(new Float32Array(6 * count));
  const start = links.getAttribute("instanceStart");
  const end = links.getAttribute("instanceEnd");
  const outer = new LineSegments2(links, new LineMaterial({ ...overlay, linewidth: 4, color: border }));
  const inner = new LineSegments2(links, new LineMaterial({ ...overlay, linewidth: 2, color: 0x4de7ff }));
  outer.frustumCulled = inner.frustumCulled = false;
  outer.visible = inner.visible = false;
  outer.renderOrder = 1;
  inner.renderOrder = 2;
  scene.add(outer, inner);
  const point = new Vector3();

  return {
    update(visible: Bone[]) {
      let index = 0;

      for (const bone of visible) {
        if (!(bone.parent instanceof Bone) || !bone.parent.layers.isEnabled(0)) continue;
        point.setFromMatrixPosition(bone.parent.matrixWorld);
        start.setXYZ(index, point.x, point.y, point.z);
        point.setFromMatrixPosition(bone.matrixWorld);
        end.setXYZ(index++, point.x, point.y, point.z);
      }

      // Both attributes are backed by the same interleaved buffer.
      start.needsUpdate = true;
      links.instanceCount = index;
      outer.visible = inner.visible = index > 0;
    },
    dispose() {
      links.dispose();
      inner.material.dispose();
      outer.material.dispose();
    },
  };
}

function rigJoints(scene: Scene, count: number) {
  const positions = new BufferAttribute(new Float32Array(count * 3), 3);
  const highlight = new BufferAttribute(new Float32Array(count), 1);
  const pixelRatio = { value: 1 };

  const material = new ShaderMaterial({
    ...overlay,
    uniforms: { pixelRatio, border: { value: border } },
    vertexShader: `
      uniform float pixelRatio;
      attribute float highlight;
      varying float selected;
      void main() {
        selected = highlight;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (10.0 + 4.0 * selected) * pixelRatio;
      }
    `,
    fragmentShader: `
      uniform vec3 border;
      varying float selected;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float edge = fwidth(r);
        vec3 fill = mix(vec3(1.0, 0.59, 0.045), vec3(1.0, 0.025, 0.13), selected);
        vec3 color = mix(fill, border, smoothstep(0.65 - edge * 0.5, 0.65 + edge * 0.5, r));
        gl_FragColor = vec4(color, 1.0 - smoothstep(1.0 - edge, 1.0, r));
        #include <colorspace_fragment>
      }
    `,
  });

  const geometry = new BufferGeometry().setAttribute("position", positions).setAttribute("highlight", highlight);
  const points = new Points(geometry, material);
  points.onBeforeRender = (renderer) => {
    pixelRatio.value = renderer.getPixelRatio();
  };

  points.visible = points.frustumCulled = false;
  points.renderOrder = 3;
  scene.add(points);
  const point = new Vector3();

  return {
    update(visible: Bone[], selection?: Object3D) {
      for (const [i, bone] of visible.entries()) {
        point.setFromMatrixPosition(bone.matrixWorld);
        positions.setXYZ(i, point.x, point.y, point.z);
        highlight.setX(i, bone === selection ? 1 : 0);
      }

      points.visible = visible.length > 0;
      geometry.setDrawRange(0, visible.length);
      positions.needsUpdate = highlight.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export function rigOverlay(scene: Scene, pivot: Object3D, bones: Bone[]) {
  const links = rigLinks(scene, bones.length);
  const joints = rigJoints(scene, bones.length);
  const outline = new Box3Helper(new Box3(), 0xe59c2b);
  outline.visible = false;
  scene.add(outline);
  let visible: Bone[] = [];
  let selection: Object3D | undefined;
  let changed = false;
  const point = new Vector3();

  function show(enabled: boolean, selected?: Object3D) {
    visible = enabled ? bones.filter((bone) => bone.layers.isEnabled(0) && bone !== selected) : [];

    if (enabled && selected instanceof Bone && selected.layers.isEnabled(0)) visible.push(selected);

    if (selection !== selected) outline.visible = false;
    selection = selected;
    changed = true;
  }

  function update(playing: boolean, poseChanged: boolean) {
    if (!changed && !poseChanged) return;
    changed = false;

    // Only overlays need the new pose before Three performs its own scene update.
    if (poseChanged && (visible.length || (!playing && selection))) pivot.updateMatrixWorld();
    links.update(visible);
    joints.update(visible, selection);

    // Recompute selected bounds only for a new selection or pose, never on every animation frame.
    if (!playing && selection && !(selection instanceof Bone) && selection.layers.isEnabled(0)) {
      if (poseChanged || !outline.visible) outline.box.copy(modelBounds(selection));
      outline.visible = !outline.box.isEmpty();
    } else outline.visible = false;
  }

  function pick(cursor: Vector2, camera: OrthographicCamera, bounds: DOMRect) {
    let best = 11;
    let hit: Bone | undefined;

    for (const bone of visible) {
      point.setFromMatrixPosition(bone.matrixWorld).project(camera);
      const distance = Math.hypot((cursor.x - point.x) * bounds.width, (cursor.y - point.y) * bounds.height) / 2;

      if (Math.abs(point.z) <= 1 && distance < best) {
        best = distance;
        hit = bone;
      }
    }

    return hit;
  }

  return {
    show,
    update,
    pick,
    dispose() {
      links.dispose();
      joints.dispose();
      outline.dispose();
    },
  };
}
