import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { AgentTool, type bots, type ui } from "@canopy/contracts";
import {
  watchPreviewActivity,
  previewSelection,
  type PreviewAdmission,
  type PreviewSelection,
} from "@canopy/client-state/thread-preview-activity";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { useStream } from "../../state/stream";
import { useAppActive } from "../../ui/active";
import { screenCovered, subscribeOverlays } from "../../ui/overlay-stack";
import { useBrowserPaused } from "./browser-lock";
import { ChatPreviewBar, type PreviewTask } from "./ChatPreviewBar";

type Turn = Pick<bots.BotPreviewTurn, "threadId" | "turnId">;

// The chat stays mounted across reconnects. Only read admissions from the current route.
function sourceKey(
  { threadId, turnId }: Turn,
  { epoch, pathEpoch }: Pick<ReturnType<typeof useSession>, "epoch" | "pathEpoch">,
) {
  return JSON.stringify([epoch, pathEpoch, threadId, turnId]);
}

export interface PreviewSource extends Turn {
  workerId: string;
  computer: string;
  desktopApp: string;
  selection: PreviewSelection;
  admissionId: string;
  settled: boolean;
}

function sourceFor(turn: Turn, current: PreviewAdmission, workers: ui.Worker[]): PreviewSource | undefined {
  const { activity, admissionId, settled, nodeId } = current;
  const worker = workers.find((w) => w.id === activity.workerId && w.nodeId === nodeId);

  if (!worker?.online || !admissionId) return;

  const selection = previewSelection(activity, nodeId);

  if (!selection || ![AgentTool.DESKTOP, AgentTool.BROWSER, AgentTool.DEVICE].includes(selection.tool)) return;

  const item = worker.agentTools.find((entry) => entry.tool?.tool === selection.tool);
  const leased = selection.tool === AgentTool.DEVICE && selection.target?.deviceLeaseId;

  if (leased ? !item?.remoteDeviceSupported : !item?.enabled || item.blockedReason || !isPreviewReady(item.tool))
    return;

  const executor = leased ? workers.find((w) => !w.nodeId && w.id === selection.target?.deviceWorkerId) : worker;

  if (!executor?.online) return;

  const desktopApp = activity.tool === AgentTool.DESKTOP && !settled ? activity.app.trim() : "";

  return { ...turn, workerId: worker.id, computer: executor.name, desktopApp, selection, admissionId, settled };
}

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
  const session = useSession();
  const { client } = session;
  const { workers } = useOverview();
  const [current, setCurrent] = useState<PreviewAdmission>();
  const key = sourceKey({ threadId, turnId }, session);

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

function ChatWatches({ turns, viewerId }: { turns: bots.BotPreviewTurn[]; viewerId: symbol }) {
  const session = useSession();
  const [sources, setSources] = useState(new Map<string, PreviewSource>());

  const publish = useCallback<Publish>((key, source) => {
    setSources((previous) => {
      if (previous.get(key) === source) return previous;
      const next = new Map(previous);

      if (source) next.set(key, source);
      else next.delete(key);

      return next;
    });
  }, []);

  const available: PreviewTask[] = [];

  for (const turn of turns) {
    const key = sourceKey(turn, session);
    const source = sources.get(key);

    if (source || turn.desktopComputer.trim()) available.push({ key, turn, source });
  }

  return (
    <>
      {turns.map((turn) => (
        <TurnWatch key={sourceKey(turn, session)} threadId={turn.threadId} turnId={turn.turnId} publish={publish} />
      ))}
      {available.length > 0 && <ChatPreviewBar tasks={available} viewerId={viewerId} />}
    </>
  );
}

export function BotChatPreview({ turns }: { turns: bots.BotPreviewTurn[] }) {
  const [viewerId] = useState(() => Symbol());
  const active = useAppActive();
  const covered = useSyncExternalStore(subscribeOverlays, () => screenCovered(viewerId));
  const { threadsEnabled } = useAppearance();
  const { ready, online, epoch, pathEpoch } = useSession();
  const { stream } = useOverview();

  if (!threadsEnabled || !active || covered || !ready || !online || stream.connection !== "live") return null;

  return <ChatWatches key={JSON.stringify([epoch, pathEpoch])} turns={turns} viewerId={viewerId} />;
}
