import { SKILL_FILE_BYTES, SKILL_TOTAL_BYTES } from "@canopy/domain/skill-artifact";
import { sourceInvalid } from "./source-command.ts";

export interface GitEntry {
  path: string;
  oid: string;
  executable: boolean;
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number | undefined;
}

export const under = (path: string, root: string) => !root || path.startsWith(`${root}/`);

function rejectEntry(): never {
  sourceInvalid(
    "This source contains symlinks, submodules or special entries. Choose a directory or repository with regular files only.",
  );
}

/** Only regular files can reach a blob reader. Keep link paths until discovery identifies the selected folders. */
export class SourceTree {
  readonly entries: GitEntry[] = [];
  readonly sizes = new Map<string, number>();
  private readonly links: string[] = [];
  private total = 0;

  constructor(private readonly selective: boolean) {}

  add({ path, mode, type, sha, size }: TreeEntry) {
    if (this.entries.length + this.links.length >= 5000)
      sourceInvalid("The repository exceeds 5000 files. Use a smaller repository.");

    if ((mode === "120000" && type === "blob") || (mode === "160000" && type === "commit")) {
      if (!this.selective) rejectEntry();
      this.links.push(path);

      return;
    }

    if ((mode !== "100644" && mode !== "100755") || type !== "blob") rejectEntry();

    if (!this.selective) {
      if (size === undefined || !Number.isSafeInteger(size)) rejectEntry();
      this.total += size;

      if (size > 16 * SKILL_FILE_BYTES || this.total > 2 * SKILL_TOTAL_BYTES)
        sourceInvalid(
          "The repository exceeds 16 MiB per file or 50 MiB total. Use a smaller source or select a skill with --skill.",
        );
    }

    if (size !== undefined) this.sizes.set(sha, size);
    this.entries.push({ path, oid: sha, executable: mode === "100755" });
  }

  checkPath(path: string) {
    if (this.links.some((link) => path === link || under(path, link))) rejectEntry();
  }

  skillEntries(root: string) {
    this.checkPath(root);

    if (this.links.some((link) => under(link, root))) rejectEntry();

    return this.entries.filter((entry) => under(entry.path, root));
  }
}
