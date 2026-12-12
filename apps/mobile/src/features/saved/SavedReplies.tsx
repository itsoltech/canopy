import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { formatRelative } from "@canopy/domain/format";
import { isSavableReply } from "@canopy/client-state/saved-replies";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { Button, IconButton, Sheet } from "../../ui/components";
import { font, styles, useColors } from "../../ui/theme";
import { useTimelineDirectory } from "../timeline/directory";
import { useSaveReply, useSavedReplies } from "./replies";
import { requestVisit } from "./visit";

export function SaveReplyAction({ turn, itemId }: { turn: ui.Turn; itemId: string }) {
  const { currentId: threadId, item } = useTimelineDirectory();
  const source = item(itemId);
  const list = useSavedReplies();
  const saved = list.data?.replies.find((r) => r.threadId === threadId && r.turnId === turn.id && r.itemId === itemId);
  const change = useSaveReply({ threadId, turnId: turn.id, itemId }, saved);
  const c = useColors();

  if (!list.data || splitId(threadId).node || !source || !isSavableReply(source)) return null;

  return (
    <IconButton
      {...change}
      icon="flag"
      style={{ width: 48, height: 48 }}
      disabled={change.disabled || !!list.error}
      label={saved ? "Mark as reviewed" : "Save for later"}
      variant={saved ? "secondary" : "ghost"}
      color={saved ? c.accent : undefined}
    />
  );
}

function SavedRow({ reply, open }: { reply: ui.SavedReply; open: (reply: ui.SavedReply, revise: boolean) => void }) {
  const c = useColors();
  const change = useSaveReply(reply, reply);

  return (
    <View style={{ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Open this reply"
        onPress={() => open(reply, false)}
        style={({ pressed }) => ({
          padding: 8,
          gap: 4,
          borderRadius: 8,
          backgroundColor: pressed ? c.pressed : "transparent",
        })}
      >
        <Text numberOfLines={1} style={[styles.body, { fontFamily: font.medium, color: c.text }]}>
          {reply.threadTitle || "Untitled thread"}
        </Text>
        <Text numberOfLines={3} style={[styles.body, { color: c.soft }]}>
          {reply.preview}
        </Text>
        <View style={[styles.row, { flexWrap: "wrap", columnGap: 12 }]}>
          {reply.archived && <Text style={[styles.meta, { color: c.muted }]}>Archived</Text>}
          {reply.hasNewerReply && <Text style={[styles.meta, { color: c.muted }]}>Newer reply</Text>}
          {reply.savedAt && <Text style={[styles.meta, { color: c.muted }]}>{formatRelative(reply.savedAt)}</Text>}
        </View>
      </Pressable>
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        <Button title="Mark as reviewed" variant="ghost" reserveTouchTarget {...change} />
        {reply.canRequestChanges && (
          <Button
            title="Request changes"
            hint="Add a quote to your draft"
            variant="ghost"
            reserveTouchTarget
            disabled={change.disabled || change.busy}
            onPress={() => open(reply, true)}
          />
        )}
      </View>
    </View>
  );
}

export function SavedReplies() {
  const c = useColors();
  const list = useSavedReplies();
  const { openThread } = useLayout();
  const { queries, workspace } = useSession();
  const [visible, setVisible] = useState(false);
  const rows = list.data?.replies ?? [];

  function open(reply: ui.SavedReply, revise: boolean) {
    setVisible(false);
    workspace.view(reply.threadId).select("thread");

    if (requestVisit(queries, { reply, revise })) openThread(reply.threadId);
  }

  if (list.data === null) return null;

  return (
    <>
      <Button
        size="sm"
        reserveTouchTarget
        title={rows.length ? `Review later (${rows.length})` : "Review later"}
        icon="flag"
        variant="ghost"
        style={{ alignSelf: "flex-start", marginHorizontal: 8 }}
        onPress={() => setVisible(true)}
      />
      <Sheet visible={visible} title="Review later" compact onClose={() => setVisible(false)}>
        {list.error ? (
          <>
            <Text accessibilityRole="alert" style={[styles.body, { color: c.text, padding: 8 }]}>
              Could not load saved replies.
            </Text>
            <Button title="Retry" busy={list.loading} onPress={() => void list.reload().catch(() => {})} />
          </>
        ) : rows.length ? (
          rows.map((reply) => <SavedRow key={reply.id} reply={reply} open={open} />)
        ) : (
          <View style={{ gap: 4, padding: 8 }}>
            {list.data && (
              <Text style={[styles.body, { fontFamily: font.medium, color: c.text }]}>No saved replies</Text>
            )}
            <Text style={[styles.body, { color: c.muted }]}>
              {list.data ? "Choose “Save for later” on an agent’s reply." : "Loading replies…"}
            </Text>
          </View>
        )}
      </Sheet>
    </>
  );
}
