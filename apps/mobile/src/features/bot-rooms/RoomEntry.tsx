import { memo, useMemo } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import type { ParticipantView } from "@canopy/domain/bot-chat";
import { entryExcerpt } from "@canopy/client-state/room-view";
import { Button } from "../../ui/Button";
import { font, styles, useColors } from "../../ui/theme";
import { ChatBubble } from "../bots/ChatBubble";
import { useClock } from "../settings/display";
import { FinishFinding } from "./FinishFinding";
import { RoomEntryMaterials } from "./RoomEntryMaterials";
import { RoomReplyLink } from "./RoomReplyLink";
import { SnapshotSources } from "./SnapshotSources";
import { ROOM_GUTTER } from "./room-rows";
import type { RoomControl } from "./useRoomControl";

const labels = new Map([
  ["question_to_owner", "Question for you"],
  ["workspace_report", "Workspace report"],
  ["correction", "Correction"],
  ["consultation", "Consultation"],
]);

/**
 * One room message: what it is and what it answers, the bubble as in a direct chat, the materials shared with it,
 * and for a synthesis the replies it was written from.
 */
export const RoomEntry = memo(function RoomEntry({
  entry,
  replyId,
  room,
  sender,
  entries,
  author,
  job,
  caption,
  awaitingAnswer,
  findings,
  busy,
  onReply,
  onControl,
  onJump,
}: {
  entry: ui.BotRoomEntry;
  /** The message this one answers, when the conversation above does not already show it. */
  replyId: string;
  room: ui.BotRoom;
  /** Missing for your own messages. A sender that is not a bot has a name and no avatar. */
  sender: ParticipantView | undefined;
  entries: ReadonlyMap<string, ui.BotRoomEntry>;
  author: (id: string) => string;
  job: ui.BotRoomAssignment | undefined;
  /** How the owner asked, on the request itself. */
  caption: string;
  awaitingAnswer: boolean;
  findings: readonly ui.BotFinishFinding[];
  busy: boolean;
  onReply: (entry: ui.BotRoomEntry) => void;
  onControl: (input: RoomControl) => void;
  onJump: (entryId: string) => void;
}) {
  const c = useColors();
  const clock = useClock();
  const active = !room.archived && entry.epoch === room.epoch;
  const mine = !entry.authorBotId && entry.kind !== "workspace_report";
  const quoted = entries.get(replyId);
  const title = labels.get(entry.kind) || (job?.role === "synthesis" ? "Synthesis" : caption);
  const heading = [title, entry.afterCollectionClosed && "After collection closed"].filter(Boolean).join(" · ");
  const directReply = active && !busy && entry.kind !== "question_to_owner";
  const stamp = new Date(entry.createdAt);
  const at = Number.isNaN(stamp.valueOf()) ? undefined : stamp;
  const bot = sender?.kind === "bot";

  const sources =
    job?.role === "synthesis" && job.snapshotRevision > 0 && entry.kind !== "correction" ? job : undefined;

  const inset = mine ? ({ alignItems: "flex-end" } as const) : { paddingLeft: ROOM_GUTTER };
  const reply = () => onReply(entry);

  const bubbleMessage = useMemo(
    () => ({ id: entry.id, senderId: sender?.id ?? "me", at, text: entry.text }),
    [entry.id, sender?.id, at, entry.text],
  );

  return (
    <View style={{ gap: 4 }}>
      <EntryHeader
        heading={heading}
        mine={mine}
        link={
          replyId
            ? quoted
              ? entryExcerpt(quoted, author)
              : entry.quoteEntryId
                ? "Earlier message"
                : "Original request"
            : ""
        }
        onJump={() => onJump(replyId)}
      />
      {!!entry.text && (
        <View style={!mine && !bot ? inset : undefined}>
          <ChatBubble
            message={bubbleMessage}
            sender={sender}
            side={mine ? "end" : "start"}
            mine={mine}
            first
            last
            showName={!mine}
            gutter={bot}
            onReply={directReply ? reply : undefined}
          />
        </View>
      )}
      {entry.materials.length > 0 && (
        <View style={inset}>
          <View style={{ width: "100%", maxWidth: 420 }}>
            <RoomEntryMaterials
              entry={entry}
              room={room}
              busy={busy}
              onRevoke={(materialId) => onControl({ action: "revoke_material", materialId })}
            />
          </View>
          {!entry.text && at && (
            <Text style={[styles.meta, { paddingHorizontal: 12, color: c.muted }]}>{clock.messageTime(at)}</Text>
          )}
        </View>
      )}
      {(findings.length > 0 || sources) && (
        <View style={[inset, { gap: 8 }]}>
          {findings.map((finding) => (
            <FinishFinding key={finding.id} finding={finding} currentEntryId={entry.id} onJump={onJump} />
          ))}
          {sources && <SynthesisSources job={sources} entries={entries} author={author} onJump={onJump} />}
        </View>
      )}
      {!room.archived && (!active || awaitingAnswer || (!entry.text && directReply)) && (
        <View style={inset}>
          <Button
            variant="text"
            size="sm"
            title={!active ? "Share excerpt" : awaitingAnswer ? "Answer question" : "Reply"}
            disabled={busy}
            style={{ alignSelf: mine ? "flex-end" : "flex-start" }}
            onPress={reply}
          />
        </View>
      )}
    </View>
  );
});

/** Above the bubble: what kind of message this is, and the message it answers. */
function EntryHeader({
  heading,
  link,
  mine,
  onJump,
}: {
  heading: string;
  link: string;
  mine: boolean;
  onJump: () => void;
}) {
  const c = useColors();

  return (
    <>
      {!!heading && (
        <Text
          style={[
            styles.meta,
            { paddingRight: 12, paddingLeft: mine ? 12 : ROOM_GUTTER + 12, textAlign: mine ? "right" : "left" },
            { fontFamily: font.medium, color: c.muted },
          ]}
        >
          {heading}
        </Text>
      )}
      {!!link && (
        <View style={[{ flexDirection: "row" }, mine ? { justifyContent: "flex-end" } : { paddingLeft: ROOM_GUTTER }]}>
          <RoomReplyLink end={mine} label={link} onPress={onJump} />
        </View>
      )}
    </>
  );
}

function SynthesisSources({
  job,
  entries,
  author,
  onJump,
}: {
  job: ui.BotRoomAssignment;
  entries: ReadonlyMap<string, ui.BotRoomEntry>;
  author: (id: string) => string;
  onJump: (entryId: string) => void;
}) {
  return (
    <SnapshotSources
      label="Sources for this synthesis"
      revision={job.snapshotRevision}
      sources={job.sources}
      missing={job.missingBotIds}
      entries={entries}
      author={author}
      onJump={onJump}
    />
  );
}
