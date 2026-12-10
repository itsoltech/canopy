import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { MentionKind } from "@canopy/contracts";
import { readSkillMetadata, SKILL_FILE_BYTES, skillName } from "@canopy/domain/skill-artifact";
import { instructionDirectory, readInstructionFile } from "../../agent-environment/files.ts";
import { repoRoot } from "../../git/refs.ts";
import { isWithin } from "../../git/worktrees.ts";
import type { MentionEntryInit } from "../../mentions/catalog.ts";

async function projectSkillRoots(cwd: string): Promise<string[]> {
  const root = await repoRoot(cwd).catch(() => undefined);
  const folders = [];

  for (let folder = cwd; ; folder = dirname(folder)) {
    folders.push(join(folder, ".agent", "skills"), join(folder, ".agents", "skills"));

    if (!root || folder === root || !isWithin(root, folder) || dirname(folder) === folder) return folders;
  }
}

function entriesIn(root: string, source: "user" | "project", entries: Map<string, MentionEntryInit>): void {
  let folders;

  try {
    instructionDirectory(root, false);
    folders = readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }

  for (const folder of folders) {
    if (!folder.isDirectory() || folder.name.startsWith(".")) continue;
    const path = join(root, folder.name, "SKILL.md");

    try {
      const { text } = readInstructionFile(path, SKILL_FILE_BYTES);

      if (text === undefined) continue;
      const { name, description } = readSkillMetadata(Buffer.from(text));

      if (!skillName(name) || !description.trim() || entries.has(name)) continue;
      entries.set(name, {
        kind: MentionKind.SKILL,
        name,
        label: name,
        description: description.trim().slice(0, 1024).toWellFormed(),
        source,
        path,
      });
    } catch {
      // An incomplete, invalid or linked definition is unavailable independently of other bundles.
    }
  }
}

/** Match skill folders available to an isolated ACP session, without starting agy. */
export async function antigravitySkillEntries(
  privateHome: string,
  cwd: string | undefined,
): Promise<MentionEntryInit[]> {
  const entries = new Map<string, MentionEntryInit>();
  entriesIn(join(privateHome, "skills"), "user", entries);

  if (cwd) for (const folder of await projectSkillRoots(cwd)) entriesIn(folder, "project", entries);

  return [...entries.values()].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "en"));
}
