import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { InvalidError } from "../errors.ts";
import { isAbsolutePath, pathStyle } from "../store/paths.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";
import { resolveScope, settingsJson, settingsProblem, type ResolvedScope } from "./settings.ts";

/** Worktree settings scopes (docs/worktrees.md): the owner's projects and workers, each inheriting the broader one. */

/** A scope names the owner's project and a worker the owner may use (empty = all). */
async function checkScope(host: WorktreeHost, projectId: string, workerId: string): Promise<void> {
  if (projectId) {
    const projects = await storeRun(host, (s) => s.listProjects(host.userId));

    if (!projects.some((p) => p.id === projectId && p.kind !== "scratch")) throw new InvalidError("project not found");
  }

  if (workerId && !(await host.workers()).some((w) => w.id === workerId && !w.nodeId))
    throw new InvalidError("worker not found");
}

export async function worktreeScope(host: WorktreeHost, projectId: string, workerId: string): Promise<ResolvedScope> {
  const rows = await storeRun(host, (s) => s.worktreeScopes(host.userId, projectId || null, workerId || null));

  return resolveScope(rows, projectId || null, workerId || null);
}

function scopeResponse(projectId: string, workerId: string, scope: ResolvedScope): ui.WorktreeSettingsResponse {
  return create(ui.WorktreeSettingsResponseSchema, {
    projectId,
    workerId,
    settings: scope.own,
    inherited: scope.inherited,
    effective: scope.effective,
    version: scope.version,
    inheritedSources: scope.inheritedSources,
  });
}

export async function getWorktreeSettings(
  host: WorktreeHost,
  request: ui.GetWorktreeSettingsRequest,
): Promise<ui.WorktreeSettingsResponse> {
  const projectId = request.projectId.toLowerCase();
  const workerId = request.workerId.toLowerCase();
  await checkScope(host, projectId, workerId);

  return scopeResponse(projectId, workerId, await worktreeScope(host, projectId, workerId));
}

export async function updateWorktreeSettings(
  host: WorktreeHost,
  request: ui.UpdateWorktreeSettingsRequest,
): Promise<ui.WorktreeSettingsResponse> {
  const projectId = request.projectId.toLowerCase();
  const workerId = request.workerId.toLowerCase();
  await checkScope(host, projectId, workerId);
  const settings = request.settings ?? create(ui.WorktreeSettingsSchema);
  const worker = (await host.workers()).find((w) => w.id === workerId);
  const style = pathStyle(worker?.os ?? "", settings.location ?? "");
  const problem = settingsProblem(settings, (path) => isAbsolutePath(path, style));

  if (problem) throw new InvalidError(problem);
  await storeRun(host, (s) =>
    s.saveWorktreeScope({
      ownerUserId: host.userId,
      projectId: projectId || null,
      workerId: workerId || null,
      settings: settingsJson(settings),
      expectedVersion: request.expectedVersion,
    }),
  );

  return getWorktreeSettings(host, create(ui.GetWorktreeSettingsRequestSchema, { projectId, workerId }));
}
