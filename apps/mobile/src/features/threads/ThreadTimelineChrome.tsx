import { View } from "react-native";
import Animated from "react-native-reanimated";
import type { ui } from "@canopy/contracts";
import type { NoticeState } from "@canopy/domain/turn-notices";
import { Notice } from "../../ui/components";
import { HistoryFooter } from "../../ui/HistoryFooter";
import { useMotion } from "../../ui/motion";
import { ConversationSkeleton } from "../../ui/Skeleton";
import { ThreadPreparationProgress } from "../new-thread/ThreadPreparationRow";
import type { ThreadCreation } from "../new-thread/thread-creations";
import { NoticeRow } from "../timeline/NoticeRows";
import { steeringNote } from "@canopy/client-state/steer-note";
import { UserMessageView } from "../timeline/UserMessageView";
import type { ThreadState } from "./ThreadScreen";

export function TimelineHead({
  hasMore,
  history,
  hasSnapshot,
  hasThread,
  hasTurns,
  archived,
  staging,
}: {
  hasMore: boolean;
  history: ThreadState["history"];
  hasSnapshot: boolean;
  hasThread: boolean;
  hasTurns: boolean;
  archived: boolean;
  staging: boolean;
}) {
  return (
    <View style={{ gap: 16, paddingBottom: 16 }}>
      <HistoryFooter hasMore={hasMore} history={history} />
      {!staging && !hasSnapshot && <ConversationSkeleton />}
      {!staging && hasThread && !hasTurns && !archived && <Notice>This thread is ready for your first message.</Notice>}
    </View>
  );
}

export function TimelineTail({
  notices,
  steers,
  staging,
}: {
  notices: readonly (ui.ThreadNotice & NoticeState)[];
  steers: readonly ui.Steer[];
  staging?: ThreadCreation;
}) {
  const { rise } = useMotion();

  if (staging) return <ThreadPreparationProgress job={staging} />;

  return (
    <View style={{ gap: 12, paddingBottom: steers.length || notices.length ? 12 : 0 }}>
      {notices.map((n) => (n.notice ? <NoticeRow key={String(n.seq)} notice={n.notice} state={n} /> : null))}
      {steers.map((s) => (
        <Animated.View key={s.id} entering={rise.entering} exiting={rise.exiting}>
          <UserMessageView
            sentAt={s.createdAt}
            text={s.text}
            mentions={s.mentions}
            attachments={s.attachments}
            note={steeringNote(s)}
            sender={s.sender}
            sourceThreadId={s.sourceThreadId}
            quotes={s.quotes}
            pending
          />
        </Animated.View>
      ))}
    </View>
  );
}
