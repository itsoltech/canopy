import type { AgentPreviewEvent } from "@canopy/contracts";
import type { mobileClient } from "../../api/client";

type AckApi = Pick<ReturnType<typeof mobileClient>["api"], "ackAgentPreview">;

/** One per watch. Keep reading metadata and revocations while the ACK response travels back. */
export function previewAcknowledgements(
  api: AckApi,
  threadId: string,
  signal: AbortSignal,
  fail: (retry: () => void) => void,
) {
  let latest = 0n;

  return ({ previewId, frameId }: Pick<AgentPreviewEvent, "previewId" | "frameId">) => {
    if (signal.aborted || frameId <= latest) return;
    latest = frameId;

    const send = () => {
      if (signal.aborted || latest !== frameId) return;
      void api.ackAgentPreview({ threadId, previewId, frameId }, { signal, timeoutMs: 10_000 }).catch(() => {
        // A newer frame proves the gateway received the ACK even if its response was lost.
        if (!signal.aborted && latest === frameId) fail(send);
      });
    };

    send();
  };
}
