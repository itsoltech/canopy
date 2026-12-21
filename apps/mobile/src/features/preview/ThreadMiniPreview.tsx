import { useState } from "react";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import type { ThreadState } from "../threads/ThreadScreen";
import { useBrowserPaused } from "./browser-lock";
import { FloatingPreview } from "./FloatingPreview";
import { sourceFor, usePreviewSessionKey } from "./mini-preview";

/** Reuse the timeline's live subscription, including its cursor and turn boundaries. */
export function ThreadMiniPreview({ state, reserve }: { state: ThreadState; reserve: number }) {
  const { thread, previewActivity, id } = state;
  const { workers } = useOverview();
  const { threadsEnabled } = useAppearance();
  const sessionKey = usePreviewSessionKey();
  const paused = useBrowserPaused(id);
  const [minimized, setMinimized] = useState(false);

  if (
    !threadsEnabled ||
    !sessionKey ||
    paused ||
    !previewActivity ||
    !thread ||
    thread.id !== id ||
    state.archived ||
    state.home.away ||
    state.worktreeRemoved ||
    state.details ||
    state.editing ||
    thread.deletedAt ||
    thread.rewindPending ||
    thread.workerId !== previewActivity.activity.workerId
  )
    return null;

  const turnId = previewActivity.activity.turnId;
  const source = sourceFor({ threadId: id, turnId }, { ...previewActivity, nodeId: thread.nodeId }, workers);

  if (!source) return null;

  return (
    <FloatingPreview
      key={sessionKey}
      source={source}
      reserve={reserve}
      minimized={minimized}
      toggle={() => setMinimized((value) => !value)}
    />
  );
}
