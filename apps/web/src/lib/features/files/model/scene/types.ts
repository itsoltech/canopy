import type { Object3D, AnimationClip, WebGLRenderer } from "three";
import type { ModelView } from "@canopy/domain/model-view";
import type { Axis } from "../viewer.ts";

export type SceneFormat = "glb" | "gltf" | "fbx";

export type Resource = (relativePath: string) => Promise<Uint8Array<ArrayBuffer>>;

export type SceneData = {
  root: Object3D;
  clips: AnimationClip[];
  warnings: string[];
  dispose(): void;
};

export type SceneNode = { id: number; name: string; level: number; bone: boolean };

export type SceneInfo = {
  nodes: SceneNode[];
  clips: { name: string; duration: number }[];
  triangles: number;
  meshes: number;
  bones: number;
  materials: number;
  textures: number;
};

export type Playback = { clip: number; time: number; playing: boolean; speed: number; loop: boolean };

export type Appearance = {
  surface: "material" | "solid" | "wire" | "weights";
  lighting: boolean;
  rig: boolean;
  shadows: boolean;
  studio: boolean;
  intensity: number;
  selected: number;
  isolate: boolean;
  hidden: readonly number[];
};

export type SceneEvents = {
  axes: (axes: Axis[]) => void;
  playback: (playback: Playback) => void;
  select: (id: number) => void;
};

export type SceneReader = (renderer: WebGLRenderer, signal: AbortSignal) => Promise<SceneData>;

export type SceneViewer = {
  info: SceneInfo;
  resize(width: number, height: number): void;
  move(command: ModelView, animate: boolean): void;
  zoom(direction: number): void;
  enableZoom(enabled: boolean): void;
  reset(): void;
  keydown(event: KeyboardEvent): void;
  appearance(options: Appearance): void;
  focus(id: number): void;
  playback(update: Partial<Playback>): void;
  dispose(): void;
};
