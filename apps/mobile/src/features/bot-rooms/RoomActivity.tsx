import { useState } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import type { ParticipantView } from "@canopy/domain/bot-chat";
import { jobStep, type JobStep, type LiveWork } from "@canopy/client-state/room-activity";
import { entryExcerpt } from "@canopy/client-state/room-view";
import { IconButton } from "../../ui/Button";
import { LiveText } from "../../ui/LiveText";
import { Swap } from "../../ui/MotionViews";
import { PickerSheet, type PickerSection } from "../../ui/Picker";
import { font, styles, useColors } from "../../ui/theme";
import { MascotAvatar } from "../bots/BotAvatar";
import { botInk } from "../bots/bot-ink";
import { useClock } from "../settings/display";
import { RoomReplyLink } from "./RoomReplyLink";
import { ROOM_GUTTER, nameList } from "./room-rows";
import type { RoomControl } from "./useRoomControl";

/**
 * Work in progress on one request, at the end of the conversation where the replies will land: a status line per
 * bot at work and one line for the bots still waiting for a turn. A reply replaces its bot's line; nothing stays
 * here afterwards. One quiet menu beside the lines holds the actions: stopping one reply, closing the collection
 * (replies already under way may still arrive) and stopping the whole request.
 */
export function RoomActivity({
  work,
  questions,
  linked,
  request,
  participant,
  author,
  busy,
  writable,
  onControl,
  onJump,
}: {
  work: LiveWork;
  questions: readonly ui.BotRoomEntry[];
  /** Name the request: the conversation above no longer makes it obvious. */
  linked: boolean;
  /** The request these replies answer, unless it is older than the loaded messages. */
  request: ui.BotRoomEntry | undefined;
  participant: (botId: string) => ParticipantView;
  author: (id: string) => string;
  busy: boolean;
  /** The room's project takes new work. Closing a collection starts some; stopping never needs it. */
  writable: boolean;
  onControl: (input: RoomControl) => void;
  onJump: (entryId: string) => void;
}) {
  const c = useColors();
  const clock = useClock();
  const [menu, setMenu] = useState(false);
  const discussion = work.discussion;
  const collecting = discussion.status === "collecting";
  // A lead's request has a collection that closes and a synthesis that follows; a group message only has replies.
  const led = discussion.mode === "synthesis" || discussion.mode === "consultation";
  const jobs = [...work.active, ...work.queued];
  // One bot waiting for a turn reads like any other line; several fold into one.
  const lines = work.queued.length === 1 ? jobs : work.active;
  const queue = work.queued.length > 1 ? work.queued.map((job) => participant(job.botId)) : [];
  const deadline = new Date(discussion.deadline);

  const phase =
    !led && jobs.length
      ? ""
      : collecting
        ? "Collecting replies" + (Number.isNaN(deadline.valueOf()) ? "" : " until " + clock.messageTime(deadline))
        : discussion.status === "synthesizing"
          ? "Writing the synthesis…"
          : "";

  const asked = (job: ui.BotRoomAssignment) =>
    collecting &&
    job.status === "running" &&
    job.role === "consult" &&
    questions.some((question) => question.discussionId === discussion.id && question.authorBotId === job.botId);

  // The second section draws its own separator.
  const actions: PickerSection<string>[] = [
    { options: jobs.map((job) => ({ value: job.id, label: "Stop reply from " + author(job.botId) })) },
    {
      options: [
        ...(collecting ? [{ value: "close_collection", label: "Close collection", disabled: !writable }] : []),
        { value: "stop_discussion", label: "Stop request" },
      ],
    },
  ];

  function act(choice: string) {
    const job = jobs.find((candidate) => candidate.id === choice);

    onControl(
      job
        ? { action: "stop_assignment", discussionId: discussion.id, assignmentId: job.id }
        : { action: choice, discussionId: discussion.id },
    );
  }

  return (
    <View style={{ gap: 6, paddingTop: 12 }}>
      {linked && (
        <View style={{ flexDirection: "row", paddingLeft: ROOM_GUTTER }}>
          <RoomReplyLink
            label={request ? entryExcerpt(request, author) : "View request"}
            onPress={() => onJump(discussion.id)}
          />
        </View>
      )}
      {/* A fixed column keeps the menu still while statuses change, and in one place for every request. */}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 4, maxWidth: 360 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          {lines.map((job) => (
            <RoomStatusLine key={job.id} bot={participant(job.botId)} step={jobStep(job, asked(job))} />
          ))}
          {queue.length > 0 && <QueueLine bots={queue} />}
          {!!phase && <Text style={[styles.meta, { paddingLeft: ROOM_GUTTER, color: c.muted }]}>{phase}</Text>}
        </View>
        <IconButton
          icon="ellipsis-horizontal"
          size="sm"
          label="Reply actions"
          disabled={busy}
          onPress={() => setMenu(true)}
        />
      </View>
      <PickerSheet
        title="Reply actions"
        visible={menu}
        onClose={() => setMenu(false)}
        sections={actions.filter((section) => section.options.length > 0)}
        onSelect={act}
      />
    </View>
  );
}

/** What one bot is doing now, beside its avatar, as under a direct chat; here with its name. */
function RoomStatusLine({ bot, step }: { bot: ParticipantView; step: JobStep }) {
  const c = useColors();

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${bot.name}: ${step.label}`}
      accessibilityLiveRegion="polite"
      style={styles.row}
    >
      <MascotAvatar id={bot.id} name={bot.name} shape={bot.shape} color={bot.color} size={28} state={step.state} />
      <Text
        numberOfLines={1}
        style={[styles.body, { flexShrink: 1, fontFamily: font.medium, color: botInk(bot.color, c.dark, c.soft) }]}
      >
        {bot.name}
      </Text>
      <Swap value={step.label} style={{ flexShrink: 0 }}>
        {step.label.endsWith("…") ? (
          <LiveText style={styles.body}>{step.label}</LiveText>
        ) : (
          <Text style={[styles.body, { color: c.muted }]}>{step.label}</Text>
        )}
      </Swap>
    </View>
  );
}

const STACK_LIMIT = 3;

/** Bots waiting for a turn, folded into one line: their avatars, their names, and that they are queued. */
function QueueLine({ bots }: { bots: readonly ParticipantView[] }) {
  const c = useColors();
  const names = nameList(bots.map((bot) => bot.name));

  return (
    <View accessible accessibilityRole="text" accessibilityLabel={`${names}: Queued`} style={styles.row}>
      <View style={{ flexDirection: "row" }}>
        {bots.slice(0, STACK_LIMIT).map((bot, index) => (
          <View
            key={bot.id}
            style={{ marginLeft: index ? -12 : 0, borderRadius: 14, borderWidth: 2, borderColor: c.background }}
          >
            <MascotAvatar id={bot.id} name={bot.name} shape={bot.shape} color={bot.color} size={24} alive={false} />
          </View>
        ))}
      </View>
      <Text numberOfLines={1} style={[styles.body, { flexShrink: 1, color: c.muted }]}>
        {names}
      </Text>
      <Text style={[styles.body, { color: c.muted }]}>Queued</Text>
    </View>
  );
}
