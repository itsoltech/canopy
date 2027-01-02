import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import Animated from "react-native-reanimated";
import type { ui } from "@canopy/contracts";
import type { NoticeState } from "@canopy/domain/turn-notices";
import { Notice } from "../../ui/components";
import { Button } from "../../ui/Button";
import { useViewportVisibility } from "../../ui/viewport";
import { useAppActive } from "../../ui/active";
import { screenCovered, subscribeOverlays } from "../../ui/overlay-stack";
import { styles, useColors } from "../../ui/theme";
import { useMotion } from "../../ui/motion";
import { ConversationSkeleton } from "../../ui/Skeleton";
import { ThreadPreparationProgress } from "../new-thread/ThreadPreparationRow";
import type { ThreadCreation } from "../new-thread/thread-creations";
import { NoticeRow } from "../timeline/NoticeRows";
import { steeringNote } from "@canopy/client-state/steer-note";
import { UserMessageView } from "../timeline/UserMessageView";
import type { ThreadState } from "./ThreadScreen";

/** Each page gets a fresh measurement, even when it only adds work to an already collapsed turn. */
function EarlierMessages({ ready, history }: { ready: boolean; history: ThreadState["history"] }) {
  const c = useColors();
  const active = useAppActive();
  const covered = useSyncExternalStore(subscribeOverlays, screenCovered);
  const enabled = ready && active && !covered;
  const { ref, onLayout, visible } = useViewportVisibility(enabled);
  const reached = enabled && visible;
  const requested = useRef(false);
  const load = useEffectEvent(history.load);

  useEffect(() => {
    if (!reached) {
      requested.current = false;

      return;
    }

    if (history.loading || history.error || requested.current) return;

    // Let the list settle and skip a fleeting edge during a fling. Never retry a failed page in a loop.
    const timer = setTimeout(() => {
      requested.current = true;
      void load();
    }, 180);

    return () => clearTimeout(timer);
  }, [reached, history.loading, history.error]);

  return (
    <View ref={ref} onLayout={onLayout} collapsable={false} style={{ minHeight: 40, justifyContent: "center" }}>
      {history.error ? (
        <>
          <Text style={[styles.caption, { color: c.muted, textAlign: "center" }]}>
            Could not load earlier messages.
          </Text>
          <Button title="Retry" variant="ghost" size="sm" disabled={!enabled} onPress={() => void history.load()} />
        </>
      ) : reached ? (
        <Text style={[styles.meta, { color: c.muted, textAlign: "center" }]}>Loading earlier messages…</Text>
      ) : null}
    </View>
  );
}

export function TimelineHead({
  ready,
  snapshot,
  history,
  hasTurns,
  archived,
  staging,
}: {
  ready: boolean;
  snapshot: ThreadState["snapshot"];
  history: ThreadState["history"];
  hasTurns: boolean;
  archived: boolean;
  staging: boolean;
}) {
  return (
    <View style={{ gap: 16, paddingBottom: 16 }}>
      {snapshot && (snapshot.historyHasMore || snapshot.historyItemsHasMore) && (
        <EarlierMessages
          key={`${snapshot.historyVersion}:${snapshot.historyBeforeTurnId}:${snapshot.historyBeforeItemId}`}
          ready={ready}
          history={history}
        />
      )}
      {!staging && !snapshot && <ConversationSkeleton />}
      {!staging && snapshot?.thread && !hasTurns && !archived && (
        <Notice>This thread is ready for your first message.</Notice>
      )}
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
            viaMcp={s.viaMcp}
            shortcuts={s.playfulShortcuts}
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
