import { useCallback, useLayoutEffect, useState } from "react";
import { watchPreviewActivity, type PreviewAdmission } from "@canopy/client-state/thread-preview-activity";
import { sourceFor, usePreviewSessionKey, type PreviewSource, type Turn } from "./mini-preview";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { useStream } from "../../state/stream";
import { useBrowserPaused } from "./browser-lock";
import { FloatingPreview } from "./FloatingPreview";

type Publish = (key: string, source?: PreviewSource) => void;

type WatchProps = Turn & { publish: Publish };

function TurnWatch(props: WatchProps) {
  const paused = useBrowserPaused(props.threadId);
  const thread = useOverviewThread(props.threadId);

  // Unmount the admission itself. Returning control must not resurrect the previous view.
  if (paused || thread?.archivedAt || thread?.deletedAt || thread?.status === "archived") return null;

  return <LiveTurn {...props} workerId={thread?.workerId} />;
}

function LiveTurn({ threadId, turnId, publish, workerId }: WatchProps & { workerId?: string }) {
  const { client } = useSession();
  const { workers } = useOverview();
  const [current, setCurrent] = useState<PreviewAdmission>();
  const key = JSON.stringify([threadId, turnId]);

  const stream = useStream(
    client ? (signal) => watchPreviewActivity(client.api, { threadId, turnId }, signal) : null,
    setCurrent,
    key,
  );

  const eligible = stream.connection === "live" && (!workerId || workerId === current?.activity.workerId);

  useLayoutEffect(() => {
    if (!eligible || !current) return;
    const source = sourceFor({ threadId, turnId }, current, workers);

    if (!source) return;
    publish(key, source);

    return () => publish(key);
  }, [key, publish, eligible, current, threadId, turnId, workers]);

  return null;
}

function ChatWatches({ turns, reserve }: { turns: Turn[]; reserve: number }) {
  const [sources, setSources] = useState(new Map<string, PreviewSource>());
  const [choice, setChoice] = useState("");
  const [minimized, setMinimized] = useState(false);

  const publish = useCallback<Publish>((key, source) => {
    setSources((previous) => {
      if (previous.get(key) === source) return previous;
      const next = new Map(previous);

      if (source) next.set(key, source);
      else next.delete(key);

      return next;
    });
  }, []);

  const available = turns.flatMap(({ threadId, turnId }) => sources.get(JSON.stringify([threadId, turnId])) ?? []);

  const index = Math.max(
    0,
    available.findIndex((source) => source.threadId === choice),
  );

  const source = available[index];

  return (
    <>
      {turns.map(({ threadId, turnId }) => (
        <TurnWatch key={JSON.stringify([threadId, turnId])} threadId={threadId} turnId={turnId} publish={publish} />
      ))}
      {source && (
        <FloatingPreview
          source={source}
          reserve={reserve}
          navigation={{
            index,
            count: available.length,
            next: () => setChoice(available[(index + 1) % available.length]?.threadId ?? ""),
          }}
          minimized={minimized}
          toggle={() => setMinimized((value) => !value)}
        />
      )}
    </>
  );
}

export function BotChatPreview({ turns, reserve }: { turns: Turn[]; reserve: number }) {
  const sessionKey = usePreviewSessionKey();

  if (!sessionKey) return null;

  const pairs = turns.slice(0, 4).filter((turn) => turn.threadId && turn.turnId);

  return <ChatWatches key={sessionKey} turns={pairs} reserve={reserve} />;
}
