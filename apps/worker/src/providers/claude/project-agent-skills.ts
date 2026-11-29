import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { Schema } from "effect";
import { basename, dirname, join } from "node:path";
import { readInstructionFile } from "../../agent-environment/files.ts";
import { claudeSkillsOnDisk } from "./catalog.ts";
import { unavailableRoleSkill } from "./project-agent-policy.ts";

const Manifest = Schema.decodeUnknownSync(Schema.Struct({ name: Schema.String }));
const frontmatter = /^(?:\uFEFF)?---[ \t]*\r?\n/u;
const frontmatterEnd = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/mu;

/** Preload skill text without applying its frontmatter as a permission rule or running a slash command. */
export function claudeProjectAgentSkills(
  names: readonly string[],
  cwd: string,
  home: string,
  plugins: Options["plugins"],
  customSandbox: boolean,
): string {
  if (!names.length) return "";
  const local = names.some((name) => !name.includes(":")) ? claudeSkillsOnDisk(cwd, home) : undefined;

  return [...new Set(names)]
    .map((name) => {
      const [namespace, skill] = name.split(":");

      try {
        if (namespace && skill) {
          const matches = (plugins ?? []).flatMap(({ path: root }) => {
            const manifest = readInstructionFile(join(root, ".claude-plugin", "plugin.json")).text;
            const plugin = manifest === undefined ? basename(root) : Manifest(JSON.parse(manifest)).name;

            return plugin === namespace ? [join(root, "skills", skill, "SKILL.md")] : [];
          });

          if (matches.length === 1 && matches[0]) return skillContext(name, matches[0]);
        } else {
          const entry = local?.get(name);

          if (entry) return skillContext(name, entry.path);
        }
      } catch {
        throw unavailableRoleSkill(name, customSandbox);
      }

      throw unavailableRoleSkill(name, customSandbox);
    })
    .join("\n\n");
}

function skillContext(name: string, path: string): string {
  const text = readInstructionFile(path).text;

  if (!text?.trim()) throw unavailableRoleSkill(name);
  const opening = frontmatter.exec(text);
  let body = text;

  if (opening) {
    const rest = text.slice(opening[0].length);
    const closing = frontmatterEnd.exec(rest);

    if (!closing) throw unavailableRoleSkill(name);
    body = rest.slice(closing.index + closing[0].length);
  }

  return `Skill ${name}\nBase directory for this skill: ${dirname(path)}\n\n${body.trim()}`;
}
