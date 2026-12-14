import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, Text } from "react-native";
import type { ui } from "@canopy/contracts";
import { Segmented, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { useOpenProjectMessage } from "./project-message-jump";
import { useProjectSearchSupport } from "./useProjectMessages";
import { MessageSearch, ProjectMessageResults } from "./ProjectSearchSheet";
import { isStandaloneMessage } from "./timeline-entries";

interface ThreadSearch {
  thread?: ui.Thread;
  turns: ui.Turn[];
  items: ui.TimelineItem[];
  onClose: () => void;
  hasMore: boolean;
  history: { loading: boolean; error: string; load: () => Promise<void> };
}

export function ThreadSearchSheet({ visible, ...props }: ThreadSearch & { visible: boolean }) {
  return (
    <Sheet visible={visible} title="Search messages" onClose={props.onClose} scroll={false}>
      {visible && <SearchContent {...props} />}
    </Sheet>
  );
}

const scopes = [
  { value: "thread", label: "This thread" },
  { value: "project", label: "Project" },
] as const;

function SearchContent(props: ThreadSearch) {
  const { thread, onClose } = props;
  const [scope, setScope] = useState<"thread" | "project">("thread");
  const { supported } = useProjectSearchSupport(!!thread && !thread.nodeId);

  return (
    <MessageSearch>
      {(query) => (
        <>
          {supported && <Segmented options={scopes} value={scope} onChange={setScope} />}
          {supported && scope === "project" ? (
            <ProjectMessageResults initialProjectId={thread?.projectId} query={query} onClose={onClose} />
          ) : (
            <ThreadMatches {...props} query={query} />
          )}
        </>
      )}
    </MessageSearch>
  );
}

/** Only an active search in this thread reads history through to the beginning. */
function ThreadMatches({ thread, onClose, turns, items, query, hasMore, history }: ThreadSearch & { query: string }) {
  const c = useColors();
  const needle = query.trim().toLowerCase();
  const choose = useOpenProjectMessage(onClose);

  const matches = useMemo(() => {
    if (!needle) return [];

    const visible = new Set(turns.map((turn) => `${turn.fromThreadId}:${turn.id}`));

    return [
      ...turns.map((turn) => ({
        id: `${turn.fromThreadId}:${turn.id}/input`,
        text: turn.messageText || turn.inputText,
        source: turn.fromThreadId,
        turnId: turn.id,
        itemId: "",
        canOpen: turn.shellCommand === undefined,
      })),
      ...items.flatMap((entry) =>
        entry.item?.content.case === "agentMessage" ||
        (entry.item?.content.case === "userMessage" && isStandaloneMessage(entry))
          ? [
              {
                id: `${entry.fromThreadId}:${entry.turnId}/item:${entry.item.itemId}`,
                text: entry.item.content.value.text,
                source: entry.fromThreadId,
                turnId: entry.turnId,
                itemId: entry.item.itemId,
                canOpen:
                  isStandaloneMessage(entry) ||
                  (!entry.item.parentItemId && visible.has(`${entry.fromThreadId}:${entry.turnId}`)),
              },
            ]
          : [],
      ),
    ].filter((entry) => entry.text.toLowerCase().includes(needle));
  }, [needle, turns, items]);

  useEffect(() => {
    if (needle && hasMore && !history.loading && !history.error) void history.load();
  }, [needle, hasMore, history]);

  return (
    <FlatList
      data={matches}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ gap: 16, paddingBottom: 20 }}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={5}
      renderItem={({ item }) => {
        const message = <Text style={[styles.body, { color: c.body }]}>{item.text}</Text>;

        if (!thread || !item.canOpen) return message;

        return (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Open this message in its thread"
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: "center",
              backgroundColor: pressed ? c.pressed : undefined,
            })}
            onPress={() =>
              choose({
                threadId: thread.id,
                sourceThreadId: item.source || thread.id,
                turnId: item.turnId,
                itemId: item.itemId,
              })
            }
          >
            {message}
          </Pressable>
        );
      }}
      ListEmptyComponent={
        needle && !hasMore && !history.loading ? (
          <Text style={[styles.meta, { color: c.muted }]}>No matching messages</Text>
        ) : undefined
      }
      ListFooterComponent={needle ? <HistoryFooter hasMore={hasMore} history={history} /> : undefined}
    />
  );
}
