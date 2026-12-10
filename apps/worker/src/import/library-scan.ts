import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { MessageInitShape } from "@bufbuild/protobuf";
import type { ImportLibraryItemSchema, ImportSecretSlot } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { decodeJsonObject } from "../providers/json.ts";
import { leftOut, SETTINGS } from "./library-settings.ts";
import { readInstructionFile } from "./library-text.ts";
import { maskText, type Masker } from "./masking.ts";
import { directoryEntries, readSourceText } from "./read.ts";
import { signSourceKey, type AgentCli, type ImportRootPath } from "./source-key.ts";

/**
 * Settings and library of a CLI home (docs/import.md, "Ustawienia i biblioteka"): metadata only. Items name fixed
 * places in the home (LIBRARY_PLACES); their content is read later, when an import asks for it. Logins, memory and
 * the parts of settings files that run commands are listed with the reason they stay out.
 */

export type LibraryItemInit = MessageInitShape<typeof ImportLibraryItemSchema>;

/** One item before it is tied to its root. */
export interface ItemFields {
  readonly kind: string;
  readonly name: string;
  readonly value?: string;
  readonly detail?: string;
  readonly digest?: string;
  readonly bytes?: bigint;
  readonly reason?: string;
  readonly warnings?: string[];
  readonly files?: number;
  readonly sharedSkills?: boolean;
  readonly source?: string;
  readonly version?: string;
  readonly transport?: string;
  readonly slots?: ImportSecretSlot[];
}

export type MakeItem = (rel: string, fields: ItemFields, binding?: string) => LibraryItemInit;

/**
 * Every text of an item masked with the one entry point (masking.ts) before it leaves the worker: names, values,
 * details and reasons can hold what a CLI file holds, a URL with credentials too, also for items that are not
 * imported. Digests are taken from the file before this.
 */
export function maskedFields(fields: ItemFields, masker: Masker): ItemFields {
  const masked = (text: string) => maskText(text, masker);

  return {
    ...fields,
    name: masked(fields.name),
    ...(fields.value !== undefined && { value: masked(fields.value) }),
    ...(fields.detail !== undefined && { detail: masked(fields.detail) }),
    ...(fields.reason !== undefined && { reason: masked(fields.reason) }),
    ...(fields.warnings && { warnings: fields.warnings.map(masked) }),
    ...(fields.source !== undefined && { source: masked(fields.source) }),
    ...(fields.version !== undefined && { version: masked(fields.version) }),
    ...(fields.transport !== undefined && { transport: masked(fields.transport) }),
    ...(fields.slots && {
      slots: fields.slots.map((slot) => ({
        ...slot,
        name: masked(slot.name),
        kind: masked(slot.kind),
        variable: masked(slot.variable),
      })),
    }),
  };
}

const CONFIG_BYTES = 1024 ** 2;

interface Place {
  readonly settings?: string;
  /** Each group is an independent instruction source. Its first existing file takes precedence. */
  readonly instructions: readonly (readonly string[])[];
  readonly rules?: string;
  readonly login?: readonly string[];
  readonly memory?: (root: string) => boolean;
}

export const LIBRARY_PLACES: Readonly<Record<AgentCli, Place>> = {
  claude: {
    settings: "settings.json",
    instructions: [["CLAUDE.md"]],
    login: [".credentials.json"],
    memory: (root) => projectMemory(join(root, "projects")),
  },
  codex: {
    settings: "config.toml",
    // Codex reads AGENTS.override.md instead of AGENTS.md when both exist.
    instructions: [["AGENTS.override.md", "AGENTS.md"]],
    login: ["auth.json"],
    memory: (root) => existsSync(join(root, "memories_1.sqlite")),
  },
  grok: {
    settings: "config.toml",
    instructions: [["AGENTS.md"]],
    login: ["auth.json"],
    memory: (root) => existsSync(join(root, "memory")),
  },
  t3: { instructions: [] },
  antigravity: { instructions: [], rules: "rules" },
  pi: {
    instructions: [
      ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"],
      ["SYSTEM.md"],
      ["APPEND_SYSTEM.md"],
    ],
  },
  "oh-my-pi": { instructions: [["AGENTS.md"], ["RULES.md"], ["SYSTEM.md"], ["SYSTEM_TEMPLATE.md"]], rules: "rules" },
};

const GEMINI_PLACE: Place = {
  instructions: [["AGENTS.md"], ["GEMINI.md"], ["config/AGENTS.md"], ["config/GEMINI.md"]],
  rules: "config/rules",
};

function ruleFile(cli: AgentCli, rel: string): boolean {
  return (
    (cli === "antigravity" && /^(?:config\/)?rules\/[^/]+\.md$/i.test(rel)) ||
    (cli === "oh-my-pi" && /^rules\/[^/]+\.mdc?$/i.test(rel))
  );
}

/** Where a library key may point in a root of this CLI: a file, a skill directory, or nothing. */
export function libraryPlace(cli: AgentCli, rel: string): "file" | "skill" | "command" | "mcp" | undefined {
  const place = LIBRARY_PLACES[cli];

  if (cli === "claude" && /^\.claude\.json#mcp\/[A-Za-z0-9_-]+$/.test(rel)) return "mcp";

  if (cli === "codex" && /^config\.toml#mcp\/[A-Za-z0-9_-]+$/.test(rel)) return "mcp";

  if (place.instructions.some((names) => names.includes(rel)) || ruleFile(cli, rel)) return "file";

  if (cli === "antigravity" && GEMINI_PLACE.instructions.some((files) => files.includes(rel))) return "file";

  if (cli === "antigravity" && /^config\/skills\/[^/]+$/.test(rel)) return "skill";

  if (cli === "pi" && (rel === "skills" || /^skills\/(?:[^/]+\/)*[^/]+$/.test(rel))) return "skill";

  if (/^skills\/[^/]+$/.test(rel)) return "skill";

  if (cli === "claude" && /^commands\/(?:[^/]+\/)*[^/]+\.md$/i.test(rel)) return "command";

  if (cli === "codex" && /^prompts\/[^/]+\.md$/i.test(rel)) return "command";

  return undefined;
}

/** Makes items of one root: each with a signed key to `rel`, or to `<settings>#<name>` for what is no file. */
export function itemMaker(root: ImportRootPath, key: Buffer, masker: Masker): MakeItem {
  const settings = LIBRARY_PLACES[root.agentCli].settings;

  return (rel, fields, binding) => ({
    // A setting names its file and itself (`settings.json#model`): one key per item, never readable as a file.
    sourceKey: signSourceKey(key, root, join(root.path, rel || `${settings}#${fields.name}`), binding),
    agentCli: root.agentCli,
    rootId: root.id,
    ...maskedFields(fields, masker),
  });
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function scanLibrary(root: ImportRootPath, key: Buffer, masker: Masker, gemini = false): LibraryItemInit[] {
  const place = gemini ? GEMINI_PLACE : LIBRARY_PLACES[root.agentCli];
  const items: LibraryItemInit[] = [];
  const item = itemMaker(root, key, masker);

  const config = place.settings && readConfig(root, place.settings);

  if (config) {
    for (const fact of SETTINGS[root.agentCli]?.(config) ?? []) {
      items.push(
        item(`${place.settings}#${fact.name}`, {
          kind: "setting",
          name: fact.name,
          value: fact.value,
          detail: fact.detail,
          digest: sha256(fact.value),
          reason: fact.reason,
        }),
      );
    }

    for (const out of leftOut(root.agentCli, config))
      items.push(item("", { kind: "setting", name: out.name, reason: out.reason }));
  }

  const piFiles =
    root.agentCli === "pi"
      ? new Set(directoryEntries({ root: root.path, path: root.path }).map((entry) => entry.name))
      : undefined;

  for (const names of place.instructions)
    items.push(...instructions(root, piFiles ? names.filter((name) => piFiles.has(name)) : names, masker, item));

  if (place.rules)
    for (const entry of directoryEntries({ root: root.path, path: join(root.path, place.rules) })) {
      const rel = `${place.rules}/${entry.name}`;

      if (entry.isFile() && !entry.name.startsWith(".") && ruleFile(root.agentCli, rel))
        items.push(...instructions(root, [rel], masker, item));
    }

  if (place.login?.some((name) => existsSync(join(root.path, name))))
    items.push(
      item("", { kind: "setting", name: "Login", reason: "Canopy uses the login of each provider instance." }),
    );

  if (place.memory?.(root.path))
    items.push(item("", { kind: "setting", name: "Memory", reason: "CLI memory stays out of Canopy threads." }));

  return items;
}

function instructions(
  root: ImportRootPath,
  names: readonly string[],
  masker: Masker,
  item: MakeItem,
): LibraryItemInit[] {
  const found = names.flatMap((name) => {
    const file = readInstructionFile({ root: root.path, path: join(root.path, name) });

    return file ? [{ name, ...file }] : [];
  });

  return found.map(({ name, text, bytes, reason }, index) => {
    const warnings = /^@\S+/m.test(text) ? ["Canopy doesn't follow @ imports in this file."] : [];
    let secrets = 0;
    maskText(text, masker, () => (secrets += 1));

    if (secrets > 0)
      warnings.push(`Canopy masks ${secrets} possible ${secrets === 1 ? "secret" : "secrets"} in this file.`);

    return item(name, {
      kind: "instruction",
      name,
      detail: name,
      digest: sha256(text),
      bytes: BigInt(bytes),
      reason: index > 0 ? `${found[0]!.name} takes its place in this CLI.` : reason,
      warnings,
    });
  });
}

/** A small file at a fixed place of the root, read without following links; undefined when absent or unreadable. */
export function readText(root: ImportRootPath, rel: string, max: number): string | undefined {
  return readSourceText({ root: root.path, path: join(root.path, rel) }, max);
}

export function readConfig(root: ImportRootPath, rel: string): JsonObject | undefined {
  const text = readText(root, rel, CONFIG_BYTES);

  if (text === undefined) return undefined;

  try {
    return decodeJsonObject(rel.endsWith(".toml") ? Bun.TOML.parse(text) : JSON.parse(text));
  } catch {
    return undefined;
  }
}

function projectMemory(projects: string): boolean {
  try {
    return readdirSync(projects).some((dir) => existsSync(join(projects, dir, "memory")));
  } catch {
    return false;
  }
}
