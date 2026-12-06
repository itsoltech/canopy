import { workerFrameBytes, type CommandResult, type WorkerMessage } from "@canopy/contracts";
import { EVENT_CREDIT } from "@canopy/domain/release/protocol";
import { WorkerLinkChannel } from "@canopy/transport";

const MiB = 1024 * 1024;

/** WorkerMessage.thread_event key and length prefix around the event length the worker charges. */
const EVENT_FRAME_SLACK = 16;

/** Room for heartbeats, interactions, tool calls and reports beside a full transcript credit. */
const FRAME_HEADROOM = { items: 256, bytes: 8 * MiB };

/** Bounds of the worker frames waiting for the core, in wire order. */
export const INGRESS_LIMITS = {
  maxItems: EVENT_CREDIT.events + FRAME_HEADROOM.items,
  maxBytes: EVENT_CREDIT.bytes + EVENT_CREDIT.events * EVENT_FRAME_SLACK + FRAME_HEADROOM.bytes,
};

/**
 * The inbox holds the worker's whole EventAck credit plus headroom for other frames, so an ordinary transcript burst
 * does not stall the reader and later command results are matched on arrival. A worker without the credit window,
 * events longer than their per-thread credit or other frames beyond the headroom still meet backpressure. An oversized
 * frame is charged the whole budget and queues alone.
 */
export function workerIngress() {
  return new WorkerLinkChannel<WorkerMessage>(workerFrameBytes, false, undefined, INGRESS_LIMITS);
}

/** The worker no longer runs the turn; the gateway ends it on its side. */
export function turnNotRunning(result: CommandResult) {
  return !result.ok && (result.errorCode === "TURN_NOT_RUNNING" || /turn is not running/i.test(result.errorMessage));
}
