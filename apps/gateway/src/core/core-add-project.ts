import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { NotFound } from "../store/index.ts";
import { isAbsolutePath, pathKey, pathStyle } from "../store/paths.ts";
import { coreState, InvalidError, UnavailableError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { coreRun } from "./core-broadcast.ts";
import { coreWorkerQuery } from "./core-mentions.ts";
import { corePublishProject } from "./core-projects.ts";
import { cacheWorkspaceOrigin } from "./workspace-origins.ts";
import { coreWorkers } from "./core-providers.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { configLock } from "../config-sync/persistence.ts";
import { safeCloneUrl } from "@canopy/domain/clone-url";
import { coreCloneRepository, type CloneObserver } from "./core-clone.ts";

export { CLONE_COMMAND_TIMEOUT_MS } from "@canopy/domain/clone-progress";

const importedDirectory = (request: ui.AddProjectRequest) =>
  request.source.case === "directoryPath" && !request.projectId && request.displayName !== undefined;

const PROJECT_SOURCES = "project_sources";
const adding = new WeakMap<GatewayCore, Set<string>>();

/** The last segment of a worker path (`/home/me/GIT/canopy/` → `canopy`), for the new project's name. */
const directoryName = (path: string) =>
  path
    .replace(/[/\\]+$/, "")
    .split(/[/\\]/)
    .pop() || path;

/**
 * A directory on one of this gateway's workers becomes a project workspace (docs/linked-computers.md, "Dodawanie
 * projektu na dowolnym komputerze"): an existing directory, a new one with `git init`, or a clone. A linked computer
 * reaches this through the routed `AddProject` call, so it always runs at the worker's home, owner-scoped.
 * A directory whose git origin matches exactly one project here joins it instead of creating a duplicate.
 */
export async function coreAddProject(
  core: GatewayCore,
  input: ui.AddProjectRequest,
  observer?: CloneObserver,
): Promise<ui.AddProjectResponse> {
  const request = { ...input, projectId: input.projectId.toLowerCase(), workerId: input.workerId.toLowerCase() };
  const key = `${request.projectId}:${request.workerId}`;
  const active = adding.get(core) ?? new Set<string>();

  if (request.projectId && active.has(key))
    throw new InvalidError("A workspace is already being added on this worker.");
  adding.set(core, active);
  active.add(key);

  try {
    return await addProject(core, request, importedDirectory(request) ? "inventory" : "manual", observer);
  } finally {
    active.delete(key);
  }
}

/** CLI transcripts may use a symlink spelling. T3 inventory directories have already been resolved on the worker. */
export function probeImportDirectory(core: GatewayCore, workerId: string, directory: string, sourceName?: string) {
  const request = create(ui.AddProjectRequestSchema, {
    workerId: workerId.toLowerCase(),
    source: { case: "directoryPath", value: directory },
    displayName: sourceName ?? directoryName(directory),
  });

  return probeProject(core, request, sourceName !== undefined ? "inventory" : "history");
}

/** Saves a probed import directory without asking the worker, so import planning can run in one transaction. */
export function saveImportDirectory(core: GatewayCore, probed: ProbedProject) {
  return saveWorkspace(core, probed.request, probed.worker, probed.directory, probed.origin);
}

/** What the worker answered about a project's directory. */
export interface ProbedProject {
  readonly request: ui.AddProjectRequest;
  readonly worker: ui.Worker;
  readonly directory: string;
  readonly origin: string;
}

async function addProject(
  core: GatewayCore,
  request: ui.AddProjectRequest,
  placement: "inventory" | "history" | "manual",
  observer?: CloneObserver,
): Promise<ui.AddProjectResponse> {
  const probed = await probeProject(core, request, placement, observer);

  return saveWorkspace(core, request, probed.worker, probed.directory, probed.origin, observer);
}

async function probeProject(
  core: GatewayCore,
  request: ui.AddProjectRequest,
  placement: "inventory" | "history" | "manual",
  observer?: CloneObserver,
): Promise<ProbedProject> {
  const selected = request.projectId
    ? (await core.overview()).projects.find((p) => p.id === request.projectId)
    : undefined;

  if (request.projectId && !selected) throw new NotFound("project not found");

  if (selected?.kind === "scratch") throw new InvalidError("scratch workspaces are managed automatically");

  if (selected?.workspaces.some((w) => w.workerId === request.workerId))
    throw new InvalidError("This project already has a workspace on this worker.");
  const worker = (await coreWorkers(core)).find((w) => w.id === request.workerId);

  if (!worker || (importedDirectory(request) && !worker.owned)) throw new NotFound("worker not found");
  const connection = core.link.connections.get(worker.id);

  if (!connection?.isOpen) throw new UnavailableError(`${worker.name} is offline`);
  const source = request.source;

  if (source.case === "clone") {
    const checked = safeCloneUrl(source.value.url);

    if ("message" in checked) throw new InvalidError(checked.message);
    source.value.url = checked.url;
  }

  if (source.case !== "directoryPath" && source.case !== "init" && source.case !== "clone")
    throw new InvalidError("Choose a directory, a new project or a Git URL");

  if (source.case !== "directoryPath" && !connection.hello.capabilities.includes(PROJECT_SOURCES))
    throw new InvalidError(`Update Canopy on ${worker.name} to create projects there`);
  const style = (path: string) => pathStyle(worker.os, path);
  const requested = source.case === "directoryPath" ? source.value : source.value.parentPath;

  if (!isAbsolutePath(requested, style(requested))) throw new InvalidError("Choose an absolute directory path");

  let directory: string;

  if (source.case === "directoryPath")
    directory =
      (await coreWorkerQuery(core, worker.id, { case: "listDirectory", value: { path: source.value } }, 15_000))
        .directoryPath || source.value;
  else if (source.case === "clone") directory = await coreCloneRepository(core, worker.id, source.value, observer);
  else
    directory = (
      await coreWorkerQuery(
        core,
        worker.id,
        {
          case: "initRepository",
          value: { parentPath: source.value.parentPath, name: source.value.name },
        },
        30_000,
      )
    ).directoryPath;

  if (
    placement === "inventory" &&
    pathKey(directory, style(directory), worker.os) !== pathKey(requested, style(requested), worker.os)
  )
    throw new InvalidError("The project directory changed since the scan. Scan again.");

  const origin =
    placement !== "history" && connection.hello.capabilities.includes("workspace_origin")
      ? await coreWorkerQuery(core, worker.id, { case: "readWorkspaceOrigin", value: { repoPath: directory } }, 5_000)
          .then((result) => result.workspaceOrigin)
          // Project creation can proceed without a Git origin.
          .catch(() => "")
      : "";

  return { request, worker, directory, origin };
}

function saveWorkspace(
  core: GatewayCore,
  request: ui.AddProjectRequest,
  worker: ui.Worker,
  directory: string,
  origin: string,
  observer?: CloneObserver,
) {
  const { source } = request;

  return core[coreState].actions.transaction(async () => {
    observer?.signal.throwIfAborted();
    const userId = core[coreState].options.userId;
    await core[coreState].actions.run(Effect.flatMap(SqlClient.SqlClient, (sql) => configLock(sql, userId)));
    const overview = await core.overview();

    if (!overview.workers.some((w) => w.id === worker.id && (!importedDirectory(request) || w.owned)))
      throw new NotFound("worker not found");
    const projects = overview.projects.filter((p) => p.kind !== "scratch");

    const keyOf = (path: string) => pathKey(path, pathStyle(worker.os, directory), worker.os);
    const key = keyOf(directory);

    for (const project of projects) {
      const workspace = project.workspaces.find((w) => w.workerId === worker.id && keyOf(w.rootPath) === key);

      if (!workspace) continue;

      if (importedDirectory(request))
        return create(ui.AddProjectResponseSchema, { project, workspace, attached: true });
      throw new InvalidError(`This directory is already in “${project.name}”.`);
    }

    // The same rule as the merged pickers: every workspace of the project knows this one origin.
    const matches = origin ? await coreRun(core, (s) => s.projectsWithOrigin(userId, origin)) : [];

    const attachTo = request.projectId
      ? projects.find((p) => p.id === request.projectId)
      : matches.length === 1
        ? projects.find((p) => p.id === matches[0]!.id)
        : undefined;

    if (request.projectId && !attachTo) throw new NotFound("project not found");

    if (request.projectId && attachTo?.workspaces.some((w) => w.workerId === worker.id))
      throw new InvalidError("This project already has a workspace on this worker.");
    const name = (source.case === "directoryPath" && request.displayName?.trim()) || directoryName(directory);
    const project = attachTo ?? (await coreRun(core, (s) => s.createProject(userId, name)));

    const workspace = await coreRun(core, (s) =>
      s.createWorkspace({ projectId: project.id, workerId: worker.id, rootPath: directory, label: worker.name }),
    );

    if (origin) {
      await coreRun(core, (s) => s.setWorkspaceOrigin(userId, workspace, origin));
      workspace.gitOrigin = origin;
      cacheWorkspaceOrigin(core, workspace, Promise.resolve(origin));
    }

    await corePublishProject(core, project.id);
    const current = (await core.overview()).projects.find((p) => p.id === project.id) ?? project;

    return create(ui.AddProjectResponseSchema, { project: current, workspace, attached: Boolean(attachTo) });
  });
}
