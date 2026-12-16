import { useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { RunAgentToolSchema, type AgentPreviewInput, type AgentPreviewTarget, type AgentTool } from "@canopy/contracts";
import { devicePreviewRequest } from "@canopy/domain/agent-tool-settings";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";
import {
  emptyPreview,
  NativePreviewSession,
  type FrameImage,
  type PreviewFrame,
  type PreviewSnapshot,
} from "./preview-session";

export function useAgentPreview({
  threadId,
  tool,
  target,
  pinned,
  enabled,
  shared,
  browserHandoffId = "",
}: {
  browserHandoffId?: string;
  threadId: string;
  tool: AgentTool;
  target?: AgentPreviewTarget | undefined;
  pinned?: AgentPreviewTarget | undefined;
  enabled: boolean;
  shared: boolean;
}) {
  const { client, ready, online, epoch, pathEpoch } = useSession();
  const active = useAppActive();
  const [attempt, setAttempt] = useState(0);
  const platform = target?.platform ?? "";
  const app = target?.app ?? "";
  const windowId = target?.windowId ?? "";
  const deviceId = target?.deviceId ?? "";
  const { remoteDevice, deviceWorkerId, deviceLeaseId } = devicePreviewRequest(tool, shared, target);

  const scope = useMemo(
    () => create(RunAgentToolSchema, { tool, platform, app, windowId, deviceId }),
    [tool, platform, app, windowId, deviceId],
  );

  // Resume the last confirmed lease without interrupting the watch that established it.
  const resumeTarget = useEffectEvent(() => pinned);

  const connection = useMemo(
    () =>
      enabled && active && ready && online && client && threadId
        ? { client, threadId, scope, pathEpoch, attempt, browserHandoffId, remoteDevice, deviceWorkerId, deviceLeaseId }
        : undefined,
    [
      client,
      threadId,
      scope,
      enabled,
      active,
      ready,
      online,
      pathEpoch,
      attempt,
      browserHandoffId,
      remoteDevice,
      deviceWorkerId,
      deviceLeaseId,
    ],
  );

  const [current, setCurrent] = useState<{
    connection: NonNullable<typeof connection>;
    session: NativePreviewSession;
    snapshot: PreviewSnapshot;
  }>();

  useEffect(() => {
    if (!connection) {
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) setCurrent(undefined);
      });

      return () => {
        cancelled = true;
      };
    }

    const bound = resumeTarget();

    const session = new NativePreviewSession(
      connection.client.api,
      connection.threadId,
      bound
        ? create(RunAgentToolSchema, { ...connection.scope, platform: bound.platform, deviceId: bound.deviceId })
        : connection.scope,
      (snapshot) => {
        setCurrent({ connection, session, snapshot });
      },
      {
        remoteDevice: Boolean(bound || connection.remoteDevice),
        deviceWorkerId: bound?.deviceWorkerId ?? connection.deviceWorkerId ?? "",
        deviceLeaseId: bound?.deviceLeaseId ?? connection.deviceLeaseId ?? "",
      },
      connection.browserHandoffId,
    );

    void session.start();

    return () => session.stop();
  }, [connection]);

  const shown = current?.connection === connection ? current : undefined;
  const input = useCallback((value: AgentPreviewInput) => shown?.session.input(value), [shown?.session]);
  const imageFailed = useCallback((frame: PreviewFrame) => shown?.session.imageFailed(frame), [shown?.session]);
  const painted = useCallback((image: FrameImage) => shown?.session.painted(image), [shown?.session]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const [lastEpoch, setLastEpoch] = useState(epoch);

  if (epoch !== lastEpoch) {
    setLastEpoch(epoch);

    if (!browserHandoffId && shown?.snapshot.state === "error") retry();
  }

  return {
    ...(connection ? (shown?.snapshot ?? emptyPreview("connecting")) : emptyPreview()),
    input,
    imageFailed,
    painted,
    returnBrowser: () => shown?.session.returnBrowser(),
    startReport: () => shown?.session.startReport(),
    cancelReport: () => shown?.session.cancelReport(),
    retry,
  };
}
