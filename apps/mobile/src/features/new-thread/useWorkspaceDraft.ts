import { headLabel } from "@canopy/domain/git-heads";
import { create } from "@bufbuild/protobuf";
import type { DraftLocation } from "../drafts/DraftPlacement";
import { useState } from "react";
import { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useSharedQuery } from "../../state/queries";
import { useWorkspaceBranch } from "./useWorkspaceBranch";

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

function checkoutKey(workspace: ui.Workspace) {
  return JSON.stringify([workspace.id, workspace.workerId, workspace.rootPath]);
}

/**
 * Show the workspace's last Git read immediately. Reopening the composer or picker checks it again while the
 * worker is online. Until you pick, the worktree settings' default mode (project × computer) decides.
 */
export function useWorkspaceDraft(
  workspace: ui.Workspace | undefined,
  online: boolean,
  supportsWorktrees: boolean,
  checkoutHead: ui.GitHead | undefined,
  holdPlacement: () => void,
  locked: boolean,
  saved?: DraftLocation,
) {
  const { client, online: connected } = useSession();
  const workspaceKey = workspace ? checkoutKey(workspace) : "";
  const queryKey = `ListGitRefs:${workspaceKey}`;
  const [picks, setPicks] = useState<Picks>();
  const canRead = Boolean(client && workspace && online);

  const query = useSharedQuery(
    queryKey,
    (signal) => client!.api.listGitRefs({ workspaceId: workspace!.id }, { signal }),
    canRead,
    0,
  );

  const refs = query.data;
  const available = Boolean(refs?.supported && refs.refs?.isRepo);
  const gitRefs = available ? refs?.refs : undefined;

  const remembered =
    workspace && saved?.workspaceId === workspace.id && saved.workerId === workspace.workerId ? saved : undefined;

  const previous = remembered?.worktreeId;

  const prior: WorkspaceChoice | undefined = previous
    ? {
        kind: "existing",
        worktree:
          refs?.worktrees.find((item) => item.id === previous) ?? create(ui.ThreadWorktreeSchema, { id: previous }),
      }
    : previous === ""
      ? { kind: "checkout" }
      : remembered?.baseRef !== undefined
        ? { kind: "new" }
        : undefined;

  const own = picks?.workspaceKey === workspaceKey ? picks : { choice: prior, baseRef: remembered?.baseRef };

  const knownBranch =
    checkoutHead && (!query.loaded || (available && checkoutHead.detachedCommit)) ? headLabel(checkoutHead) : "";

  const picked = own?.choice;
  const worktrees = available ? (refs?.worktrees ?? []) : [];

  const selectedWorktree =
    picked?.kind === "existing"
      ? worktrees.find((w) => w.id === picked.worktree.id && !w.unavailableReason && !w.removedAt)
      : undefined;

  const worktreeUnavailable =
    (query.loaded || !!query.error) &&
    picked?.kind !== undefined &&
    picked.kind !== "checkout" &&
    (!available || (picked.kind === "existing" && !selectedWorktree));

  const waiting = canRead && !query.loaded && (query.loading || !query.error);

  const choice: WorkspaceChoice =
    picked ??
    (available && refs?.settings?.defaultMode === ui.WorkspaceMode.NEW_WORKTREE
      ? { kind: "new" }
      : { kind: "checkout" });

  const baseRef = own?.baseRef || gitRefs?.defaultBranch || "";
  const worktreeId = choice.kind === "existing" ? choice.worktree.id : "";
  const canPick = available && online && connected && !locked;
  const canSwitch = canPick && choice.kind !== "new" && !worktreeUnavailable;
  const branchSwitch = useWorkspaceBranch(workspace?.id ?? "", worktreeId, queryKey, canSwitch);

  return {
    workspaceKey,
    available,
    canPick,
    canSwitch,
    branchSwitch,
    // A new worktree would silently drop the local changes copied into this checkout.
    chooseCheckout(target: ui.Workspace) {
      setPicks({ workspaceKey: checkoutKey(target), choice: { kind: "checkout" } });
    },
    loading: waiting && Boolean(supportsWorktrees || workspace?.gitOrigin || knownBranch || prior),
    unavailableReason: worktreeUnavailable
      ? available
        ? "This worktree is unavailable. Choose another workspace."
        : "This worktree is unavailable. Choose another computer."
      : undefined,
    refresh() {
      if (canRead && !query.loading) void query.reload().catch(() => {});
    },
    gitRefs,
    worktrees,
    choice,
    baseRef,
    /** The selected checkout's branch, or the base of a new worktree. */
    branch:
      choice.kind === "existing"
        ? headLabel(selectedWorktree ?? choice.worktree)
        : choice.kind === "new"
          ? baseRef
          : gitRefs?.currentBranch || knownBranch,
    choose(next: WorkspaceChoice) {
      holdPlacement();
      setPicks({ ...own, workspaceKey, choice: next });
    },
    chooseBase(ref: string) {
      holdPlacement();
      setPicks({ ...own, workspaceKey, baseRef: ref });
    },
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
