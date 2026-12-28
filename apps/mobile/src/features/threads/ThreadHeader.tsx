import { useThreadModels } from "../models3d/ThreadModels";
import { useThreadCreative } from "../creative/TimelineActions";
import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { useOverviewThread } from "../../state/overview-threads";
import { ThreadSearchSheet } from "./ThreadSearchSheet";
import { ThreadActionControls, type ThreadMenuAction } from "./ThreadActionControls";
import { PickerAnchorContext, usePickerAnchor } from "../../ui/PickerPopover";
import { ThreadHeaderMenu } from "./ThreadHeaderMenu";
import type { PickerSection } from "../../ui/Picker";
import { ThreadHeaderBar } from "./ThreadHeaderBar";
import { ConnectionBanner, type StreamState } from "../navigation/ConnectionStatus";

type NavigationAction = "details" | "search" | "files" | "preview" | "model" | "creative";

export function ThreadHeader({
  thread,
  project,
  turns,
  snapshot,
  stream,
  syncStatus,
  onDetails,
  onFiles,
  onPreview,
  onSideThread,
  onGoal,
  goalOpen,
  readOnly = false,
  history,
}: {
  thread?: ui.Thread;
  project?: ui.Project;
  turns: ui.Turn[];
  snapshot?: ui.ThreadSnapshot;
  stream: StreamState;
  syncStatus?: ui.ThreadSyncStatus;
  onDetails: () => void;
  onFiles: () => void;
  onPreview?: () => void;
  onSideThread: () => void;
  onGoal?: () => void;
  goalOpen: boolean;
  readOnly?: boolean;
  history: { loading: boolean; error: string; load: () => Promise<void> };
}) {
  const models = useThreadModels();
  const creative = useThreadCreative();
  const latest = models?.history.at(-1);
  const menuAnchor = usePickerAnchor();
  const [search, setSearch] = useState<boolean>();
  const sidebar = useOverviewThread(thread?.id);

  const actionThread =
    thread && sidebar ? { ...thread, snoozed: sidebar.snoozed, snoozedUntil: sidebar.snoozedUntil } : thread;

  const removed = Boolean(thread?.worktree?.removedAt);

  const syncing =
    !!snapshot && !readOnly && !stream.issue && (stream.connection === "connecting" || stream.connection === "syncing");

  const navigation: PickerSection<NavigationAction> = {
    options: [
      { value: "details", label: "Show thread details", icon: "information-circle" },
      { value: "files", label: "Open files", icon: "folder", disabled: removed },
      ...(onPreview
        ? [{ value: "preview" as const, label: "Open preview", icon: "eye" as const, disabled: removed }]
        : []),
      ...(latest
        ? [{ value: "model" as const, label: "Open 3D model", icon: "square-2-stack" as const, disabled: removed }]
        : []),
      ...(creative?.latest
        ? [{ value: "creative" as const, label: "Open timeline", icon: "play" as const, disabled: removed }]
        : []),
      { value: "search", label: "Search thread", icon: "magnifying-glass" },
    ],
  };

  function menu(sections: PickerSection<ThreadMenuAction>[] = [], select?: (action: ThreadMenuAction) => void) {
    return (
      <ThreadHeaderMenu<NavigationAction | ThreadMenuAction>
        sections={[navigation, ...sections]}
        onSelect={(action) => {
          if (action === "details") onDetails();
          else if (action === "files") onFiles();
          else if (action === "preview") onPreview?.();
          else if (action === "model") {
            if (latest) models?.open(latest);
          } else if (action === "creative") {
            if (creative?.latest) creative.open(creative.latest);
          } else if (action === "search") setSearch(true);
          else select?.(action);
        }}
      />
    );
  }

  return (
    <>
      <ConnectionBanner stream={stream}>
        {(noticeVisible) => (
          <ThreadHeaderBar
            thread={thread}
            project={project}
            syncing={!noticeVisible && syncing}
            syncStatus={noticeVisible ? undefined : syncStatus}
            menu={
              actionThread ? (
                <PickerAnchorContext value={menuAnchor}>
                  <ThreadActionControls
                    thread={actionThread}
                    readOnly={readOnly}
                    onSideThread={onSideThread}
                    onGoal={onGoal}
                    goalOpen={goalOpen}
                  >
                    {menu}
                  </ThreadActionControls>
                </PickerAnchorContext>
              ) : (
                menu()
              )
            }
          />
        )}
      </ConnectionBanner>
      {search !== undefined && (
        <ThreadSearchSheet
          thread={thread}
          visible={search}
          turns={turns}
          items={snapshot?.items ?? []}
          onClose={() => setSearch(false)}
          history={history}
          hasMore={Boolean(snapshot?.historyHasMore || snapshot?.historyItemsHasMore)}
        />
      )}
    </>
  );
}
