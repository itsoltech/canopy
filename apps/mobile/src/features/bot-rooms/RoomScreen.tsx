import { useState } from "react";
import { View } from "react-native";
import { Redirect } from "expo-router";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { waitingQuestions } from "@canopy/client-state/room-view";
import { useSession } from "../../state/session";
import { useContentStyleInsets } from "../../ui/ScreenFrame";
import { useColors } from "../../ui/theme";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { Button, Notice } from "../../ui/components";
import { ChatBlurTarget } from "../navigation/ChatBlurTarget";
import { ChatScreenFrame } from "../navigation/ChatScreenFrame";
import { ComposerViewport } from "../composer/ComposerViewport";
import { RoomComposer } from "./RoomComposer";
import { RoomTimeline } from "./RoomTimeline";
import { RoomHeader } from "./RoomHeader";
import { useRoomHistory } from "./useRoomHistory";
import { useRoomControl } from "./useRoomControl";

export function RoomScreen({ roomId }: { roomId: string }) {
  const { session } = useSession();

  if (!session) return <Redirect href="/pair" />;

  return <Conversation key={JSON.stringify([session.fingerprint, session.deviceId, roomId])} roomId={roomId} />;
}

function Conversation({ roomId }: { roomId: string }) {
  const c = useColors();
  const history = useRoomHistory(roomId);
  const { view } = history;
  const room = view?.room;
  const refresh = () => void history.refresh();
  const actions = useRoomControl(room, history.apply, refresh);
  const [target, setTarget] = useState<{ id: string }>();
  const { online, queries } = useSession();
  const [quoted, setQuoted] = useState<{ entry: ui.BotRoomEntry; epoch: number }>();

  const quote =
    quoted && quoted.epoch === room?.epoch
      ? (view?.entries.find((entry) => entry.id === quoted.entry.id) ?? quoted.entry)
      : undefined;

  const questions = view ? waitingQuestions(view) : [];

  function reply(entry: ui.BotRoomEntry) {
    if (!room) return;
    const { id, kind, epoch, authorBotId } = entry;
    setQuoted({ entry: create(ui.BotRoomEntrySchema, { id, kind, epoch, authorBotId }), epoch: room.epoch });
  }

  function sent(next: ui.BotRoomView) {
    history.apply(next);
    queries.invalidate((name) => name.startsWith("ListBotRooms:"));
    setTarget({ id: "" });
  }

  return (
    <ChatScreenFrame
      blurContent={false}
      header={
        <>
          <RoomHeader
            key={room?.epoch}
            room={room}
            loading={history.loading}
            busy={actions.busy}
            onControl={actions.request}
            onSaved={refresh}
            onJump={(id) => setTarget({ id })}
          />
          {(history.error || actions.error || !online) && (
            <View style={{ backgroundColor: c.background, paddingHorizontal: 16, paddingVertical: 8, gap: 6 }}>
              {!!history.error && (
                <>
                  <Notice error>{history.error}</Notice>
                  <Button size="sm" title="Retry" onPress={refresh} style={{ alignSelf: "flex-start" }} />
                </>
              )}
              {!!actions.error && <Notice error>{actions.error}</Notice>}
              {!online && <Notice>Offline. Reconnect to send messages.</Notice>}
            </View>
          )}
        </>
      }
    >
      <RoomBody>
        {view && room && (
          <>
            <ChatBlurTarget>
              <RoomTimeline
                view={view}
                onReply={reply}
                onControl={actions.request}
                busy={actions.busy || !online}
                onEarlier={history.earlier}
                onJump={history.reveal}
                target={target}
              />
            </ChatBlurTarget>
            {!room.archived && (
              <ComposerViewport>
                <RoomComposer
                  room={room}
                  quote={quote}
                  answerAvailable={questions.some((q) => q.id === quote?.id)}
                  onClearQuote={() => setQuoted(undefined)}
                  resolveEntry={(id) => view.entries.find((entry) => entry.id === id)}
                  onRestoreQuote={reply}
                  onSent={sent}
                />
              </ComposerViewport>
            )}
          </>
        )}
      </RoomBody>
    </ChatScreenFrame>
  );
}

function RoomBody({ children }: { children: React.ReactNode }) {
  const insets = useContentStyleInsets();

  return (
    <KeyboardViewport style={{ paddingLeft: insets.left, paddingRight: insets.right }}>{children}</KeyboardViewport>
  );
}
