import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { threadSyncVisible } from "@canopy/domain/thread-sync-display";
import { ChatHeaderFrame, useChatHeaderGlass } from "../navigation/ChatHeaderFrame";
import { ProjectMark } from "../../ui/ProjectMark";
import { useColors, useTypography } from "../../ui/theme";
import { Skeleton } from "../../ui/Skeleton";
import { ThreadSyncStatus } from "./ThreadSyncStatus";
import { useWorkspace } from "../workspace/context";
import { WorkspaceTabs } from "../workspace/WorkspaceTabs";

export function ThreadHeaderBar({
  thread,
  project,
  syncing,
  syncStatus,
  menu,
  preparingTitle,
}: {
  thread?: ui.Thread;
  preparingTitle?: string;
  project?: ui.Project;
  syncing: boolean;
  syncStatus?: ui.ThreadSyncStatus;
  menu?: ReactNode;
}) {
  const c = useColors();
  const type = useTypography();
  const workspace = useWorkspace();
  const [expanded, setExpanded] = useState(false);
  const glass = useChatHeaderGlass();

  return (
    <ChatHeaderFrame backLabel="Back to threads" onWidth={(width) => setExpanded(width >= 600)} trailing={menu}>
      <View style={[s.identity, glass]}>
        {(project || workspace || (syncStatus && threadSyncVisible(syncStatus))) && (
          <ThreadSyncStatus key={thread?.id} syncing={syncing} status={syncStatus} projectName={project?.name}>
            {project && <ProjectMark project={project} />}
          </ThreadSyncStatus>
        )}
        {workspace ? (
          <WorkspaceTabs view={workspace} title={thread?.title ?? "Thread"} loading={!thread} expanded={expanded} />
        ) : thread || preparingTitle ? (
          <Text numberOfLines={1} accessibilityRole="header" style={[s.name, type.chrome, { color: c.text }]}>
            {thread?.title ?? preparingTitle}
          </Text>
        ) : (
          <Skeleton style={{ width: 80, height: 16 }} />
        )}
      </View>
    </ChatHeaderFrame>
  );
}

const s = StyleSheet.create({
  identity: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    maxWidth: "100%",
    paddingHorizontal: 10,
    gap: 4,
    borderRadius: 24,
  },
  name: { flexShrink: 1 },
});
