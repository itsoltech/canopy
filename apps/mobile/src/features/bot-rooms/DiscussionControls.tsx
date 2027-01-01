import { useState } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import type { ParticipantView } from "@canopy/domain/bot-chat";
import type { MissedReply } from "@canopy/client-state/room-activity";
import { Button } from "../../ui/Button";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { font, styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { MascotAvatar } from "../bots/BotAvatar";
import { SnapshotSources } from "./SnapshotSources";
import { ROOM_GUTTER, nameList } from "./room-rows";
import type { RoomControl } from "./useRoomControl";

/**
 * What stays under a request once work on it ended, after its last message: who did not reply and why, and a
 * synthesis the owner can start again with a lead and the collected sources. Finished replies speak for
 * themselves and get no status here.
 */
export function DiscussionControls({
  room,
  discussion,
  missed,
  retry,
  refresh,
  entries,
  participant,
  author,
  busy,
  writable,
  onControl,
  onJump,
}: {
  room: ui.BotRoom;
  discussion: ui.BotRoomDiscussion;
  missed: readonly MissedReply[];
  retry: boolean;
  refresh: boolean;
  entries: ReadonlyMap<string, ui.BotRoomEntry>;
  participant: (botId: string) => ParticipantView;
  author: (id: string) => string;
  busy: boolean;
  writable: boolean;
  onControl: (input: RoomControl) => void;
  onJump: (entryId: string) => void;
}) {
  const c = useColors();
  const [choosing, setChoosing] = useState(false);
  const anchor = usePickerAnchor();
  const resting = busy || !writable;
  const [selectedLead, setSelectedLead] = useState("");
  const lead = selectedLead || discussion.leadBotId;
  const act = (action: string) => onControl({ action, discussionId: discussion.id, leadBotId: lead });

  return (
    <View style={{ gap: 8, paddingTop: 8 }}>
      {missed.map((reply) => (
        <MissedReplyLine key={reply.key} reply={reply} participant={participant} author={author} />
      ))}
      {(retry || refresh) && (
        <View style={{ gap: 8, maxWidth: 384, paddingLeft: ROOM_GUTTER }}>
          {discussion.newerMaterial && (
            <Text style={[styles.meta, { color: c.text }]}>New replies are available since this snapshot.</Text>
          )}
          {discussion.snapshotRevision > 0 && (
            <SnapshotSources
              label="Collection snapshot"
              revision={discussion.snapshotRevision}
              sources={discussion.sources}
              missing={discussion.missingBotIds}
              entries={entries}
              author={author}
              onJump={onJump}
            />
          )}
          <SelectField
            ref={anchor}
            label="Synthesis lead"
            value={lead ? author(lead) : "Choose a lead"}
            disabled={resting}
            expanded={choosing}
            onPress={() => setChoosing(true)}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {retry && (
              <Button size="sm" title="Retry synthesis" disabled={resting} onPress={() => act("retry_synthesis")} />
            )}
            {refresh && (
              <Button size="sm" title="Refresh synthesis" disabled={resting} onPress={() => act("refresh_synthesis")} />
            )}
          </View>
          <PickerSheet
            anchor={anchor}
            title="Synthesis lead"
            visible={choosing}
            onClose={() => setChoosing(false)}
            value={lead}
            sections={[
              { options: room.members.map((member) => ({ value: member.botId, label: author(member.botId) })) },
            ]}
            onSelect={setSelectedLead}
          />
        </View>
      )}
    </View>
  );
}

function MissedReplyLine({
  reply,
  participant,
  author,
}: {
  reply: MissedReply;
  participant: (botId: string) => ParticipantView;
  author: (id: string) => string;
}) {
  const c = useColors();
  const rose = useTone("rose").text;
  const who = nameList(reply.botIds.map(author));

  if (!reply.failed)
    return (
      <Text style={[styles.meta, { paddingLeft: ROOM_GUTTER, color: c.muted }]}>
        {who} {reply.synthesis ? "didn't write the synthesis." : "didn't reply."} {reply.detail}
      </Text>
    );
  const bot = participant(reply.botIds[0] ?? "");

  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <MascotAvatar id={bot.id} name={bot.name} shape={bot.shape} color={bot.color} size={28} state="error" />
      <View accessible accessibilityRole="text" style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.body, { fontFamily: font.medium, color: rose }]}>
          {who} {reply.synthesis ? "couldn't write the synthesis" : "couldn't reply"}
        </Text>
        {!!reply.detail && (
          <Text selectable style={[styles.body, { color: c.muted }]}>
            {reply.detail}
          </Text>
        )}
      </View>
    </View>
  );
}
