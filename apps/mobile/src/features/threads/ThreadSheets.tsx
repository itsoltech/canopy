import { useMemo, useRef } from "react";
import { ThreadPanel } from "./ThreadPanel";
import { GoalSheet } from "./GoalSheet";
import { SideThreadSheet } from "./SideThreadSheet";
import { QueueEditor } from "./QueuedMessage";
import type { ThreadState } from "./ThreadScreen";
import { TimelineDirectoryProvider, type TimelineDirectory } from "../timeline/directory";
import { PreviewSheet } from "../preview/PreviewSheet";
import { startsWithShellCommand } from "./sandbox";
import { useWorkspace } from "../workspace/context";
import { WorkspaceFiles } from "../workspace/WorkspaceFiles";

export function ThreadSheets({
  state,
  sheet,
  onClose,
}: {
  state: ThreadState;
  sheet: "goal" | "side" | "files" | "preview" | null;
  onClose: () => void;
}) {
  const { snapshot, thread } = state;
  const workspace = useWorkspace();

  const opened = useRef({
    details: false,
    goal: false,
    preview: false,
    files: false,
    side: false,
    editing: false,
  });

  const goalVisible = !state.home.away && !state.worktreeRemoved && sheet === "goal";
  const previewVisible = !state.worktreeRemoved && sheet === "preview";
  const filesVisible = !state.worktreeRemoved && sheet === "files";
  const sideVisible = !state.home.away && !state.worktreeRemoved && sheet === "side";
  const editingTurn = state.home.away || state.worktreeRemoved ? undefined : state.editing;

  if (state.details) opened.current.details = true;

  if (goalVisible) opened.current.goal = true;

  if (previewVisible) opened.current.preview = true;

  if (filesVisible) opened.current.files = true;

  if (sideVisible) opened.current.side = true;

  if (editingTurn) opened.current.editing = true;

  const directory = useMemo<TimelineDirectory>(
    () => ({
      currentId: thread?.id ?? "",
      quote: state.addQuote,
      readOnly:
        state.home.away || !thread || Boolean(thread.archivedAt || thread.deletedAt || thread.worktree?.removedAt),
      thread: (id) => (id === thread?.id ? thread : undefined),
      item: (id) => snapshot?.items.find((entry) => entry.item?.itemId === id)?.item,
      delivery: (id) => snapshot?.busDeliveries.find((delivery) => delivery.callId === id),
    }),
    [thread, snapshot, state.addQuote, state.home.away],
  );

  return (
    <>
      {opened.current.details && (
        <TimelineDirectoryProvider value={directory}>
          <ThreadPanel
            snapshot={snapshot}
            syncStatus={state.syncStatus}
            visible={state.details}
            onClose={() => state.setDetails(false)}
          />
        </TimelineDirectoryProvider>
      )}
      {opened.current.goal && (
        <GoalSheet
          thread={thread}
          goal={snapshot?.goal}
          visible={goalVisible}
          disabled={state.stream.connection !== "live"}
          onClose={onClose}
        />
      )}
      {opened.current.preview && (
        <PreviewSheet
          key={`${state.id}:${thread?.workerId ?? ""}`}
          threadId={state.id}
          worker={state.worker}
          projectId={thread && !thread.nodeId ? thread.projectId : undefined}
          visible={previewVisible}
          offline={state.home.away || state.archived || Boolean(thread?.deletedAt)}
          onReport={(png, text) => {
            const message = state.composerBridge.current?.message;

            if (
              state.blocked ||
              thread?.import?.mode === "history" ||
              !message ||
              message.persistent !== state.draft ||
              state.draft.locked ||
              state.draft.reconciling ||
              state.draft.local.closed
            )
              return "The draft is unavailable. Open the message editor in this thread and try again.";

            if (startsWithShellCommand(state.draft.value.current.text))
              return "Shell commands can’t include images. Finish the command before adding a report.";
            const error = message.files.appendPng("preview.png", png, text);

            if (!error) workspace?.select("thread");

            return error;
          }}
          onClose={onClose}
        />
      )}
      {opened.current.files && <WorkspaceFiles visible={filesVisible} onClose={onClose} />}
      {opened.current.side && <SideThreadSheet main={thread} visible={sideVisible} onClose={onClose} />}
      {opened.current.editing && (
        <QueueEditor
          turn={editingTurn}
          sandboxBound={Boolean(thread?.sandboxProfile)}
          onClose={() => state.setEditing(undefined)}
        />
      )}
    </>
  );
}
