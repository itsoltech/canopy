import { useIsFocused } from "expo-router";
import { useEffect, useRef } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import type { MobileComposerState } from "../drafts/store";
import { hasDraftMessage } from "./useResumeDraft";
import type { WorkspaceDraft } from "./useWorkspaceDraft";

/** Visiting a different project must not move an existing draft until you edit it or choose a destination. */
export function useDraftLocation(
  draft: MobileComposerState,
  workspace: ui.Workspace | undefined,
  place: WorkspaceDraft,
  manual: boolean,
) {
  const { drafts } = useSession();
  const focused = useIsFocused();
  const value = draft.value.current;
  const files = draft.files.current;
  const choices = draft.choices;
  const identity = draft.requestId;
  const original = useRef({ value, files, choices });
  const edited = useRef(false);
  const { worktreeId, baseRef } = place.form;
  const kind = place.choice.kind;

  useEffect(() => {
    const previous = original.current;
    original.current = { value, files, choices };

    if (!focused || draft.requestId !== identity) return;

    if (previous.value !== value || previous.files !== files || previous.choices !== choices) edited.current = true;

    if (!drafts || !workspace || draft.locked) return;
    const saved = drafts.placement.get(draft);

    if (!manual && !edited.current) {
      if (!hasDraftMessage(draft) || saved?.workspaceId !== workspace.id) return;
    }

    if (place.loading && saved?.workspaceId === workspace.id) return;
    const selection = kind === "new" ? { baseRef } : { worktreeId };
    drafts.placement.remember(draft, workspace, place.loading ? undefined : selection);
  }, [
    draft,
    drafts,
    identity,
    focused,
    workspace,
    place.loading,
    manual,
    files,
    value,
    choices,
    worktreeId,
    kind,
    baseRef,
  ]);
}
