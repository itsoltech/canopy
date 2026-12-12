import type { ModelView } from "@canopy/domain/model-view";
import type { Appearance, SceneViewer } from "./types.ts";

export function directScene(viewer: SceneViewer, current: Appearance, command: ModelView, animate: boolean) {
  const { info } = viewer;
  const { mode, hidden, select, animation } = command;
  const next = { ...current };
  const warnings: string[] = [];

  if (mode && mode !== "cad" && (mode !== "weights" || info.bones)) next.surface = mode;
  else if (mode) warnings.push("This view is unavailable. Choose another model view.");
  next.lighting = command.lighting ?? current.lighting;
  next.rig = Boolean(info.bones) && (command.rig ?? current.rig);
  next.studio = command.studio ?? current.studio;
  next.shadows = command.shadows ?? current.shadows;
  next.intensity = command.intensity ?? current.intensity;

  if (select !== undefined) {
    next.selected = info.nodes.find((node) => node.name === select)?.id ?? 0;

    if (select && !next.selected) warnings.push("Node missing. Check its name in Scene.");
  }

  next.isolate = Boolean(next.selected) && (command.isolate ?? current.isolate);

  if (hidden) {
    const names = new Set(hidden);
    next.hidden = info.nodes.filter((node) => names.has(node.name)).map((node) => node.id);
  }

  if (animation) {
    const { clip, ...patch } = animation;
    const index = clip === undefined ? undefined : info.clips.findIndex((item) => item.name === clip);

    if (!info.clips.length || index === -1) warnings.push("Animation missing. Check the clip name.");
    else viewer.playback(index === undefined ? patch : { ...patch, clip: index });
  }

  viewer.move(command, animate);

  if (command.focus && next.selected) viewer.focus(next.selected);

  return { next, notice: warnings.join(" ") };
}
