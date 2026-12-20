import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import { formatRelative } from "@canopy/domain/format";
import { retain, sameItems } from "@canopy/domain/same-items";
import { activityOf, asksAgent, workingLabel } from "@canopy/domain/thread-activity";
import { useOverview } from "../../state/overview";
import { useOverviewThreadStore } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { Alert, Button, IconButton, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { ProjectMark } from "../../ui/ProjectMark";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { useTimeLabel } from "../../ui/time";
import { SettingsGroup } from "../settings/SettingsGroup";

const previewSize = 3;
const scratch = { kind: "scratch", name: "No project", color: "", imageBase64: "" };

interface Props {
  botId: string;
  counts: bots.BotDelegatedThreads | undefined;
  available: boolean;
  onOpen: (threadId: string) => void;
}

export function BotDelegatedThreads({ botId, counts, available, onOpen }: Props) {
  if (counts && available)
    return <ThreadList key={botId} botId={botId} working={counts.working} finished={counts.finished} onOpen={onOpen} />;

  if (counts && !counts.working && !counts.finished) return null;

  return (
    <SettingsGroup title="Delegated threads">
      <Notice>{counts ? countLabel(counts.working, counts.finished) : "Thread status unavailable"}</Notice>
    </SettingsGroup>
  );
}

function countLabel(working: number, finished: number) {
  return `${working.toLocaleString()} working · ${finished.toLocaleString()} finished`;
}

function useDelegatedPage(botId: string, working: number, finished: number) {
  const { client } = useSession();
  const [attempt, setAttempt] = useState(0);

  // Chat messages also replace the bot summary. Only a change to the counters invalidates the list.
  const request = useMemo(
    () => ({ client, botId, working, finished, attempt }),
    [client, botId, working, finished, attempt],
  );

  const [result, setResult] = useState<{ request: typeof request; page?: bots.ListBotDelegatedThreadsResponse }>();

  useEffect(() => {
    const { client, botId } = request;

    if (!client) return;
    const controller = new AbortController();
    const { signal } = controller;
    void client.api.listBotDelegatedThreads({ botId }, { signal, timeoutMs: 15000 }).then(
      (page) => {
        if (!signal.aborted) setResult({ request, page });
      },
      () => {
        if (!signal.aborted) setResult({ request });
      },
    );

    return () => controller.abort();
  }, [request]);

  return {
    page: result?.request.client === client ? result.page : undefined,
    loading: result?.request !== request,
    failed: result?.request === request && !result.page,
    refresh: () => setAttempt((value) => value + 1),
  };
}

function useEntries(page: bots.ListBotDelegatedThreadsResponse | undefined) {
  const store = useOverviewThreadStore();

  const snapshot = useMemo(() => {
    const keep = retain<(ui.Thread | null)[]>(sameItems);

    return () => keep(page?.threads.map((item) => store.thread(item.threadId) ?? null) ?? []);
  }, [page, store]);

  const threads = useSyncExternalStore(store.subscribe, snapshot);

  return (
    page?.threads.flatMap((item, index) => {
      const thread = threads[index];

      return thread && !thread.deletedAt && !thread.archivedAt && thread.status !== "archived"
        ? [{ item, thread }]
        : [];
    }) ?? []
  );
}

const ThreadList = memo(function ThreadList({
  botId,
  working,
  finished,
  onOpen,
}: Pick<Props, "botId" | "onOpen"> & Pick<bots.BotDelegatedThreads, "working" | "finished">) {
  const { page, loading, failed, refresh } = useDelegatedPage(botId, working, finished);
  const [expanded, setExpanded] = useState(false);
  const entries = useEntries(page);
  const { projects } = useOverview();
  const more = entries.length > previewSize;
  const incomplete = page?.hasMore || entries.length !== page?.threads.length;

  // Threads waiting for input or queued for work are absent from both counters.
  if (!working && !finished && !entries.length && !failed) return null;

  return (
    <SettingsGroup
      title="Delegated threads"
      centerHeader
      actions={
        !failed && (
          <IconButton icon="arrow-path" size="sm" label="Refresh delegated threads" busy={loading} onPress={refresh} />
        )
      }
    >
      {(!entries.length || more || incomplete) && <Notice>{countLabel(working, finished)}</Notice>}
      {failed && (
        <Alert tone="error" actions={<Button title="Try again" onPress={refresh} />}>
          Couldn’t load threads.
        </Alert>
      )}
      {entries.slice(0, expanded ? undefined : previewSize).map(({ item, thread }) => (
        <ThreadRow
          key={item.threadId}
          thread={thread}
          state={item.state}
          desktopComputer={item.desktopComputer}
          project={projects.find((project) => project.id === thread.projectId)}
          onOpen={onOpen}
        />
      ))}
      {more && (
        <Button
          size="sm"
          variant="text"
          title={
            expanded
              ? "Show fewer threads"
              : incomplete
                ? `Show ${entries.length} threads`
                : `Show all ${entries.length} threads`
          }
          onPress={() => setExpanded((value) => !value)}
        />
      )}
    </SettingsGroup>
  );
});

function staticLabel(state: string, thread: ui.Thread) {
  switch (state) {
    case "waiting":
      return asksAgent(thread) ? "Asking agent" : "Needs input";
    case "queued":
      return "Queued";
    case "background":
      return "Running in background";
    case "finished":
      if (thread.lastTurnStatus === "failed" || thread.status === "failed") return "Failed";

      if (thread.lastTurnStatus === "interrupted" || thread.status === "interrupted") return "Stopped";

      return "Finished";
    default:
      return "Idle";
  }
}

const ThreadRow = memo(function ThreadRow({
  thread,
  state,
  desktopComputer,
  project,
  onOpen,
}: {
  thread: ui.Thread;
  state: string;
  desktopComputer: string;
  project: ui.Project | undefined;
  onOpen: Props["onOpen"];
}) {
  const c = useColors("settings");
  const type = useTypography();
  const title = thread.title || "Untitled thread";
  const mark = project ?? (thread.projectId ? undefined : scratch);
  const name = desktopComputer || mark?.name;
  const working = state === "working";
  const at = state === "finished" && activityOf(thread);
  const label = working ? "" : staticLabel(state, thread);

  const status = useTimeLabel(
    (now) => (working ? workingLabel(thread, now) : at ? `${label} ${formatRelative(at, now)}` : label),
    working || !!at,
  );

  const color = working ? c.working.text : state === "waiting" ? c.warning : label === "Failed" ? c.danger : c.muted;
  const task = working && thread.tasks?.current ? thread.tasks : undefined;
  const progress = task && `${task.completed}/${task.total} done · ${task.current}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, status, name, progress].filter(Boolean).join(", ")}
      onPress={() => onOpen(thread.id)}
      style={({ pressed }) => [styles.row, local.row, pressed && { backgroundColor: c.pressed }]}
    >
      <View style={[local.mark, { height: type.chrome.lineHeight }]}>
        {desktopComputer ? <Icon name="computer-desktop" color={c.muted} /> : <ProjectMark project={mark} />}
      </View>
      <View style={local.copy}>
        <Text
          numberOfLines={2}
          style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text }]}
        >
          {title}
        </Text>
        <Text numberOfLines={2} style={[type.meta, { color: c.muted }]}>
          <Text style={{ color }}>{status}</Text>
          {name ? ` · ${name}` : ""}
        </Text>
        {progress && (
          <Text numberOfLines={1} style={[type.meta, { color: c.muted }]}>
            {progress}
          </Text>
        )}
      </View>
      <Icon name="chevron-right" color={c.faint} />
    </Pressable>
  );
});

const local = StyleSheet.create({
  row: { minHeight: 48, borderRadius: 8 },
  mark: { alignSelf: "flex-start", justifyContent: "center" },
  copy: { minWidth: 0, flex: 1, gap: 2 },
});
