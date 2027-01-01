import type { ThreadSecretDelivery, AgentToolResult, GatewayMessage } from "@canopy/contracts";
import type { AsyncChannel } from "@canopy/transport";
import { gatewayMessage } from "./messages.ts";

export interface GuardedToolResult {
  authorize(): Promise<void>;
  read(): AgentToolResult;
}

// Queue metadata only. Open the entry after the stream has capacity and recheck the live authorization at publication.
export function enqueueVaultLogin(
  outbound: Pick<AsyncChannel<GatewayMessage>, "write">,
  lifetime: AbortSignal,
  delivery: ThreadSecretDelivery,
  authorize: () => Promise<string>,
  live: () => boolean,
) {
  const marker = gatewayMessage({ case: "threadSecretDelivery", value: delivery });
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(10000)]);
  let value = "";

  return enqueueGuardedFrame(
    outbound,
    marker,
    signal,
    async () => {
      value = await authorize();
    },
    () => {
      if (!value || !live() || marker.payload.case !== "threadSecretDelivery") throw new Error("Browser login expired");
      marker.payload.value.value = value;
    },
  );
}

interface QueuedFrame {
  authorize(): Promise<void>;
  publish(): void;
  resolve: () => void;
  reject: (error: Error) => void;
}

// A cancelled marker can still reach the front of a backpressured or closing WorkerLink.
const queued = new WeakMap<GatewayMessage, QueuedFrame | null>();
export const pendingWorkerFrame = (message: GatewayMessage) => queued.get(message);

/** Queue only a call ID. The stream reauthorizes and reads the payload when it can actually yield the frame. */
export function enqueueAuthorizedResult(
  outbound: Pick<AsyncChannel<GatewayMessage>, "write">,
  callId: string,
  signal: AbortSignal,
  result: GuardedToolResult,
): Promise<void> {
  const marker = gatewayMessage({ case: "agentToolResult", value: { callId } });

  return enqueueGuardedFrame(
    outbound,
    marker,
    signal,
    () => result.authorize(),
    () => {
      marker.payload = { case: "agentToolResult", value: result.read() };
    },
  );
}

/** Command frames retain their full size for outbound queue accounting. Their outbox attempt
 * begins only when the stream can actually deliver them. */
export async function enqueueGuardedFrame(
  outbound: Pick<AsyncChannel<GatewayMessage>, "write">,
  marker: GatewayMessage,
  signal: AbortSignal,
  authorize: () => Promise<void>,
  publish?: () => void,
): Promise<void> {
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<void>();

  const cancel = () => {
    queued.set(marker, null);
    reject(signal.reason);
  };

  queued.set(marker, {
    // Cancellation also frees the stream while the database is still finishing an authorization read.
    authorize: () => Promise.race([authorize(), promise]),
    publish: () => {
      signal.throwIfAborted();

      publish?.();
    },
    resolve,
    reject,
  });
  signal.addEventListener("abort", cancel, { once: true });

  try {
    await Promise.all([
      promise,
      outbound.write(marker, signal).then((accepted) => {
        if (!accepted) throw new Error("WorkerLink closed before frame delivery");
      }),
    ]);
  } finally {
    queued.set(marker, null);
    signal.removeEventListener("abort", cancel);
  }
}
