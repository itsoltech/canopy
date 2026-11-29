import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { isHarness } from "@canopy/domain/harnesses";
import { PROJECT_AGENT_ROLE_SLUG } from "@canopy/domain/project-agent-role-slug";
import { Predicate, Schema } from "effect";
import { Buffer, isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";

export const MAX_ROLE_BYTES = 64 * 1024;

const Metadata = Schema.Record(Schema.String, Schema.Json);
const decodeMetadata = Schema.decodeUnknownSync(Metadata);

type Metadata = typeof Metadata.Type;

const fields = new Set([
  "name",
  "description",
  "model",
  "effort",
  "provider",
  "canopy",
  "mainAgent",
  "subagent",
  "tools",
  "disallowedTools",
  "skills",
]);

type Document = {
  role: ui.ProjectAgentRole;
  metadata: Metadata;
};

export class RoleDocumentError extends Error {}

function text(metadata: Metadata, key: string, limit: number, required = false): string {
  const value = metadata[key];

  if (value === undefined && !required) return "";

  if (!Predicate.isString(value) || value.includes("\0") || value.length > limit || (required && !value.trim()))
    throw new RoleDocumentError(
      required
        ? `Set ${key} to nonempty text of up to ${limit} characters.`
        : `Use up to ${limit} characters for ${key}.`,
    );

  return value.trim();
}

function enabled(metadata: Metadata, key: string): boolean {
  const value = metadata[key];

  if (value === undefined) return true;

  if (!Predicate.isBoolean(value)) throw new RoleDocumentError(`Set ${key} to true or false.`);

  return value;
}

function configuredProvider(metadata: Metadata, canopy: Metadata): string {
  const configured = text(canopy, "provider", 192);
  const legacy = text(metadata, "provider", 192);

  if (configured && legacy && configured !== legacy)
    throw new RoleDocumentError("Use a single provider binding in canopy.provider.");
  const value = configured || legacy;

  if (!value || value === "inherit") return "";
  const [name = "", profile = "native", extra] = value.split(":");
  const harness = name.toLowerCase();

  if (extra !== undefined || !isHarness(harness) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(profile))
    throw new RoleDocumentError("Choose a provider instance such as CLAUDE:native for canopy.provider.");

  return `${harness.toUpperCase()}:${profile}`;
}

function metadataOf(yaml: string): Metadata {
  try {
    return decodeMetadata(Bun.YAML.parse(yaml));
  } catch {
    throw new RoleDocumentError("Use a single YAML mapping in the role frontmatter.");
  }
}

function canopyMetadata(metadata: Metadata) {
  if (!Object.hasOwn(metadata, "canopy")) return {};

  try {
    return decodeMetadata(metadata["canopy"]);
  } catch {
    throw new RoleDocumentError("Use a YAML mapping for canopy settings.");
  }
}

function policyValues(metadata: Metadata, key: string): string[] {
  if (!Object.hasOwn(metadata, key)) return [];
  const value = metadata[key];
  const list = Predicate.isString(value) ? value.split(",") : value;

  if (!Array.isArray(list) || list.length > 128)
    throw new RoleDocumentError(`Set ${key} to a list of names or comma-separated names.`);

  return list.map((item) => {
    if (!Predicate.isString(item) || !item.trim() || item.length > 256 || /[\r\n\0]/.test(item))
      throw new RoleDocumentError(`Set each entry in ${key} to a nonempty name.`);

    return item.trim();
  });
}

function launchError(metadata: Metadata, canopy: Metadata): string {
  const unsupported = [
    ...Object.keys(metadata).filter((key) => !fields.has(key)),
    ...Object.keys(canopy)
      .filter((key) => key !== "provider")
      .map((key) => `canopy.${key}`),
  ];

  if (!unsupported.length) return "";
  const names = unsupported.slice(0, 8).map((key) => (/^[\w.-]{1,64}$/.test(key) ? key : "unrecognized field"));
  const suffix = unsupported.length > names.length ? " and other fields" : "";

  return `Canopy cannot apply these role settings: ${names.join(", ")}${suffix}. Review the definition in its source file.`;
}

export function parseRoleDocument(content: Buffer, slug: string, path: string): Document {
  if (content.length > MAX_ROLE_BYTES) throw new RoleDocumentError("Keep the Markdown file under 64 KiB.");

  if (!isUtf8(content)) throw new RoleDocumentError("Save the Markdown file as UTF-8.");
  const markdown = content.toString("utf8");
  const opening = /^(?:\uFEFF)?---[ \t]*\r?\n/.exec(markdown);

  if (!opening) throw new RoleDocumentError("Start the file with YAML frontmatter between --- lines.");
  const remainder = markdown.slice(opening[0].length);
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(remainder);

  if (!end) throw new RoleDocumentError("Close the YAML frontmatter with a --- line.");
  const metadata = metadataOf(remainder.slice(0, end.index));
  const canopy = canopyMetadata(metadata);
  const model = text(metadata, "model", 192);
  const effort = text(metadata, "effort", 64);
  const instructions = remainder.slice(end.index + end[0].length);

  if (instructions.includes("\0")) throw new RoleDocumentError("Remove null characters from the instructions.");
  const hasTools = Object.hasOwn(metadata, "tools");
  const tools = policyValues(metadata, "tools");
  const disallowedTools = policyValues(metadata, "disallowedTools");
  const skills = policyValues(metadata, "skills");

  return {
    metadata,
    role: create(ui.ProjectAgentRoleSchema, {
      slug,
      path,
      name: text(metadata, "name", 128, true),
      description: text(metadata, "description", 2048, true),
      instructions,
      provider: configuredProvider(metadata, canopy),
      model: model === "inherit" ? "" : model,
      effort: effort === "inherit" ? "" : effort,
      mainAgent: enabled(metadata, "mainAgent"),
      subagent: enabled(metadata, "subagent"),
      launchError: launchError(metadata, canopy),
      revision: createHash("sha256").update(content).digest("hex"),
      agentToolPolicy:
        hasTools || disallowedTools.length || skills.length ? { hasTools, tools, disallowedTools, skills } : undefined,
    }),
  };
}

export function roleSlug(value: string): string {
  if (!PROJECT_AGENT_ROLE_SLUG.test(value))
    throw new RoleDocumentError("Choose a role slug with up to 64 lowercase letters or digits, separated by hyphens.");

  return value;
}

export function importSlug(name: string): string {
  return roleSlug(
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, ""),
  );
}

export function serializeRole(role: ui.ProjectAgentRole, current?: Document): Buffer {
  const {
    provider: _provider,
    model: _model,
    effort: _effort,
    canopy: _settings,
    ...metadata
  } = current?.metadata ?? {};

  const { provider: _binding, ...canopy } = canopyMetadata(current?.metadata ?? {});
  const settings = { ...canopy, ...(role.provider && { provider: role.provider }) };

  const next = {
    ...metadata,
    name: role.name.trim(),
    description: role.description.trim(),
    mainAgent: role.mainAgent,
    subagent: role.subagent,
    ...(role.model && { model: role.model.trim() }),
    ...(role.effort && { effort: role.effort.trim() }),
    ...(Object.keys(settings).length && { canopy: settings }),
  };

  const instructions =
    role.instructions && role.instructions !== current?.role.instructions && !role.instructions.endsWith("\n")
      ? `${role.instructions}\n`
      : role.instructions;

  const yaml = Bun.YAML.stringify(next, null, 2);

  return Buffer.from(`---\n${yaml}${yaml.endsWith("\n") ? "" : "\n"}---\n${instructions}`);
}
