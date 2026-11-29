import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ImportLibraryContentSchema, type ImportLibraryContent, type ReadImportLibraryItem } from "@canopy/contracts";
import { CommandError } from "../runtime/host-types.ts";
import { libraryPlace, sha256 } from "./library-scan.ts";
import { readInstructionFile } from "./library-text.ts";
import { readCommand, readSkill } from "./library-skills.ts";
import { ConfinementError, sourceExists } from "./read.ts";
import type { WorkerImport } from "./service.ts";
import { confinedPath, SourceKeyError, verifySourceKey } from "./source-key.ts";
import { maskText } from "./masking.ts";

/**
 * Content of one library item the owner chose to import (docs/import.md, "Ustawienia i biblioteka"): a key may name
 * only the fixed places of LIBRARY_PLACES, and the file must still be the one the scan saw (its digest). Text leaves
 * the worker masked.
 */
export function readImportLibraryItem(service: WorkerImport, request: ReadImportLibraryItem): ImportLibraryContent {
  const roots = service.libraryRoots();
  const masker = service.masker(service.roots().roots);

  try {
    const { root, rel } = verifySourceKey(service.key, roots, request.sourceKey);
    const place = libraryPlace(root.agentCli, rel);

    if (!place || place === "mcp") throw new SourceKeyError("the source is not a library item");

    // Only a Markdown child directly under Pi's skills/ may be a standalone skill file.
    const singleFile =
      root.agentCli === "pi" &&
      /^skills\/[^/]+\.md$/.test(rel) &&
      sourceExists({ root: root.path, path: join(root.path, rel) });

    const path = confinedPath(root, rel, place === "skill" && !singleFile ? "directory" : "file");

    if (place !== "file") {
      const read = place === "skill" ? readSkill(root, rel, masker, singleFile) : readCommand(root, rel, masker);

      if (!read.artifact) throw new CommandError("IMPORT_SOURCE", read.problem || "the skill is not valid", false);

      if (request.digest && read.artifact.checksum !== request.digest)
        throw new CommandError("IMPORT_CHANGED", "the skill changed since the scan; scan again", false);

      return create(ImportLibraryContentSchema, { digest: read.artifact.checksum, files: read.files });
    }

    const file = readInstructionFile({ root: root.path, path });

    if (!file || file.reason)
      throw new CommandError("IMPORT_SOURCE", file?.reason || "The file cannot be read.", false);
    const text = file.text;
    const digest = sha256(text);

    if (request.digest && digest !== request.digest)
      throw new CommandError("IMPORT_CHANGED", "the file changed since the scan; scan again", false);

    return create(ImportLibraryContentSchema, { text: maskText(text, masker), digest });
  } catch (cause) {
    if (cause instanceof SourceKeyError || cause instanceof ConfinementError)
      throw new CommandError("IMPORT_SOURCE", cause.message, false);
    throw cause;
  }
}
