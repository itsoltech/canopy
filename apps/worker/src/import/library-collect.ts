import { t3Library } from "./t3-library.ts";
import { basename, join } from "node:path";
import { claudeServers, codexServers, MCP_FILES, serverDigest, serverFragment } from "./library-mcp.ts";
import { pluginFacts } from "./library-plugins.ts";
import { itemMaker, readConfig, scanLibrary, sha256, type LibraryItemInit, type MakeItem } from "./library-scan.ts";
import { readCommand, readSkill, shortDescription, skillOrigins, type SkillRead } from "./library-skills.ts";
import type { Masker } from "./masking.ts";
import { directoryEntries } from "./read.ts";
import type { ImportRootPath } from "./source-key.ts";

export interface LibraryRoot extends ImportRootPath {
  readonly kind: "home" | "agents" | "account" | "gemini";
}

/** A CLI can link a skill from a different CLI, including one outside the current scan filter. */
export function librarySkillDirectories(roots: readonly LibraryRoot[]): ReadonlyMap<string, string> {
  const directories = new Map<string, string>();

  for (const root of roots) {
    if (root.kind === "account" || root.agentCli === "t3") continue;
    directories.set(join(root.path, "skills"), root.agentCli);

    if (root.kind === "gemini") directories.set(join(root.path, "config/skills"), root.agentCli);
  }

  return directories;
}

/**
 * Everything the library scan lists for one root (docs/import.md, "Ustawienia i biblioteka", "Skille i pluginy"):
 * settings and instructions, skills, commands and prompts (as skills, chosen by the owner), marketplaces and
 * plugins, MCP servers. `~/.agents` (the device's shared skills, read by Codex) holds skills only; the directory of
 * `~/.claude.json` (`account`) its MCP servers only.
 */
export function collectLibrary(
  root: LibraryRoot,
  key: Buffer,
  masker: Masker,
  skillDirectories: ReadonlyMap<string, string>,
): LibraryItemInit[] {
  const { kind } = root;

  if (root.agentCli === "t3") return t3Library(root, key, masker);
  const item = itemMaker(root, key, masker);

  if (kind === "account") return connectors(root, item);
  const agents = kind === "agents";
  const origins = agents ? skillOrigins(readConfig(root, ".skill-lock.json")) : undefined;
  const items = agents ? [] : scanLibrary(root, key, masker, kind === "gemini");
  items.push(...skills(root, masker, item, "skills", skillDirectories, origins));

  if (kind === "gemini") items.push(...skills(root, masker, item, "config/skills", skillDirectories));

  if (agents || kind === "gemini") return items;
  items.push(...commands(root, masker, item), ...connectors(root, item));

  for (const fact of pluginFacts(root.agentCli, (rel) => readConfig(root, rel)))
    items.push(
      item(`${fact.kind === "plugin" ? "plugins" : "marketplaces"}#${fact.name}`, {
        kind: fact.kind,
        name: fact.name,
        source: fact.source,
        version: fact.version,
        detail: fact.source || fact.version,
        digest: sha256(`${fact.source}\0${fact.version}`),
        reason: fact.reason,
      }),
    );

  return items;
}

/** MCP servers in the root's MCP file: URL, transport and secret slots (names and kinds, never values). */
function connectors(root: ImportRootPath, item: MakeItem): LibraryItemInit[] {
  const file = MCP_FILES.get(root.agentCli);

  if (!file) return [];
  const config = readConfig(root, file);
  const servers = root.agentCli === "claude" ? claudeServers(config) : codexServers(config);

  return servers.map((server) =>
    item(`${file}#mcp/${serverFragment(server.scope, server.name)}`, {
      kind: "connector",
      name: server.scope ? `${server.name} (${basename(server.scope)})` : server.name,
      detail: server.url,
      transport: server.transport,
      slots: server.slots,
      digest: serverDigest(server),
      reason: server.reason,
    }),
  );
}

function secretsWarning(read: SkillRead): string[] {
  return read.secrets > 0
    ? [`Canopy masks ${read.secrets} possible ${read.secrets === 1 ? "secret" : "secrets"} in this skill.`]
    : [];
}

/** Pi also discovers nested skill folders and standalone Markdown skills directly under skills/. */
function* skillPaths(root: ImportRootPath, dir: string): Generator<string> {
  const entries = directoryEntries({ root: root.path, path: join(root.path, dir) });
  const pi = root.agentCli === "pi";

  if (pi && entries.some((entry) => entry.isFile() && entry.name === "SKILL.md")) {
    yield dir;

    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".") || (pi && entry.name === "node_modules")) continue;
    const rel = `${dir}/${entry.name}`;

    if (entry.isSymbolicLink() || (!pi && entry.isDirectory())) yield rel;
    else if (entry.isDirectory()) yield* skillPaths(root, rel);
    else if (pi && dir === "skills" && entry.isFile() && entry.name.endsWith(".md")) yield rel;
  }
}

function skills(
  root: ImportRootPath,
  masker: Masker,
  item: MakeItem,
  base: string,
  skillDirectories: ReadonlyMap<string, string>,
  origins?: ReadonlyMap<string, string>,
): LibraryItemInit[] {
  return Array.from(skillPaths(root, base), (rel) => {
    const read = readSkill(root, rel, masker, skillDirectories);
    const name = basename(rel);

    return item(rel, {
      kind: "skill",
      name: read.artifact?.name || name,
      detail: shortDescription(read.artifact),
      digest: read.artifact?.checksum ?? "",
      bytes: BigInt(read.files.reduce((sum, f) => sum + f.content.length, 0)),
      files: read.files.length,
      source: origins?.get(name) ?? "",
      sharedSkills: origins !== undefined,
      reason: read.problem,
      warnings: secretsWarning(read),
    });
  });
}

const COMMANDS = new Map([
  ["claude", "commands"],
  ["codex", "prompts"],
]);

/** Claude `commands/**.md` and Codex `prompts/*.md`. */
function commands(root: ImportRootPath, masker: Masker, item: MakeItem): LibraryItemInit[] {
  const base = COMMANDS.get(root.agentCli) ?? "";
  const found: string[] = [];

  const walk = (dir: string, depth: number) => {
    for (const entry of directoryEntries({ root: root.path, path: join(root.path, dir) })) {
      if (entry.isDirectory() && root.agentCli === "claude" && depth < 4) walk(`${dir}/${entry.name}`, depth + 1);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) found.push(`${dir}/${entry.name}`);
    }
  };

  if (base) walk(base, 0);

  return found.map((rel) => {
    const read = readCommand(root, rel, masker);

    return item(rel, {
      kind: "command",
      name: read.artifact?.name || rel,
      detail: `/${rel.slice(base.length + 1, -3)}`,
      digest: read.artifact?.checksum ?? "",
      bytes: BigInt(read.files.reduce((sum, f) => sum + f.content.length, 0)),
      files: read.files.length,
      reason: read.problem,
      warnings: [...read.warnings, ...secretsWarning(read)],
    });
  });
}
