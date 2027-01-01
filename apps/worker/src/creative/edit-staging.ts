import { lstatSync, mkdtempSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { exactLocation, fileChanged } from "../files/file-mutation.ts";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { checkOutput, folderIdentity, type EditGuard } from "./edit-guard.ts";

export interface Stage {
  readonly folder: string;
  readonly identity?: string;
}

const artifacts = ["video.mp4", "layers.jsonl", "sources.jsonl", "preview.json"];

export function createEditStage(out: string, guard: EditGuard) {
  checkOutput(out, guard);
  const folder = mkdtempSync(join(dirname(out), ".creative-preview-"));
  const identity = folderIdentity(folder);
  checkOutput(out, guard);

  return { folder, identity };
}

export function checkStage(out: string, guard: EditGuard, stage: Stage) {
  checkOutput(out, guard);

  if (!exactLocation(dirname(stage.folder), dirname(out)) || folderIdentity(stage.folder) !== stage.identity)
    throw fileChanged();
}

/** Remotion and the layer reader must start with unused output names. */
export function checkEmptyStage(out: string, guard: EditGuard, stage: Stage) {
  checkStage(out, guard, stage);

  for (const name of artifacts) if (lstatSync(join(stage.folder, name), { throwIfNoEntry: false })) throw fileChanged();
}

export function checkArtifact(folder: string, path: string) {
  if (!exactLocation(dirname(path), folder)) throw fileChanged();
  const file = openFileMutation(path, "read", [folder]);

  try {
    file.verify();
  } finally {
    file.close();
  }
}

/** Leave replacements and unexpected entries alone, even on cancellation or a failed render. */
export function removeEditStage(out: string, guard: EditGuard, stage: Stage, started: boolean) {
  try {
    for (const name of started ? artifacts : []) {
      checkStage(out, guard, stage);
      const path = join(stage.folder, name);

      if (!lstatSync(path, { throwIfNoEntry: false })) continue;
      const file = openFileMutation(path, "delete", [stage.folder]);

      try {
        checkStage(out, guard, stage);
        file.verify();
        file.delete();
      } finally {
        file.close();
      }
    }

    checkStage(out, guard, stage);
    rmdirSync(stage.folder);
  } catch {
    // No path-based recursive fallback if ownership cannot be established.
  }
}
