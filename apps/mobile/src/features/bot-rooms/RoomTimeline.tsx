import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { bots, ui } from "@canopy/contracts";
import { botParticipant, type ParticipantView } from "@canopy/domain/bot-chat";
import { roomAuthor } from "@canopy/client-state/room-members";
import { requestCaption, waitingQuestions } from "@canopy/client-state/room-view";
import { useAppearance } from "../../state/appearance";
import { useKnownBots } from "../../state/bot-list";
import { useOverview } from "../../state/overview";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { LatestButton } from "../../ui/components";
import { useContentInsets } from "../../ui/ScreenFrame";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { motion, smoothOut, useMotion, useReducedMotion } from "../../ui/motion";
import { ArrivingCell } from "../../ui/MotionViews";
import { styles, useColors } from "../../ui/theme";
import { useFollowingList } from "../../ui/useFollowingList";
import { DiscussionControls } from "./DiscussionControls";
import { RoomActivity } from "./RoomActivity";
import { RoomEntry } from "./RoomEntry";
import {
  RoomArrivals,
  entryContext,
  membershipLine,
  roomRows,
  type RoomEntryRow,
  type RoomRow,
  type RoomRows,
} from "./room-rows";
import type { RoomControl } from "./useRoomControl";
import { useRoomJump } from "./useRoomJump";

export interface RoomTimelineProps {
  view: ui.BotRoomView;
  /** A room action is running, or there is no connection: controls rest. */
  busy: boolean;
  onReply: (entry: ui.BotRoomEntry) => void;
  onControl: (input: RoomControl) => void;
  /** Loads the page before the oldest loaded message. A rejection is reported under the button. */
  onEarlier: () => Promise<void>;
  /** Loads history until the message is in `view`; false when it cannot be found. */
  onJump: (entryId: string) => Promise<boolean>;
  /** A message to reveal; a new object asks again. An empty id returns to the latest message. */
  target?: { id: string } | undefined;
}

/** What every row needs to name people and act; one object so rows do not each take a dozen props. */
interface RoomContext {
  view: ui.BotRoomView;
  room: ui.BotRoom;
  rows: RoomRows;
  questions: readonly ui.BotRoomEntry[];
  author: (id: string) => string;
  participant: (botId: string) => ParticipantView;
  caption: (discussion: ui.BotRoomDiscussion) => string;
  busy: boolean;
  writable: boolean;
  onReply: (entry: ui.BotRoomEntry) => void;
  onControl: (input: RoomControl) => void;
  onJump: (entryId: string) => void;
}

const roomRowKey = (row: RoomRow) => row.id;

/**
 * A room's conversation in time order, newest at the bottom: messages as in a direct chat, and after them the
 * work still in progress, one group per request. The shell owns the header, the composer and the keyboard; this
 * list only fills the space it is given.
 */
export function RoomTimeline({ view, busy, onReply, onControl, onEarlier, onJump, target }: RoomTimelineProps) {
  const c = useColors();
  const { rise } = useMotion();
  const { top } = useContentInsets();
  const room = view.room;
  const following = useFollowingList<RoomRow>();
  const known = useKnownBots();
  const { projects } = useOverview();
  const { botsEnabled, modulesReady } = useAppearance();
  const rows = useMemo(() => roomRows(view), [view]);
  const questions = useMemo(() => waitingQuestions(view), [view]);
  const people = useMemo(() => roomPeople(room, known), [room, known]);
  const jump = useRoomJump(rows.latestFirst, following, onJump);
  const earlier = useEarlier(onEarlier);
  const [arrivals] = useState(() => new RoomArrivals());
  const reveal = useEffectEvent((id: string) => void jump.open(id));

  useEffect(() => {
    arrivals.commit(rows.latestFirst);
  }, [arrivals, rows]);

  useEffect(() => {
    if (target) reveal(target.id);
  }, [target]);

  const workspaces = useMemo(() => projects.flatMap((project) => project.workspaces), [projects]);
  const openJump = useCallback((id: string) => void jump.open(id), [jump.open]);
  const writable = modulesReady && botsEnabled;

  const context = useMemo<RoomContext | undefined>(() => {
    if (!room) return undefined;

    return {
      view,
      room,
      rows,
      questions,
      ...people,
      caption(discussion) {
        const workspace = workspaces.find((item) => item.id === discussion.workspaceId);

        return requestCaption(discussion, people.author, workspace?.label || workspace?.rootPath);
      },
      busy,
      writable,
      onReply,
      onControl,
      onJump: openJump,
    };
  }, [view, room, rows, questions, people, workspaces, busy, writable, onReply, onControl, openJump]);

  const renderItem = useCallback(
    ({ item }: { item: RoomRow }) => {
      if (!context) return null;

      return (
        <ArrivingCell entering={arrivals.fresh(item) ? rise.entering : undefined}>
          {item.work ? (
            <RoomActivity
              work={item.work}
              questions={questions}
              linked={rows.live.length > 1 || rows.lastDiscussionId !== item.work.discussion.id}
              request={rows.entries.get(item.work.discussion.id)}
              participant={people.participant}
              author={people.author}
              busy={busy}
              writable={context.writable}
              onControl={onControl}
              onJump={context.onJump}
            />
          ) : (
            <EntryRow row={item} marked={jump.marked === item.id} context={context} />
          )}
        </ArrivingCell>
      );
    },
    [context, arrivals, rise.entering, questions, rows, people, busy, onControl, jump.marked],
  );

  const contentContainerStyle = useMemo(() => [styles.page, { gap: 0, flexGrow: 1, paddingBottom: top + 16 }], [top]);

  const listFooter = useMemo(
    () =>
      rows.latestFirst.length ? (
        <HistoryFooter hasMore={view.nextBeforeSequence !== undefined} history={earlier} />
      ) : (
        <Text style={[styles.meta, { color: c.muted, textAlign: "center" }]}>No messages yet</Text>
      ),
    [rows.latestFirst.length, view.nextBeforeSequence, earlier, c.muted],
  );

  if (!room || !context) return null;

  return (
    <View style={styles.fill}>
      <Animated.FlatList
        {...following.listProps}
        style={styles.fill}
        data={rows.latestFirst}
        keyExtractor={roomRowKey}
        initialNumToRender={10}
        maxToRenderPerBatch={6}
        windowSize={7}
        updateCellsBatchingPeriod={32}
        contentContainerStyle={contentContainerStyle}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={jump.failed}
        renderItem={renderItem}
        // Inverted: the footer is above the oldest loaded message.
        ListFooterComponent={listFooter}
      />
      {jump.missing && (
        <View style={{ position: "absolute", top: top + 8, left: 16, right: 16 }}>
          <Alert actions={<Button size="sm" title="Dismiss" onPress={jump.dismiss} />}>
            The linked message is unavailable.
          </Alert>
        </View>
      )}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        <LatestButton visible={!following.atBottom} onPress={following.showLatest} />
      </View>
    </View>
  );
}

function roomPeople(room: ui.BotRoom | undefined, known: readonly bots.Bot[]) {
  const directory = new Map(known.map((bot) => [bot.id, botParticipant(bot)]));
  const author = (id: string) => (room ? roomAuthor(id, room, known) : id);

  return {
    author,
    participant: (id: string): ParticipantView => ({ ...directory.get(id), kind: "bot", id, name: author(id) }),
  };
}

/** The shell's history loader as the footer reads it: one read at a time, and what went wrong with the last one. */
function useEarlier(onEarlier: () => Promise<void>) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function load() {
    if (running.current) return;
    running.current = true;
    setLoading(true);
    setError("");

    try {
      await onEarlier();
    } catch {
      setError("Could not load earlier messages. Try again.");
    } finally {
      running.current = false;
      setLoading(false);
    }
  }

  return { loading, error, load };
}

/** One message with what belongs to it: the membership line before it and what stays open after its request. */
const EntryRow = memo(function EntryRow({
  row,
  marked,
  context,
}: {
  row: RoomEntryRow;
  marked: boolean;
  context: RoomContext;
}) {
  const c = useColors();
  const { view, room, rows, author } = context;
  const entry = row.entry;
  const { discussion, job, replyId, settled, findings } = entryContext(view, rows, room, row);
  const line = membershipLine(entry, row.previous, room);

  return (
    <View style={{ paddingTop: 12 }}>
      {!!line && (
        <Text style={[styles.meta, { paddingVertical: 12, color: c.muted, textAlign: "center" }]}>{line}</Text>
      )}
      <Marked on={marked}>
        <RoomEntry
          entry={entry}
          replyId={replyId}
          room={room}
          sender={
            entry.kind === "workspace_report"
              ? { id: "gateway", kind: "user", name: "Canopy" }
              : entry.authorBotId
                ? context.participant(entry.authorBotId)
                : undefined
          }
          entries={rows.entries}
          author={author}
          job={job}
          caption={discussion?.id === entry.id ? context.caption(discussion) : ""}
          awaitingAnswer={context.questions.some((question) => question.id === entry.id)}
          findings={findings}
          busy={context.busy}
          onReply={context.onReply}
          onControl={context.onControl}
          onJump={context.onJump}
        />
      </Marked>
      {discussion && settled && (
        <DiscussionControls
          room={room}
          discussion={discussion}
          missed={settled.missed}
          retry={settled.retry}
          refresh={settled.refresh}
          entries={rows.entries}
          participant={context.participant}
          author={author}
          busy={context.busy}
          writable={context.writable}
          onControl={context.onControl}
          onJump={context.onJump}
        />
      )}
    </View>
  );
});

/** A message a link led to stands out for a moment: mount the animated tint only while active or fading out. */
function Marked({ on, children }: { on: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(on);

  if (on && !mounted) setMounted(true);

  return (
    <View>
      {mounted && <MarkedOverlay on={on} onHidden={() => setMounted(false)} />}
      {children}
    </View>
  );
}

function MarkedOverlay({ on, onHidden }: { on: boolean; onHidden: () => void }) {
  const c = useColors();
  const reduced = useReducedMotion();
  const glow = useSharedValue(0);
  const onRef = useRef(on);
  onRef.current = on;

  const hideIfOff = useCallback(() => {
    if (!onRef.current) onHidden();
  }, [onHidden]);

  useEffect(() => {
    const duration = reduced ? 0 : on ? motion.fast : motion.slow;

    glow.set(
      withTiming(on ? 1 : 0, { duration, easing: smoothOut }, (finished) => {
        if (finished && !on) scheduleOnRN(hideIfOff);
      }),
    );
  }, [glow, hideIfOff, on, reduced]);

  const tint = useAnimatedStyle(() => ({ opacity: glow.get() }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { marginHorizontal: -8, marginVertical: -4, borderRadius: 12 }, tint]}
    >
      <View style={[styles.fill, { borderRadius: 12, backgroundColor: c.softAccent }]} />
    </Animated.View>
  );
}
