import { headLabel } from "@canopy/domain/git-heads";
import { useState } from "react";
import { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";

/** Where a new thread works (docs/worktrees.md): the checkout, a new worktree or an earlier one. */
export type WorkspaceChoice =
  | { readonly kind: "checkout" }
  | { readonly kind: "new" }
  | { readonly kind: "existing"; readonly worktree: ui.ThreadWorktree };

interface Picks {
  readonly workspaceKey: string;
  readonly choice?: WorkspaceChoice;
  readonly baseRef?: string;
}

/**
 * Show the workspace's last Git read immediately. Reopening the composer or picker checks it again while the
 * worker is online. Until you pick, the worktree settings' default mode (project × computer) decides.
 */
export function useWorkspaceDraft(workspace: ui.Workspace | undefined, online: boolean, checkoutHead?: ui.GitHead) {
  const { client } = useSession();
  const workspaceKey = workspace ? JSON.stringify([workspace.id, workspace.workerId, workspace.rootPath]) : "";
  const [picks, setPicks] = useState<Picks>();
  const canRead = Boolean(client && workspace && online);

  const query = useSharedQuery(
    `ListGitRefs:${workspaceKey}`,
    (signal) => client!.api.listGitRefs({ workspaceId: workspace!.id }, { signal }),
    canRead,
    0,
  );

  const refs = query.data;
  const available = Boolean(refs?.supported && refs.refs?.isRepo);
  const gitRefs = available ? refs?.refs : undefined;
  const own = picks?.workspaceKey === workspaceKey ? picks : undefined;

  const knownBranch =
    checkoutHead && (!query.loaded || (available && checkoutHead.detachedCommit)) ? headLabel(checkoutHead) : "";

  const choice: WorkspaceChoice = !available
    ? { kind: "checkout" }
    : (own?.choice ??
      (refs?.settings?.defaultMode === ui.WorkspaceMode.NEW_WORKTREE ? { kind: "new" } : { kind: "checkout" }));

  const baseRef = own?.baseRef || gitRefs?.defaultBranch || "";

  return {
    workspaceKey,
    available,
    canPick: available && online,
    loading:
      canRead && !query.loaded && (query.loading || !query.error) && Boolean(workspace?.gitOrigin || knownBranch),
    refresh() {
      if (canRead && !query.loading) void query.reload().catch(() => {});
    },
    gitRefs,
    worktrees: available ? (refs?.worktrees ?? []) : [],
    choice,
    baseRef,
    /** The branch shown next to the workspace pill (editable only for a new worktree). */
    branch:
      choice.kind === "existing"
        ? headLabel(choice.worktree)
        : choice.kind === "new"
          ? baseRef
          : gitRefs?.currentBranch || knownBranch,
    choose: (next: WorkspaceChoice) => setPicks({ ...own, workspaceKey, choice: next }),
    chooseBase: (ref: string) => setPicks({ ...own, workspaceKey, baseRef: ref }),
    /** CreateThread's workspace fields. */
    form:
      choice.kind === "new"
        ? { workspaceMode: ui.WorkspaceMode.NEW_WORKTREE, baseRef, worktreeId: "" }
        : choice.kind === "existing"
          ? { workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE, baseRef: "", worktreeId: choice.worktree.id }
          : { workspaceMode: ui.WorkspaceMode.CHECKOUT, baseRef: "", worktreeId: "" },
  };
}

export type WorkspaceDraft = ReturnType<typeof useWorkspaceDraft>;
