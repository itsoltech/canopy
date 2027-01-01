import type { ui } from "@canopy/contracts";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
import type { WebComposerDraft } from "#lib/features/drafts/state.svelte.ts";
import type { WorkspaceDraft } from "#lib/features/worktrees/workspace-draft.svelte.ts";

const key = (scope: string) => `canopy:new-thread-draft-place:${scope}`;

export function rememberDraftPlacement(draft: WebComposerDraft, workspace: ui.Workspace, worktree?: string) {
  const { scope } = webDrafts;

  if (!scope || !webDrafts.ready || draft.local !== webDrafts.local || draft.retired || draft.locked) return;

  const placement = new URLSearchParams({
    id: draft.id,
    request: draft.requestId,
    project: workspace.projectId,
    workspace: workspace.id,
  });

  if (worktree !== undefined) placement.set("worktree", worktree);

  try {
    localStorage.setItem(key(scope), placement.toString());
  } catch {
    // Resuming without a matching placement asks the owner to pick a project.
  }
}

/** Keep only ids, not the message, permissions, paths or account data. Never reuse a previous draft's choice. */
export function draftPlacement(scope: string) {
  void webDrafts.generation;

  if (!scope || !webDrafts.ready || scope !== webDrafts.scope) return;
  const draft = webDrafts.local.get(newThreadDraftTarget)?.draft;

  if (!draft?.id || !draft.content?.clientRequestId) return;

  try {
    const saved = new URLSearchParams(localStorage.getItem(key(scope)) ?? "");

    if (draft.id !== saved.get("id") || draft.content.clientRequestId !== saved.get("request")) return;
    const project = saved.get("project");
    const workspace = saved.get("workspace");

    if (project && workspace) return { project, workspace, worktree: saved.get("worktree") };
  } catch {
    return;
  }
}

/** An unrelated visit to New thread must not move an existing draft to the default project. */
export function trackDraftPlacement(
  current: () => { draft: WebComposerDraft; search: string; workspace: ui.Workspace | undefined; manual: boolean },
  place: WorkspaceDraft,
) {
  let last: { draft: WebComposerDraft; search: string; text: string; files: number; mentions: number } | undefined;
  let edited = false;
  let written = "";

  $effect(() => {
    const { draft, search, workspace, manual } = current();
    const { text } = draft;
    const files = draft.files.attached.length;
    const mentions = draft.mentions.length;

    if (draft !== last?.draft || search !== last.search) {
      edited = false;
      written = "";
    } else if (text !== last.text || files !== last.files || mentions !== last.mentions) edited = true;
    last = { draft, search, text, files, mentions };

    if (!workspace || (!edited && !manual) || (!text && !files && !mentions) || draft.locked) return;
    const choice = place.choice;
    let worktree: string | undefined;

    if (choice?.kind === "existing") worktree = choice.worktree.id;

    if (choice?.kind === "checkout") worktree = "";
    const identity = JSON.stringify([draft.id, draft.requestId, workspace.id, worktree]);

    if (identity === written) return;
    rememberDraftPlacement(draft, workspace, worktree);
    written = identity;
  });
}
