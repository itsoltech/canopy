import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import type { connectors, github, moduleLists } from "@canopy/contracts";
import { pendingTurnLabel, workState } from "@canopy/domain/thread-activity";
import { splitId } from "@canopy/domain/computers";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { Button, Notice, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useWorkerPresence } from "../computers/presence";
import { PullRequestStatus } from "../github/PullRequestStatus";
import { issueSeed, openDraft, places, reviewSeed, type Seed } from "./start-thread";
import { checkLabel } from "./TrackerList";

type Close = () => void;

export function Heading({ children }: { children: string }) {
  const c = useColors();

  return (
    <Text accessibilityRole="header" style={[styles.label, { color: c.strong }]}>
      {children}
    </Text>
  );
}

const labels = new Map([
  ["archived", "Archived"],
  ["running", "Working"],
  ["waiting_input", "Needs input"],
  ["creating", "Starting"],
  ["failed", "Failed"],
  ["interrupted", "Interrupted"],
  ["idle", "Idle"],
]);

function Thread({ id, history, close }: { id: string; history?: connectors.IssueThread; close: Close }) {
  const live = useOverviewThread(id);
  const c = useColors();

  if (live?.deletedAt) return null;
  const status = live?.archivedAt ? "archived" : live?.status || history?.status || "";
  const activity = live && status !== "archived" && workState(live);

  const state =
    activity === "needs"
      ? "Needs input"
      : activity === "starting"
        ? pendingTurnLabel(status)
        : activity === "asks"
          ? "Asking agent"
          : activity === "background"
            ? "Background task"
            : (labels.get(status) ?? (history ? "Idle" : ""));

  const title = live?.title || history?.title || "Untitled thread";
  const action = status === "archived" ? "View thread" : history ? "Continue" : "Open thread";
  const branch = live?.worktree?.branch || live?.checkoutHead?.branch || history?.branch;
  const meta = [state, history?.projectLabel, branch].filter(Boolean).join(" · ");

  return (
    <View style={[styles.divider, { borderColor: c.rule, paddingVertical: 8, gap: 6 }]}>
      <View style={styles.row}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text numberOfLines={3} style={[styles.chrome, { color: c.text }]}>
            {title}
          </Text>
          {!!meta && (
            <Text numberOfLines={3} style={[styles.chromeMeta, { color: c.muted }]}>
              {meta}
            </Text>
          )}
        </View>
        <Button
          title={action}
          label={action + " " + title}
          size="sm"
          onPress={() => {
            close();
            router.push({ pathname: "/thread/[id]", params: { id } });
          }}
        />
      </View>
      {history?.pullRequests.map(({ summary, stale }) => {
        const ref = summary?.ref;

        if (!ref || !summary) return null;

        return (
          <Pressable
            key={ref.id}
            accessibilityRole="button"
            style={({ pressed }) => [styles.row, { minHeight: 48, backgroundColor: pressed ? c.pressed : c.surface }]}
            onPress={() => {
              close();
              router.push({ pathname: "/pull-request/[id]", params: { id: ref.id, threadId: id } });
            }}
          >
            <PullRequestStatus state={summary.state} iconOnly />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.chrome, { color: c.text }]} numberOfLines={2}>
                {summary.title}
              </Text>
              <Text style={[styles.chromeMeta, { color: c.muted }]}>
                {ref.repositoryName} #{ref.number} · {checkLabel(summary.checksState)}
                {stale ? " (cached)" : ""}
              </Text>
            </View>
          </Pressable>
        );
      })}
      {history?.morePullRequests && (
        <Text style={[styles.meta, { color: c.muted }]}>Open the thread to see all pull requests.</Text>
      )}
    </View>
  );
}

function Start({
  workspace,
  seed,
  reasons,
  close,
}: {
  workspace: moduleLists.ModuleWorkspace;
  seed: Seed;
  reasons?: string[];
  close: Close;
}) {
  const { projects, workers } = useOverview();
  const presence = useWorkerPresence();
  const { drafts, online } = useSession();
  const [error, setError] = useState("");
  const c = useColors();
  const worker = workers.find((w) => w.id === workspace.workerId);
  const status = presence(worker);

  const available = projects.some(
    (p) => !p.archivedAt && p.id === workspace.projectId && p.workspaces.some((w) => w.id === workspace.workspaceId),
  );

  const blocked = !online
    ? "Reconnect to start a thread."
    : !available
      ? "Workspace unavailable. Refresh the list."
      : status.reason || (!status.online ? "Start this worker to use the workspace." : "");

  const description = [workspace.workspaceLabel, worker?.name, status.computer, ...(reasons ?? [])]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.chrome, { color: c.text }]}>{workspace.projectLabel}</Text>
      <Text style={[styles.chromeMeta, { color: c.muted }]}>{description}</Text>
      {!!(blocked || error) && <Notice error={!!error}>{blocked || error}</Notice>}
      <Button
        size="sm"
        title={seed.review ? "Review in thread" : "Start thread"}
        disabled={!!blocked}
        onPress={() => setError(openDraft(drafts, seed, close))}
      />
    </View>
  );
}

export function IssueThreads({
  item,
  homeId,
  close,
}: {
  item: connectors.IssueListItem;
  homeId: string;
  close: Close;
}) {
  const { threadsEnabled } = useAppearance();
  const { drafts, online } = useSession();
  const [error, setError] = useState("");

  if (!threadsEnabled) return <Notice>Turn on Threads to start or continue a thread.</Notice>;

  if (!online) return <Notice>Reconnect to view linked threads or start a thread.</Notice>;
  const history = item.threadHistory;
  const matches = places(item);

  return (
    <>
      {!!history?.threads.length && (
        <View>
          <Heading>Linked threads</Heading>
          {history.threads.map((thread) => (
            <Thread key={thread.threadId} id={thread.threadId} history={thread} close={close} />
          ))}
          {history.more && <Notice>Showing the first {history.threads.length} threads.</Notice>}
        </View>
      )}
      <Heading>Start a thread</Heading>
      {matches.map((place) => (
        <Start
          key={place.workspace.workspaceId}
          workspace={place.workspace}
          reasons={place.reasons}
          seed={issueSeed(item, homeId, place)}
          close={close}
        />
      ))}
      {!matches.length && (
        <Button title="Choose project" onPress={() => setError(openDraft(drafts, issueSeed(item, homeId), close))} />
      )}
      {!!error && <Notice error>{error}</Notice>}
    </>
  );
}

export function ReviewActions({
  row,
  snapshot,
  close,
}: {
  row: github.ProjectPullRequestRow;
  snapshot: github.PullRequestSnapshot;
  close: Close;
}) {
  const [show, setShow] = useState<"Linked threads" | "Review in thread">();
  const { threadsEnabled } = useAppearance();
  const ref = snapshot.summary?.ref;

  if (
    !threadsEnabled ||
    !ref ||
    ref.number !== row.number ||
    !(row.repositoryKey && ref.repositoryId
      ? row.repositoryKey === ref.repositoryId
      : row.repositoryName.toLowerCase() === ref.repositoryName.toLowerCase())
  )
    return null;
  const workspaces = row.workspaces.filter((w) => splitId(w.workspaceId).node === splitId(ref.id).node);

  return (
    <View style={[styles.row, { flexWrap: "wrap" }]}>
      {!!row.linkedThreadIds.length && (
        <Button size="sm" title="Open thread" onPress={() => setShow("Linked threads")} />
      )}
      <Button size="sm" title="Review in thread" onPress={() => setShow("Review in thread")} />
      {show && (
        <Sheet title={show} visible onClose={() => setShow(undefined)}>
          {show === "Linked threads" ? (
            row.linkedThreadIds.map((id) => <Thread key={id} id={id} close={close} />)
          ) : workspaces.length ? (
            workspaces.map((w) => (
              <Start key={w.workspaceId} workspace={w} seed={reviewSeed(snapshot, ref, w, workspaces)} close={close} />
            ))
          ) : (
            <Notice>No workspace uses this repository. Add one in Settings → Projects.</Notice>
          )}
        </Sheet>
      )}
    </View>
  );
}
