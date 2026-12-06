import type { ui } from "@canopy/contracts";
import { useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { memberLabel } from "@canopy/client-state/room-members";
import { roomResponseLabel } from "@canopy/client-state/room-composer";
import { plural } from "@canopy/domain/humanize";
import { Button, Field, IconButton, Notice, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { ComposerBox } from "../threads/ComposerBox";
import { RoomMaterialPicker } from "./RoomMaterialPicker";
import { RoomMentionPicker } from "./RoomMentionPicker";
import { RoomComposerOptions } from "./RoomComposerOptions";
import { routing } from "./room-message";
import { useRoomComposer, type RoomComposerProps } from "./useRoomComposer";

export function RoomComposer(props: RoomComposerProps) {
  const form = useRoomComposer(props);
  const { room, quote, onClearQuote } = props;
  const { editor, answer, options } = form;
  const { height } = useWindowDimensions();
  const c = useColors();
  const hasMaterials = options.materials.length > 0;

  return (
    <View style={{ gap: 4, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.background }}>
      <DeliveryNotice form={form} room={room} />
      {quote && <QuoteContext form={form} quote={quote} room={room} onClearQuote={onClearQuote} />}
      {!answer && (
        <ScrollView
          style={{
            display: form.opened ? "flex" : "none",
            flexGrow: 0,
            maxHeight: Math.min(height * 0.38, 320),
            backgroundColor: c.inset,
            borderRadius: 12,
          }}
          accessibilityElementsHidden={!form.opened}
          importantForAccessibility={form.opened ? "auto" : "no-hide-descendants"}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          contentContainerStyle={{ gap: 12, padding: 12 }}
        >
          <RoomComposerOptions
            room={room}
            options={options}
            disabled={!form.access}
            recipients={form.recipientBotIds}
            workspaces={form.workspaces}
            change={form.change}
          />
          <RoomMaterialPicker
            key={`${room.epoch}/${form.revision}`}
            room={room}
            selections={options.materials}
            disabled={!form.materialsWritable}
            onChange={(materials) => form.change({ materials })}
            onIncomplete={form.setIncomplete}
          />
          <Button title="Done" size="sm" onPress={() => form.setOpened(false)} />
        </ScrollView>
      )}
      {!answer && options.mode !== "opinions" && (
        <Text numberOfLines={2} style={[styles.caption, { color: c.muted }]}>
          {roomResponseLabel(room, routing(options, editor.value.mentions))}
        </Text>
      )}
      {!answer && !form.opened && (hasMaterials || form.incomplete) && (
        <Button
          title={form.incomplete ? "Finish material selection" : plural(options.materials.length, "material")}
          size="sm"
          variant="text"
          onPress={() => form.setOpened(true)}
        />
      )}
      {!!form.issue && <Notice>{form.issue}</Notice>}
      {form.choosing && editor.trigger && (
        <RoomMentionPicker
          members={room.members}
          query={editor.trigger.query}
          onClose={editor.dismiss}
          onPick={(m) => editor.pick(m, room.members)}
        />
      )}
      <ComposerBox
        inline
        text={editor.value.text}
        onChange={editor.change}
        badges={editor.badges}
        shellCommands={false}
        placeholder={
          answer
            ? "Answer the question…"
            : options.mode === "opinions"
              ? "Message all or @bot…"
              : options.mode === "note"
                ? "Write a note…"
                : "Message the group…"
        }
        label={answer ? "Answer question" : "Group message"}
        files={Number(Boolean(form.excerpt.trim())) + Number(!answer && options.mode === "note" && hasMaterials)}
        attachment={
          !answer && (
            <IconButton icon="plus" size="sm" label="Message options" onPress={() => form.setOpened(!form.opened)} />
          )
        }
        disabled={!form.access}
        canSend={form.valid}
        onSend={form.send}
      />
    </View>
  );
}

type ComposerForm = ReturnType<typeof useRoomComposer>;

function DeliveryNotice({ form, room }: { form: ComposerForm; room: ui.BotRoom }) {
  const c = useColors();
  const [showMembers, setShowMembers] = useState(false);
  const { delivery } = form;

  return (
    <>
      {form.review && (
        <>
          <Notice>Group membership or history changed. Review who can read your message.</Notice>
          <Button title="Review members" size="sm" onPress={() => setShowMembers(true)} />
          <Sheet
            title="Current group members"
            visible={showMembers}
            onClose={() => setShowMembers(false)}
            footer={
              <Button
                title="Continue with these members"
                variant="primary"
                onPress={() => {
                  form.acknowledge();
                  setShowMembers(false);
                }}
              />
            }
          >
            {room.members.map((m) => (
              <Text key={m.botId} style={[styles.body, { color: c.text }]}>
                {memberLabel(m, room.members)}
              </Text>
            ))}
            {!room.members.length && <Notice>No group members.</Notice>}
          </Sheet>
        </>
      )}
      {delivery.failed && (
        <View style={{ gap: 4 }}>
          <Notice error>{delivery.error || "Retrying message…"}</Notice>
          <Text numberOfLines={2} style={[styles.caption, { color: c.muted }]}>
            {delivery.failed.draft.value.text}
          </Text>
          <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
            <Button
              size="sm"
              title="Retry"
              busy={delivery.busy}
              disabled={!delivery.canRetry}
              onPress={delivery.retry}
            />
            {form.editableFailure && (
              <Button size="sm" title="Edit" disabled={delivery.busy} onPress={form.editFailed} />
            )}
            <Button size="sm" title="Discard" variant="ghost" disabled={delivery.busy} onPress={delivery.discard} />
          </View>
        </View>
      )}
      {delivery.busy && !delivery.failed && <Notice>Sending…</Notice>}
    </>
  );
}

function QuoteContext({
  form,
  quote,
  room,
  onClearQuote,
}: {
  form: ComposerForm;
  quote: ui.BotRoomEntry;
  room: ui.BotRoom;
  onClearQuote: () => void;
}) {
  const c = useColors();
  const { answer } = form;
  const member = room.members.find((m) => m.botId === quote.authorBotId);

  const author =
    quote.kind === "workspace_report"
      ? "Canopy"
      : member
        ? memberLabel(member, room.members)
        : quote.authorBotId || "your message";

  return (
    <View
      style={[styles.row, { alignItems: "flex-start", gap: 8, backgroundColor: c.inset, borderRadius: 10, padding: 8 }]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {quote.epoch !== room.epoch ? (
          <>
            <Field
              label="Excerpt"
              editable={form.access && !form.quoteIssue}
              multiline
              maxLength={32000}
              value={form.excerpt}
              onChangeText={form.setExcerpt}
              style={{ maxHeight: 80 }}
            />
            {form.refreshExcerpt && <Button title="Use current excerpt" size="sm" onPress={form.refreshExcerpt} />}
            <Text numberOfLines={2} style={[styles.caption, { color: c.muted }]}>
              Sharing with {room.members.map((m) => memberLabel(m, room.members)).join(", ") || "the current group"}.
            </Text>
          </>
        ) : (
          <>
            <Text style={[styles.label, { color: c.text }]}>
              {answer ? `Answer to ${author} · Visible to the group` : `Reply to ${author}`}
            </Text>
            <Text numberOfLines={2} style={[styles.caption, { color: c.muted }]}>
              {quote.text}
            </Text>
          </>
        )}
      </View>
      <IconButton icon="x-mark" size="sm" label="Remove quote" onPress={onClearQuote} />
    </View>
  );
}
