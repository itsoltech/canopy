import { useSyncExternalStore } from "react";
import { AgentTool, type bots, type ui } from "@canopy/contracts";
import {
  previewSelection,
  type PreviewAdmission,
  type PreviewSelection,
} from "@canopy/client-state/thread-preview-activity";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";
import { screenCovered, subscribeOverlays } from "../../ui/overlay-stack";
import { useVisibility } from "../../ui/viewport";

export type Turn = Pick<bots.BotPreviewTurn, "threadId" | "turnId">;

export interface PreviewSource extends Turn {
  workerId: string;
  computer: string;
  desktopApp: string;
  selection: PreviewSelection;
  admissionId: string;
  settled: boolean;
}

export function sourceFor(turn: Turn, current: PreviewAdmission, workers: ui.Worker[]): PreviewSource | undefined {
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

export function usePreviewSessionKey(viewerId?: symbol) {
  const visible = useVisibility();
  const active = useAppActive();
  const covered = useSyncExternalStore(subscribeOverlays, () => screenCovered(viewerId));
  const { threadsEnabled } = useAppearance();
  const { ready, online, epoch, pathEpoch } = useSession();
  const { stream } = useOverview();

  return threadsEnabled && visible && active && !covered && ready && online && stream.connection === "live"
    ? JSON.stringify([epoch, pathEpoch])
    : undefined;
}
