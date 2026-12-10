import { create, toBinary } from "@bufbuild/protobuf";
import {
  ui,
  ProjectAgentRoleDocumentPageSchema,
  ProjectAgentRoleDocumentSchema,
  type ProjectAgentRoleImport,
  type ProjectAgentRolesOperation,
  type ProjectAgentRolesQuery,
} from "@canopy/contracts";
import { lstatSync } from "node:fs";
import { isAbsolute } from "node:path";
import { Buffer } from "node:buffer";
import { withSkillDirectory, type SkillDirectory } from "../agent-environment/skill-directory.ts";
import { CommandError, type CommandOutput } from "../runtime/host-types.ts";
import { checkRoleLocation, writeRoleFile } from "./atomic-write.ts";
import {
  MAX_ROLE_BYTES,
  RoleDocumentError,
  importSlug,
  parseRoleDocument,
  roleSlug,
  serializeRole,
} from "@canopy/domain/project-agent-role-markdown";

const folder = ".agents/agents";
const MAX_ENTRIES = 512;
const MAX_RESULT_BYTES = 2 * 1024 * 1024;

type Catalog = {
  roles: ui.ProjectAgentRole[];
  issues: ui.ProjectAgentRoleIssue[];
};

const empty = (): Catalog => ({ roles: [], issues: [] });

function unsafe(path: string): RoleDocumentError {
  return new RoleDocumentError(`Use a regular file or directory without links at ${path}.`);
}

function withChild<T>(parent: SkillDirectory, name: string, run: (child: SkillDirectory) => T, creating = false) {
  checkRoleLocation(parent);
  const existing = parent.entry(name);

  if (!existing && !creating) return undefined;

  if (existing && existing.kind !== "directory") throw unsafe(name);
  const child = parent.child(name, creating && !existing);

  try {
    checkRoleLocation(child);

    return run(child);
  } finally {
    child.close();
  }
}

function readFile(parent: SkillDirectory, name: string) {
  checkRoleLocation(parent);
  const entry = parent.entry(name);

  if (!entry) return undefined;

  if (entry.kind !== "file") throw unsafe(name);

  try {
    const { content } = parent.readFile(name, entry, MAX_ROLE_BYTES);
    checkRoleLocation(parent);

    return content;
  } catch (error) {
    if (error instanceof CommandError) throw error;

    throw new RoleDocumentError("Could not read the role. Use a regular UTF-8 file of up to 64 KiB without links.");
  }
}

function readRole(directory: SkillDirectory, slug: string) {
  roleSlug(slug);
  const flat = `${slug}.md`;
  const bundled = `${slug}/agent.md`;
  const file = readFile(directory, flat);
  const nested = withChild(directory, slug, (child) => readFile(child, "agent.md"));

  if (file && nested) throw new RoleDocumentError(`Keep a single definition for ${slug}. Both role paths exist.`);
  const content = file ?? nested;

  if (!content) return undefined;
  const path = `${folder}/${file ? flat : bundled}`;

  return { content, document: parseRoleDocument(content, slug, path), flat: file !== undefined };
}

function addIssue(output: Pick<Catalog, "issues">, path: string, message: string, slug = "") {
  output.issues.push(create(ui.ProjectAgentRoleIssueSchema, { path, message, slug }));
}

function catalogEntries(directory: SkillDirectory) {
  checkRoleLocation(directory);
  let count = 0;

  const names = directory.names(MAX_ENTRIES, () => {
    if (++count > MAX_ENTRIES) throw new RoleDocumentError("Keep at most 512 entries in .agents/agents.");
  });

  const candidates = new Map<string, string>();

  for (const name of names) {
    if (name.endsWith(".md")) {
      candidates.set(name.slice(0, -3), name);
      continue;
    }

    const entry = directory.entry(name);

    if (entry?.kind === "directory" || entry?.kind === "link") candidates.set(name, `${name}/agent.md`);
  }

  checkRoleLocation(directory);

  return candidates;
}

// Sixteen definitions fit in one MiB even when each one reaches the per-file limit.
const DOCUMENT_PAGE_SIZE = 16;

function readDocuments(directory: SkillDirectory, cursor: string) {
  const page = create(ProjectAgentRoleDocumentPageSchema);
  const entries = catalogEntries(directory);
  const candidates = [...entries.keys()].sort().filter((slug) => !cursor || slug > cursor);
  const selected = candidates.slice(0, DOCUMENT_PAGE_SIZE);

  for (const slug of selected) {
    try {
      const source = readRole(directory, slug);

      if (source)
        page.documents.push(
          create(ProjectAgentRoleDocumentSchema, {
            slug,
            path: source.document.role.path,
            markdown: source.content,
          }),
        );
    } catch (cause) {
      if (!(cause instanceof RoleDocumentError)) throw cause;
      addIssue(page, `${folder}/${entries.get(slug)}`, cause.message, slug);
    }
  }

  if (candidates.length > selected.length) page.nextCursor = selected.at(-1)!;

  return page;
}

function listRoles(directory: SkillDirectory, query: ProjectAgentRolesQuery): Catalog {
  const output = empty();
  const candidates = query.slug ? [[roleSlug(query.slug), `${query.slug}.md`] as const] : catalogEntries(directory);
  let includedBytes = 0;

  for (const [slug, path] of candidates) {
    try {
      const source = readRole(directory, slug);

      if (!source) continue;
      const role = source.document.role;

      if (query.metadataOnly) {
        role.instructions = "";
        role.revision = "";
      }

      includedBytes += toBinary(ui.ProjectAgentRoleSchema, role).length;

      if (includedBytes > MAX_RESULT_BYTES) {
        addIssue(output, folder, "The role catalog exceeded 2 MiB. Reduce the size of the definitions.");
        break;
      }

      output.roles.push(role);
    } catch (cause) {
      if (cause instanceof CommandError) throw cause;
      addIssue(
        output,
        `${folder}/${path}`,
        cause instanceof RoleDocumentError ? cause.message : "Could not inspect the role's files.",
        slug,
      );
    }
  }

  return output;
}

function saveRole(directory: SkillDirectory, role: ui.ProjectAgentRole): Catalog {
  const slug = roleSlug(role.slug);
  const current = readRole(directory, slug);
  const content = serializeRole(role, current?.document);
  const document = parseRoleDocument(content, slug, current?.document.role.path ?? `${folder}/${slug}.md`);

  if (current?.content.equals(content)) return { roles: [current.document.role], issues: [] };

  if (!role.revision && current) throw conflict("A role with this slug already exists. Open it before editing.");

  if (role.revision && current?.document.role.revision !== role.revision)
    throw conflict("The role changed or was removed. Refresh it before saving.");

  const verify = () => {
    if (readRole(directory, slug)?.document.role.revision !== current?.document.role.revision)
      throw conflict("The role changed while saving. Refresh it and try again.");
  };

  if (!current || current.flat) writeRoleFile(directory, `${slug}.md`, content, Boolean(current), verify);
  else {
    withChild(directory, slug, (child) => writeRoleFile(child, "agent.md", content, true, verify));
  }

  return { roles: [document.role], issues: [] };
}

function conflict(message: string) {
  return new CommandError("ROLE_CONFLICT", message, true);
}

function prepareImport(request: ProjectAgentRoleImport) {
  const content = Buffer.from(request.markdown);
  const document = parseRoleDocument(content, "", "");
  const slug = request.slug ? roleSlug(request.slug) : importSlug(document.role.name);

  return { slug, content, document };
}

function importRole(directory: SkillDirectory, { slug, content, document }: ReturnType<typeof prepareImport>): Catalog {
  const current = readRole(directory, slug);

  if (current?.content.equals(content)) return { roles: [current.document.role], issues: [] };

  if (current) throw conflict("A role with this slug already exists. Choose a different slug before importing.");

  writeRoleFile(directory, `${slug}.md`, content, false, () => {
    if (readRole(directory, slug)) throw conflict("A role with this slug already exists.");
  });

  document.role.slug = slug;
  document.role.path = `${folder}/${slug}.md`;

  return { roles: [document.role], issues: [] };
}

export function runProjectAgentRoles(
  { checkout, action }: ProjectAgentRolesOperation,
  checkCwd: (checkout: string) => void,
): CommandOutput {
  if (!isAbsolute(checkout) || checkout.includes("\0"))
    throw new CommandError("ROLE_CHECKOUT_INVALID", "Choose a project checkout to access its agent roles.", true);

  try {
    if (
      action.case === "readDocuments" &&
      action.value.skipMissingWorktree &&
      !lstatSync(checkout, { throwIfNoEntry: false })
    )
      return { projectAgentRoleDocuments: create(ProjectAgentRoleDocumentPageSchema) };

    checkCwd(checkout);

    switch (action.case) {
      case "readDocuments":
        return {
          projectAgentRoleDocuments:
            inRoleFolder(checkout, (directory) => readDocuments(directory, action.value.cursor)) ??
            create(ProjectAgentRoleDocumentPageSchema),
        };
      case "list":
        return {
          projectAgentRoles: inRoleFolder(checkout, (directory) => listRoles(directory, action.value)) ?? empty(),
        };
      case "save": {
        const role = action.value;
        const slug = roleSlug(role.slug);
        parseRoleDocument(serializeRole(role), slug, "");
        const result = inRoleFolder(checkout, (directory) => saveRole(directory, role), !role.revision);

        if (!result) throw conflict("The role was removed. Refresh it before saving.");

        return { projectAgentRoles: result };
      }

      case "importMarkdown": {
        const input = prepareImport(action.value);

        return {
          projectAgentRoles: inRoleFolder(checkout, (directory) => importRole(directory, input), true) ?? empty(),
        };
      }

      default:
        throw new RoleDocumentError("Choose an agent role operation.");
    }
  } catch (cause) {
    if (cause instanceof CommandError) throw cause;

    if (cause instanceof RoleDocumentError) {
      if (action.case === "list") {
        const output = empty();
        addIssue(output, folder, cause.message, action.value.slug);

        return { projectAgentRoles: output };
      }

      throw new CommandError("ROLE_INVALID", cause.message, true);
    }

    throw new CommandError(
      "ROLE_IO_FAILED",
      "Could not access project agent roles. Check the checkout's permissions and its .agents/agents directory.",
      false,
    );
  }
}

function inRoleFolder<T>(checkout: string, run: (directory: SkillDirectory) => T, creating = false) {
  const project = withSkillDirectory(checkout, (root) => ({
    result: withChild(root, ".agents", (agents) => withChild(agents, "agents", run, creating), creating),
  }));

  if (!project) throw new RoleDocumentError("The project checkout is unavailable. Reopen the project and retry.");

  return project.result;
}
