import type { Attachment } from "svelte/attachments";
import type { followUpKind } from "#lib/features/threads/follow-up.ts";

type Kind = NonNullable<ReturnType<typeof followUpKind>>;

let visible = $state.raw<{ threadId: string; turnId: string; kind: Kind; label: string }>();

/** Follow the action on the latest reply, including dismissal and timeline virtualization. */
export function guideSuggestion(threadId: string, turnId: string, kind: Kind, label: string): Attachment {
  return () => {
    const suggestion = { threadId, turnId, kind, label };
    visible = suggestion;

    return () => {
      if (visible === suggestion) visible = undefined;
    };
  };
}

export function shownSuggestion(threadId: string, turnId: string) {
  if (visible?.threadId === threadId && visible.turnId === turnId) return visible;
}
