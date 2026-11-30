import { create } from "@bufbuild/protobuf";
import { untrack } from "svelte";
import { ui, type GitRefs } from "@canopy/contracts";
import { listGitRefs } from "./api.ts";
import { headLabel } from "@canopy/domain/git-heads";
import { HttpError } from "#lib/shared/http.ts";
import { queries, SharedRead } from "#lib/shared/queries.svelte.ts";
import { linkedWorktreeOptions, revalidateWorktreeLink, workspaceRefsPrefix } from "./refs-cache.ts";

/** Where a new thread works (docs/worktrees.md): the checkout, a new worktree or an earlier one. */
export type WorkspaceChoice =
  | { readonly kind: "checkout" }
  | { readonly kind: "new" }
  | { readonly kind: "existing"; readonly worktree: ui.ThreadWorktree };

/** CreateThread's workspace fields, as the form sends them. */
export interface WorkspaceForm {
  readonly workspaceMode: "CHECKOUT" | "NEW_WORKTREE" | "EXISTING_WORKTREE";
  readonly baseRef: string;
  readonly worktreeId: string;
}

/** The icon of a workspace choice in the picker and its pill. */
export function choiceIcon(choice: WorkspaceChoice): "folder-open" | "square-2-stack" | "git-fork" {
  if (choice.kind === "checkout") return "folder-open";

  return choice.kind === "new" ? "square-2-stack" : "git-fork";
}

interface Picks {
  readonly key: string;
  readonly choice?: WorkspaceChoice;
  readonly baseRef?: string;
}

interface WorkspaceTarget {
  readonly scope: string;
  readonly workspace: ui.Workspace;
  readonly search: string;
  readonly ready: boolean;
  readonly unsupported: boolean;
  /** A link can request an existing worktree, or the current checkout with an empty ID. */
  readonly worktreeId: string | null;
}

function refsKey({ scope, workspace }: WorkspaceTarget): string {
  return `${workspaceRefsPrefix}${JSON.stringify([
    scope,
    workspace.id,
    workspace.homeProjectId || workspace.projectId,
    workspace.workerId,
    workspace.rootPath,
    workspace.gitOrigin,
  ])}`;
}

async function readRefs(workspaceId: string, signal: AbortSignal): Promise<ui.ListGitRefsResponse> {
  try {
    return await listGitRefs(workspaceId, signal);
  } catch (cause) {
    // Removal or an access change invalidates the last successful listing. A transient failure keeps it.
    if (cause instanceof HttpError && [400, 401, 403, 404].includes(cause.status))
      return create(ui.ListGitRefsResponseSchema, { detail: cause.message });
    throw cause;
  }
}

/**
 * The new-thread composer's workspace and base ref. The last Git listing remains visible while an online worker
 * refreshes it. Picks are scoped to the workspace and reset on a new link. The link takes precedence over worktree
 * settings (project × computer) until you pick.
 */
export class WorkspaceDraft {
  #picks = $state.raw<Picks>();
  #key = $derived.by(() => {
    const target = this.target();

    return target ? refsKey(target) : "";
  });
  #workspaceId = $derived.by(() => this.target()?.workspace.id ?? "");
  #pickKey = $derived.by(() => JSON.stringify([this.target()?.scope, this.#workspaceId, this.target()?.search]));
  #ready = $derived.by(() => Boolean(this.target()?.ready));
  #unsupported = $derived.by(() => Boolean(this.target()?.unsupported));
  #read = $derived.by(() => {
    const workspaceId = this.#workspaceId;

    return this.#key ? new SharedRead(queries, this.#key, (signal) => readRefs(workspaceId, signal), -1) : undefined;
  });
  #snapshot = $derived(this.#ready ? this.#read?.snapshot : queries.snapshot<ui.ListGitRefsResponse>(this.#key));
  #linkedOptions = $derived.by(() => {
    const id = this.#targetWorktreeId;

    return id ? linkedWorktreeOptions(this.#unsupported ? undefined : this.#snapshot, id) : undefined;
  });

  constructor(private readonly target: () => WorkspaceTarget | undefined) {
    const linked = $derived(this.target()?.worktreeId);

    $effect.pre(() => {
      const read = this.#read;

      // Same-page links keep the workspace's cache subscription. Check an exact link even when it changes only the ID.
      if (this.#ready && linked && read) untrack(() => void revalidateWorktreeLink(read, linked).catch(() => {}));
    });
  }

  get key(): string {
    return this.#key;
  }

  get ready(): boolean {
    return this.#ready;
  }

  get refs(): ui.ListGitRefsResponse | undefined {
    return this.#unsupported ? undefined : this.#snapshot?.data;
  }

  get loading(): boolean {
    if (!this.#ready) return false;

    if (this.#linkedOptions) return this.#linkedOptions.loading;
    const snapshot = this.#snapshot;

    return snapshot?.loaded
      ? Boolean(snapshot.loading && this.hasWorktreeTarget && !this.choice)
      : !snapshot?.error || snapshot.loading;
  }

  get error(): string | undefined {
    const snapshot = this.#snapshot;

    if (this.#ready && snapshot?.error)
      return snapshot.loaded ? "Could not refresh worktrees. Reopen the picker to retry." : snapshot.error;

    return undefined;
  }

  /** Opening the picker re-reads Git; keep the current choices visible while refreshing. */
  async refresh(key = this.#key): Promise<void> {
    if (key === this.#key && this.#ready && !this.#snapshot?.loading) await this.#read?.reload().catch(() => {});
  }

  /** Worktrees can be made here: a worker that supports them and a git repository. */
  get available(): boolean {
    return Boolean(this.refs?.supported && this.refs.refs?.isRepo);
  }

  get gitRefs(): GitRefs | undefined {
    return this.available ? this.refs?.refs : undefined;
  }

  get worktrees(): readonly ui.ThreadWorktree[] {
    return this.available ? (this.refs?.worktrees ?? []) : [];
  }

  #own(): Picks | undefined {
    return this.#picks?.key === this.#pickKey ? this.#picks : undefined;
  }

  get #targetWorktreeId(): string | null | undefined {
    const picked = this.#own()?.choice;

    return picked ? (picked.kind === "existing" ? picked.worktree.id : null) : this.target()?.worktreeId;
  }

  get hasWorktreeTarget(): boolean {
    return Boolean(this.#targetWorktreeId || this.#own()?.choice?.kind === "new");
  }

  get worktreeUnavailable(): boolean {
    return (
      this.hasWorktreeTarget &&
      !this.choice &&
      (this.#unsupported || Boolean(this.#ready && this.#snapshot?.loaded && !this.loading && !this.#snapshot.error))
    );
  }

  get choice(): WorkspaceChoice | undefined {
    const linked = this.#targetWorktreeId;

    if (linked) {
      const worktree = this.#linkedOptions?.worktree;

      return worktree && { kind: "existing", worktree };
    }

    const picked = this.#own()?.choice;

    if (picked?.kind === "new") return this.available ? picked : undefined;

    if (!this.target() || this.#unsupported || picked?.kind === "checkout" || linked === "")
      return { kind: "checkout" };
    const refs = this.refs;

    if (!refs?.supported && !refs?.settings) return undefined;

    return this.available && refs.settings?.defaultMode === ui.WorkspaceMode.NEW_WORKTREE
      ? { kind: "new" }
      : { kind: "checkout" };
  }

  choose(choice: WorkspaceChoice): void {
    if (this.#ready) this.#picks = { ...this.#own(), key: this.#pickKey, choice };
  }

  /** The base of a new worktree (default: the repository's default branch). */
  get baseRef(): string {
    return this.#own()?.baseRef || this.gitRefs?.defaultBranch || "";
  }

  chooseBase(ref: string): void {
    if (this.#ready) this.#picks = { ...this.#own(), key: this.#pickKey, baseRef: ref };
  }

  reset(): void {
    this.#picks = undefined;
  }

  /** Apply the confirmed HEAD immediately, even if refreshing discovery subsequently fails. */
  acceptBranch(key: string, refs: GitRefs, worktreeId: string): void {
    const current = queries.snapshot<ui.ListGitRefsResponse>(key).data;

    if (!current?.supported) return;
    queries.set(
      key,
      worktreeId
        ? {
            ...current,
            worktrees: current.worktrees.map((worktree) =>
              worktree.id === worktreeId ? { ...worktree, branch: refs.currentBranch, detachedCommit: "" } : worktree,
            ),
          }
        : { ...current, refs },
    );
  }

  /** The selected checkout's current branch, or the base of a new worktree. */
  get branch(): string {
    const choice = this.choice;

    if (choice?.kind === "existing") return headLabel(choice.worktree);

    if (choice?.kind === "new") return this.baseRef;

    return choice ? (this.gitRefs?.currentBranch ?? "") : "";
  }

  /** CreateThread's fields as form values. */
  get form(): WorkspaceForm | undefined {
    const choice = this.choice;

    if (!choice) return undefined;

    if (choice.kind === "new") return { workspaceMode: "NEW_WORKTREE", baseRef: this.baseRef, worktreeId: "" };

    if (choice.kind === "existing")
      return { workspaceMode: "EXISTING_WORKTREE", baseRef: "", worktreeId: choice.worktree.id };

    return { workspaceMode: "CHECKOUT", baseRef: "", worktreeId: "" };
  }
}
