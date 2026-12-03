import type { AgentToolResult, GatewayMessage } from "@canopy/contracts";
import type { AsyncChannel } from "@canopy/transport";
import { gatewayMessage } from "./messages.ts";

export interface GuardedToolResult {
  authorize(): Promise<void>;
  read(): AgentToolResult;
}

interface QueuedResult extends GuardedToolResult {
  resolve: () => void;
  reject: (error: Error) => void;
}

// A cancelled marker can still reach the front of a backpressured or closing WorkerLink.
const queued = new WeakMap<GatewayMessage, QueuedResult | null>();
export const pendingWorkerResult = (message: GatewayMessage) => queued.get(message);

/** Queue only a call ID. The stream reauthorizes and reads the payload when it can actually yield the frame. */
export async function enqueueAuthorizedResult(
  outbound: Pick<AsyncChannel<GatewayMessage>, "write">,
  callId: string,
  signal: AbortSignal,
  result: GuardedToolResult,
): Promise<void> {
  signal.throwIfAborted();
  const marker = gatewayMessage({ case: "agentToolResult", value: { callId } });
  const { promise, resolve, reject } = Promise.withResolvers<void>();

  const cancel = () => {
    queued.set(marker, null);
    reject(signal.reason);
  };

  queued.set(marker, {
    // Cancellation also frees the stream while the database is still finishing an authorization read.
    authorize: () => Promise.race([result.authorize(), promise]),
    read: () => {
      signal.throwIfAborted();

      return result.read();
    },
    resolve,
    reject,
  });
  signal.addEventListener("abort", cancel, { once: true });

  try {
    await Promise.all([
      promise,
      outbound.write(marker, signal).then((accepted) => {
        if (!accepted) throw new Error("WorkerLink closed before tool result delivery");
      }),
    ]);
  } finally {
    queued.set(marker, null);
    signal.removeEventListener("abort", cancel);
  }
}
