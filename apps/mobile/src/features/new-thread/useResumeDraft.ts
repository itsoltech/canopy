import { useSyncExternalStore } from "react";
import { router } from "expo-router";
import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { usePersistentDraft } from "../drafts/usePersistentMessage";
import type { MobileComposerState } from "../drafts/store";

export function hasDraftMessage(draft: MobileComposerState) {
  const { text, mentions, quotes } = draft.value.current;

  return Boolean(text || mentions.length || quotes?.length || draft.files.current.length);
}

/** Resolve the paired draft's current placement on arrival. Route params never contain draft content. */
export function useResumeDraft() {
  const draft = usePersistentDraft(newThreadDraftTarget);
  useSyncExternalStore(draft.subscribe, draft.screenStateKey);

  return {
    hasDraft: hasDraftMessage(draft) && !draft.locked,
    resume: () => router.push({ pathname: "/new-thread", params: { resume: "1" } }),
  };
}
