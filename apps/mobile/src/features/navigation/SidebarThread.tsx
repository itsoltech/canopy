import { Pressable, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useState } from "react";
import { PickerAnchorContext, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { ThreadActionsSheet } from "../threads/ThreadActionsSheet";
import { useLayout } from "../../state/layout";
import type { ui } from "@canopy/contracts";
import { threadRowMarks } from "@canopy/ui/thread-row";
import { threadAcpAgent } from "@canopy/domain/provider-instances";
import { Badge } from "../../ui/Badge";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { useOverview } from "../../state/overview";
import { styles, useColors } from "../../ui/theme";
import { Swap } from "../../ui/MotionViews";
import { isCalm, needsYou, threadRowLabel, workState } from "@canopy/domain/thread-activity";
import { threadTasksLabel, unfinishedThreadTasks } from "@canopy/domain/task-list";
import { threadRowPlace } from "@canopy/domain/git-heads";
import { threadPullRequestBadge } from "@canopy/domain/github-pr";
import { useComputerHome } from "../computers/presence";
import { SidebarUnread } from "./SidebarUnread";
import { sidebarRowPadding, useSidebarTypography } from "./sidebar-scale";
import { SidebarActivity } from "./SidebarActivity";
import { SidebarThreadStatus } from "./SidebarThreadStatus";
import { IconButton } from "../../ui/components";
import { useSidebarDragContext } from "./sidebar-drag";
import { DraftMarker } from "../drafts/DraftMarker";
import { SidebarThreadMeta, SidebarThreadMarks } from "./SidebarThreadMeta";

const rowStyle: ViewStyle = {
  paddingHorizontal: sidebarRowPadding - 1,
  minHeight: 48,
  justifyContent: "center",
  gap: 2,
  borderRadius: 12,
  borderWidth: 1,
};

interface SidebarThreadProps {
  thread: ui.Thread;
  active?: boolean;
  project?: ui.Project;
  worker?: ui.Worker;
  style?: StyleProp<ViewStyle>;
  subagentsNeedingInput?: readonly ui.Thread[];
  reorder?: boolean;
  groupedProject?: boolean;
  groupedWorktree?: boolean;
  snoozed?: boolean;
}

export function SidebarThread(props: SidebarThreadProps) {
  const {
    thread,
    active = false,
    project,
    style,
    subagentsNeedingInput = [],
    reorder = false,
    snoozed = false,
  } = props;

  const c = useColors();
  const anchor = usePickerAnchor();
  const [actions, setActions] = useState<boolean>();
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const ordering = useSidebarDragContext();
  const home = useComputerHome(thread.nodeId);
  const layout = useLayout();
  const needs = !snoozed && !home.away && (needsYou(thread) || subagentsNeedingInput.length > 0);
  const emphasized = active || actions || focused || hovered;
  const unread = !snoozed && thread.markedUnread;
  const tasks = unfinishedThreadTasks(thread);

  const statusLabel = home.away
    ? "Read-only"
    : !needsYou(thread) && subagentsNeedingInput.length
      ? subagentsNeedingInput.length === 1
        ? "Subagent needs input"
        : `${subagentsNeedingInput.length} subagents need input`
      : undefined;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          thread.title || "Untitled thread",
          thread.createdViaMcp && "Created via MCP",
          threadAcpAgent(thread, props.worker)?.label,
          snoozed ? "Snoozed" : (statusLabel ?? threadRowLabel(thread)),
          threadRowPlace(thread, project).branchLabel,
          threadPullRequestBadge(thread)?.label,
          tasks && threadTasksLabel(tasks),
          home.away && home.reason,
          unread && "Unread",
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ selected: active }}
        ref={reorder ? undefined : anchor}
        onPress={() => void layout.openThread(thread.id)}
        onLongPress={reorder ? undefined : () => setActions(true)}
        onFocus={snoozed ? () => setFocused(true) : undefined}
        onBlur={snoozed ? () => setFocused(false) : undefined}
        onHoverIn={snoozed ? () => setHovered(true) : undefined}
        onHoverOut={snoozed ? () => setHovered(false) : undefined}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          const threadId = thread.id;
          ordering?.pickups.modify((pickups) => {
            "worklet";
            pickups[threadId] = height;

            return pickups;
          });
        }}
        accessibilityHint={
          reorder ? "Hold and drag to reorder. Use Thread actions for more options." : "Hold for thread actions."
        }
        accessibilityActions={[
          { name: "longpress", label: "Thread actions" },
          ...(reorder
            ? [
                { name: "increment", label: "Move down" },
                { name: "decrement", label: "Move up" },
              ]
            : []),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") setActions(true);

          if (reorder && event.nativeEvent.actionName === "increment") ordering?.move(thread.id, "down");

          if (reorder && event.nativeEvent.actionName === "decrement") ordering?.move(thread.id, "up");
        }}
        style={({ pressed }) => [
          rowStyle,
          {
            paddingVertical: props.groupedProject ? (layout.wide ? 3 : 5) : 7,
            backgroundColor: pressed || active ? c.inset : needs ? (c.dark ? "#fbbf240f" : "#f59e0b0f") : "transparent",
            borderColor: needs ? `${c.warning}33` : "transparent",
            opacity: home.away ? 0.55 : 1,
          },
          style,
        ]}
      >
        {({ pressed }) => (
          <>
            <SidebarThreadContent
              {...props}
              away={home.away}
              dimmed={snoozed && !emphasized && !pressed}
              statusLabel={snoozed ? undefined : statusLabel}
              actionsAnchor={anchor}
              onActions={() => setActions(true)}
            />
            <SidebarUnread unread={unread} />
          </>
        )}
      </Pressable>
      {actions !== undefined && (
        <PickerAnchorContext value={anchor}>
          <ThreadActionsSheet
            thread={thread}
            visible={actions}
            onClose={() => setActions(false)}
            onReorder={reorder ? (direction) => ordering?.move(thread.id, direction) : undefined}
          />
        </PickerAnchorContext>
      )}
    </>
  );
}

function SidebarTitle({
  thread,
  compact = false,
  dimmed = false,
}: {
  thread: ui.Thread;
  compact?: boolean;
  dimmed?: boolean;
}) {
  const c = useColors();
  const type = useSidebarTypography();
  const slot = { flex: 1, minWidth: compact ? 40 : 0 };

  const title = (
    <Text
      numberOfLines={1}
      style={[
        type.title,
        thread.createdViaMcp ? { flexShrink: 1, minWidth: 0 } : slot,
        { color: dimmed || thread.titleGenerating ? c.muted : c.strong },
      ]}
    >
      {thread.title || "Untitled thread"}
    </Text>
  );

  if (!thread.createdViaMcp) return title;

  return (
    <View style={[styles.row, slot, { gap: 4 }]}>
      {title}
      <Badge>MCP</Badge>
    </View>
  );
}

function SidebarThreadContent({
  thread,
  project,
  worker,
  subagentsNeedingInput = [],
  reorder = false,
  groupedProject = false,
  groupedWorktree = false,
  snoozed = false,
  away,
  dimmed,
  statusLabel,
  actionsAnchor,
  onActions,
}: SidebarThreadProps & {
  away: boolean;
  dimmed: boolean;
  statusLabel: string | undefined;
  actionsAnchor: PickerAnchor;
  onActions: () => void;
}) {
  const c = useColors("sidebar-list");
  const type = useSidebarTypography();
  const overview = useOverview();
  const place = threadRowPlace(thread, project);
  const pullRequests = threadPullRequestBadge(thread);

  const showWorker = !(
    worker?.desktopBundled &&
    !worker.revokedAt &&
    !worker.nodeId &&
    !thread.nodeId &&
    overview.computers.length === 0 &&
    overview.workers.filter((candidate) => !candidate.revokedAt).length === 1
  );

  const inline = groupedWorktree && !showWorker;
  const needs = !away && (needsYou(thread) || subagentsNeedingInput.length > 0);
  const busy = !away && !needs && isCalm(thread);
  const result = thread.unseenResult || (thread.status === "failed" ? "failed" : "");
  const directory = groupedProject && place.place.toLowerCase() === project?.name.toLowerCase() ? "" : place.place;

  return (
    <>
      <View style={[styles.row, { gap: groupedProject ? 2 : 6 }]}>
        {!groupedProject && (
          <SidebarActivity
            thread={subagentsNeedingInput[0] ?? thread}
            project={project}
            away={away}
            snoozed={snoozed}
            dimmed={snoozed ? dimmed : undefined}
          />
        )}
        {groupedProject ? (
          <SidebarTitle thread={thread} compact />
        ) : (
          <Text numberOfLines={1} style={[type.meta, { flex: 1, minWidth: 0, color: c.muted }]}>
            {project?.name ?? "Unknown project"}
          </Text>
        )}
        <SidebarStatus
          thread={thread}
          activity={subagentsNeedingInput[0] ?? thread}
          away={away}
          groupedProject={groupedProject}
          snoozed={snoozed}
          label={statusLabel}
          value={snoozed ? "snoozed" : needs ? "needs" : busy ? thread.status : result || "age"}
        />
        {inline && (
          <View style={[styles.row, { gap: 2 }]}>
            <SidebarThreadMarks thread={thread} pullRequests={pullRequests} draft compact />
            <ProviderIcon
              provider={thread.provider}
              agentId={threadAcpAgent(thread, worker)?.agentId}
              size={threadRowMarks.icon}
              opacity={threadRowMarks.providerOpacity}
            />
          </View>
        )}
        {reorder && (
          <IconButton
            icon="ellipsis-horizontal"
            ref={actionsAnchor}
            label="Thread actions"
            onPress={onActions}
            size={groupedProject ? "sm" : "md"}
          />
        )}
      </View>
      {!groupedProject && (
        <View style={styles.row}>
          <SidebarTitle thread={thread} dimmed={dimmed} />
          <DraftMarker threadId={thread.id} />
        </View>
      )}
      {!inline && (
        <SidebarThreadMeta
          pullRequests={pullRequests}
          thread={thread}
          worker={worker}
          place={{ ...place, place: directory }}
          showWorker={showWorker}
          groupedProject={groupedProject}
          groupedWorktree={groupedWorktree}
        />
      )}
    </>
  );
}

/** Meaningful activity shares the fixed status slot so the swipe surface never clips it. */
function SidebarStatus({
  thread,
  activity,
  away,
  groupedProject,
  snoozed,
  label,
  value,
}: {
  thread: ui.Thread;
  activity: ui.Thread;
  away: boolean;
  groupedProject: boolean;
  snoozed: boolean;
  label: string | undefined;
  value: string;
}) {
  const state = workState(activity);
  const meaningful = groupedProject && (away || state === "needs" || state === "asks" || state === "background");

  return (
    <View
      style={{
        width: groupedProject ? 72 : 96,
        minWidth: groupedProject ? 32 : 96,
        flexShrink: groupedProject ? 1 : 0,
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      {meaningful && <SidebarActivity thread={activity} away={away} groupedProject />}
      <Swap value={value} style={{ flex: 1, minWidth: 0 }}>
        <SidebarThreadStatus thread={thread} label={label} snoozed={snoozed} />
      </Swap>
    </View>
  );
}
