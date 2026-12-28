import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseCreativePreview, type CreativePreview } from "@canopy/domain/creative-preview";
import { publishExclusively } from "./publish-lock.ts";

type RenderedPreview = Omit<CreativePreview, "schemaVersion" | "revision" | "previous">;

/** Files of a finished render, on the same disk as the preview. */
export interface StagedRender {
  readonly folder: string;
  readonly video: string;
  readonly layers?: string;
}

/** Files named after a revision are its history. Case does not tell files apart on every disk. */
export const isRevisionPath = (path: string) => /^creative-[a-f0-9]{32}\.creative\.json$/i.test(basename(path));

/** The current preview at this path. Throws for a file this command did not write. */
export function currentPreview(path: string): CreativePreview | undefined {
  const stats = lstatSync(path, { throwIfNoEntry: false });

  if (!stats) return undefined;

  try {
    if (!stats.isFile()) throw new Error("The preview is not a regular file.");

    return parseCreativePreview(readFileSync(path, "utf8"));
  } catch {
    throw new Error("The --out file exists and is not a Creative preview. Choose another name.");
  }
}

const encode = (preview: CreativePreview) => `${JSON.stringify(preview)}\n`;

/**
 * Adds an immutable revision, then points the preview at it. Earlier revisions keep their files. A publish
 * that fails removes its own files and leaves the previous preview in place.
 */
export function publishPreview(path: string, staged: StagedRender, rendered: RenderedPreview): CreativePreview {
  const folder = dirname(path);
  const revision = randomBytes(16).toString("hex");
  const file = (id: string, extension: string) => join(folder, `creative-${id}.${extension}`);

  // The current preview is read under the lock, so every render that finished meanwhile stays in the history.
  return publishExclusively(folder, () => {
    const current = currentPreview(path);

    const previous =
      current?.composition === rendered.composition && existsSync(file(current.revision, "creative.json"))
        ? current.revision
        : undefined;

    const preview = parseCreativePreview(
      encode({ schemaVersion: 1, revision, ...(previous && { previous }), ...rendered }),
    );

    try {
      const next = join(staged.folder, "preview.json");
      writeFileSync(next, encode(preview), { flag: "wx" });
      renameSync(staged.video, file(revision, "mp4"));

      if (staged.layers) renameSync(staged.layers, file(revision, "layers.jsonl"));
      writeFileSync(file(revision, "creative.json"), encode(preview), { flag: "wx" });
      renameSync(next, path);
    } catch (cause) {
      for (const extension of ["creative.json", "layers.jsonl", "mp4"])
        rmSync(file(revision, extension), { force: true });
      throw cause;
    }

    return preview;
  });
}
