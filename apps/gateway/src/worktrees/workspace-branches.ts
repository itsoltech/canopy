import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { ownWorkspace } from "./workspace.ts";
import { discoverWorkspace, mergeWorktrees } from "./discovery.ts";
import { branchSwitchReason, listCheckoutBranches, switchCheckoutBranch } from "./branch-checkout.ts";
import { InvalidError } from "../errors.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";

/** Resolve ids against fresh Git discovery, without adopting an external worktree during a read or switch. */
export class WorkspaceBranches {
  constructor(readonly host: WorktreeHost) {}

  async #target(request: ui.WorkspaceBranchesRequest | ui.SwitchWorkspaceBranchRequest) {
    const { workspace, project } = await ownWorkspace(this.host, request.workspaceId);
    const owner = this.host.userId;

    if (project.kind === "scratch") throw new InvalidError("workspace not found");

    const target = {
      worker_id: workspace.workerId,
      cwd: workspace.rootPath,
      worktree_id: null,
      workspaceRepo: workspace.rootPath,
    };

    if (!request.worktreeId) return target;
    const rows = await storeRun(this.host, (s) => s.listWorktrees(owner, project.id, workspace.workerId, workspace.id));
    const discovered = await discoverWorkspace(this.host, workspace, true);

    if (!discovered || discovered.worktreesDetail)
      throw new InvalidError(discovered?.worktreesDetail || "Update and reconnect this computer to select a worktree.");
    const selected = mergeWorktrees(rows, discovered, workspace).find((tree) => tree.id === request.worktreeId);

    if (!selected || selected.unavailableReason || selected.locked || selected.prunable || selected.missing)
      throw new InvalidError(selected?.unavailableReason || "Worktree unavailable. Refresh and choose a worktree.");
    const registered = rows.find((row) => row.id === selected.id);

    return { ...target, cwd: selected.path, worktree_id: registered?.id ?? null };
  }

  async list(request: ui.WorkspaceBranchesRequest): Promise<ui.ListGitRefsResponse> {
    const { workspace } = await ownWorkspace(this.host, request.workspaceId);
    const detail = branchSwitchReason(this.host, workspace.workerId, false, true);

    if (detail) return create(ui.ListGitRefsResponseSchema, { detail });
    const target = await this.#target(request);

    return listCheckoutBranches(this.host, target.worker_id, target.cwd);
  }

  async switch(request: ui.SwitchWorkspaceBranchRequest): Promise<ui.SwitchWorkspaceBranchResponse> {
    const target = await this.#target(request);

    const detail = await switchCheckoutBranch(this.host, target, request, {
      id: request.workspaceId,
      worktreeId: request.worktreeId,
      rootPath: target.workspaceRepo,
    });

    const listed = await listCheckoutBranches(this.host, target.worker_id, target.cwd);

    return create(ui.SwitchWorkspaceBranchResponseSchema, { refs: listed.refs, detail });
  }
}
