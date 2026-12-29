import { Text, View } from "react-native";
import { router } from "expo-router";
import type { ui } from "@canopy/contracts";
import { useOverview } from "../../state/overview";
import { useOverviewThreads } from "../../state/overview-threads";
import { Button, Sheet } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography } from "../../ui/theme";
import { ThreadConnectors } from "./ThreadConnectors";
import { useThreadPanel } from "./use-thread-panel";
import { ThreadPlacement } from "./ThreadPlacement";
import { ThreadBackgroundTasks } from "./ThreadBackgroundTasks";
import { ThreadWatchdogs } from "./ThreadWatchdogs";
import { SubagentLineage } from "./SubagentLineage";
import { SecretGrants } from "./ThreadSecrets";
import { useComputerHome } from "../computers/presence";
import { useSession } from "../../state/session";
import { ThreadPullRequests } from "../github/ThreadPullRequests";
import { ThreadAutoArchive } from "./ThreadAutoArchive";
import { ThreadAdvisor } from "./ThreadAdvisor";
import { ThreadPanelSection } from "./ThreadPanelSection";
import { ThreadSchedules } from "./ThreadSchedules";
import { sandboxProfileLabel } from "./sandbox";
import { slugName } from "../agent-roles/roles";

export function PanelRow({
  title,
  value,
  icon,
}: {
  title: string;
  value: string;
  icon?: Parameters<typeof Icon>[0]["name"];
}) {
  const c = useColors();

  return (
    <View
      style={{
        paddingVertical: 12,
        gap: 6,
        borderBottomWidth: 1,
        borderBottomColor: c.line,
      }}
    >
      <View style={styles.row}>
        {icon && <Icon name={icon} />}
        <Text style={[styles.meta, { color: c.muted }]}>{title}</Text>
      </View>
      <Text selectable style={[styles.body, { color: c.text }]}>
        {value}
      </Text>
    </View>
  );
}

function ThreadRoleRow({ name }: { name: string }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={[styles.row, { minHeight: 40 }]} accessible accessibilityLabel={`Role: ${name}`}>
      <Icon name="user" />
      <Text selectable numberOfLines={1} style={[type.chrome, { flex: 1, color: c.text }]}>
        {name}
      </Text>
      <Text style={[type.meta, { color: c.muted }]}>Role</Text>
    </View>
  );
}

export function ThreadPanel({
  snapshot,
  syncStatus,
  visible,
  onClose,
}: {
  snapshot?: ui.ThreadSnapshot;
  syncStatus?: ui.ThreadSyncStatus | undefined;
  visible: boolean;
  onClose: () => void;
}) {
  const { workers } = useOverview();
  const c = useColors();
  const thread = snapshot?.thread;
  const home = useComputerHome(thread?.nodeId);
  const { online } = useSession();
  const type = useTypography();
  const panel = useThreadPanel(thread?.id ?? "", visible && !!thread);

  const stale =
    home.away || !online || syncStatus?.reason === "computer_unreachable" || !!panel.data?.stale || !!panel.error;

  const removed = Boolean(thread?.worktree?.removedAt);
  const worker = workers.find((w) => w.id === thread?.workerId);

  return (
    <Sheet title="Thread details" visible={visible} onClose={onClose} snap compact>
      {thread && (
        <>
          {stale && (
            <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: c.muted }]}>
              {panel.data?.unavailable
                ? `Thread details are unavailable. Manage on ${home.name}.`
                : `${home.reason || `Thread details on ${home.name} are unreachable.`} Showing last known details.`}
            </Text>
          )}
          <ThreadPanelSection>
            <View style={[styles.row, { minHeight: 40 }]}>
              <Icon name="computer-desktop" />
              <Text numberOfLines={1} style={[type.chrome, { flex: 1, color: c.text }]}>
                {worker?.name ?? "Unknown worker"}
              </Text>
              <Text style={[type.meta, { color: c.muted }]}>{worker?.online ? "Online" : "Offline"}</Text>
            </View>
            <ThreadPlacement thread={thread} onClose={onClose} />
            {thread.agentRole ? <ThreadRoleRow name={slugName(thread.agentRole)} /> : null}
            {thread.sandboxProfile && (
              <View style={[styles.row, { minHeight: 40 }]}>
                <Icon name="shield-exclamation" />
                <Text selectable style={[type.chrome, { flex: 1, color: c.text }]}>
                  {sandboxProfileLabel(thread.sandboxProfile)}
                </Text>
              </View>
            )}
            {!!thread.permissionModeNote && (
              <Text style={[type.meta, { color: c.muted }]}>{thread.permissionModeNote}</Text>
            )}
          </ThreadPanelSection>
          {visible && (
            <View style={{ minWidth: 0 }}>
              <ThreadPullRequests thread={thread} onClose={onClose} />
              <ThreadAdvisor key={`advisor-${thread.id}`} thread={thread} disabled={stale || removed} />
              <ThreadAutoArchive key={thread.id} thread={thread} disabled={stale || removed} />
            </View>
          )}
          {snapshot && (
            <ThreadBackgroundTasks snapshot={snapshot} disabled={home.away || !online || removed} onOpen={onClose} />
          )}
          {snapshot && (
            <ThreadWatchdogs
              threadId={thread.id}
              watchdogs={
                thread.nodeId || stale || !snapshot.watchdogs.length
                  ? (panel.data?.watchdogs ?? snapshot.watchdogs)
                  : snapshot.watchdogs
              }
              disabled={home.away || !online || removed}
            />
          )}
          {visible && <SecretGrants secrets={snapshot?.secrets ?? []} disabled={home.away || !online || removed} />}
          {snapshot && (
            <ThreadSchedules
              snapshot={snapshot}
              schedules={
                thread.nodeId || stale || !snapshot.schedules.length
                  ? (panel.data?.schedules ?? snapshot.schedules)
                  : snapshot.schedules
              }
              unavailable={!!panel.data?.unavailable}
              disabled={stale || removed}
              onClose={onClose}
            />
          )}
          <ThreadConnectors {...{ thread, panel }} disabled={stale || removed} homeName={home.name} />
          <ThreadPanelLineage thread={thread} onClose={onClose} />
        </>
      )}
    </Sheet>
  );
}

function ThreadPanelLineage({ thread, onClose }: { thread: ui.Thread; onClose: () => void }) {
  const threads = useOverviewThreads();

  const lineage = threads.filter(
    (t) =>
      !t.deletedAt &&
      ((t.parentThreadId === thread.id && !t.spawnedByAgent) ||
        t.id === thread.parentThreadId ||
        t.id === thread.forkSourceThreadId),
  );

  const subagents = threads.filter((t) => t.parentThreadId === thread.id && t.spawnedByAgent && !t.deletedAt);

  function openThread(id: string) {
    onClose();
    router.push({ pathname: "/thread/[id]", params: { id } });
  }

  if (!lineage.length && !subagents.length) return null;

  return (
    <ThreadPanelSection title="Lineage">
      {lineage.map((t) => (
        <Button
          key={t.id}
          title={t.title}
          variant="ghost"
          icon="chat-bubble-left-right"
          style={{ justifyContent: "flex-start", minHeight: 40 }}
          onPress={() => openThread(t.id)}
        />
      ))}
      <SubagentLineage threads={subagents} onOpen={openThread} />
    </ThreadPanelSection>
  );
}
