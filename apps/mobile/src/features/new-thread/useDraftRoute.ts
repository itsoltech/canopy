import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useState, useSyncExternalStore } from "react";
import { useSession } from "../../state/session";
import { usePersistentDraft } from "../drafts/usePersistentMessage";
import { useDiscoveryInput } from "../explore/actions";
import { hasDraftMessage } from "./useResumeDraft";

/** Stacked new-thread routes share the same draft. A route returning to another selection must drop its old picks. */
export function useDraftRoute() {
  const { drafts } = useSession();
  const draft = usePersistentDraft(newThreadDraftTarget);
  const input = useDiscoveryInput("draft");

  const { discovery, resume, project, workspace } = useLocalSearchParams<{
    discovery?: string;
    resume?: string;
    project?: string;
    workspace?: string;
  }>();

  const focused = useIsFocused();
  const identity = useSyncExternalStore(draft.subscribe, () => draft.id + ":" + draft.requestId);
  const [opened, setOpened] = useState<{ key: string; replaced: boolean }>();
  const [route, setRoute] = useState(() => ({ focused, identity, saved: drafts?.placement.get(draft), generation: 0 }));

  if (focused !== route.focused || (focused && route.identity !== identity)) {
    const saved = drafts?.placement.get(draft);
    const changed = focused && (route.identity !== identity || (!route.focused && saved !== route.saved));
    setRoute({ focused, identity, saved, generation: route.generation + Number(changed) });
  }

  const restore = Boolean(resume || input || route.generation);
  const current = drafts?.placement.get(draft);
  const saved = restore || (!project && !workspace) ? current : undefined;
  const guided = opened?.key === identity && opened.replaced;

  return {
    key: route.generation,
    pending: opened ? undefined : input,
    finish: (replaced: boolean) => setOpened({ key: draft.id + ":" + draft.requestId, replaced }),
    origin: {
      saved,
      projectId: saved?.projectId ?? (restore ? undefined : project),
      workspaceId: saved?.workspaceId ?? (restore ? undefined : workspace),
      chooseProject: restore && hasDraftMessage(draft) && !saved,
      claimWorkspace: !restore && !!workspace && !current && hasDraftMessage(draft),
      discovery: guided ? discovery : undefined,
      taskId: guided ? input?.task : saved?.taskId,
    },
  };
}

export type DraftOrigin = ReturnType<typeof useDraftRoute>["origin"];
