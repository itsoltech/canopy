import type { MessageInitShape } from "@bufbuild/protobuf";
import type { AgentPreviewEventSchema } from "@canopy/contracts";
import { LEASE_MS, MAX_FRAME_BYTES, type PreviewUpdate } from "./types.ts";
import { frameKey } from "./capture-pacing.ts";
import type { PreviewRuntime } from "./runtime.ts";

type Event = MessageInitShape<typeof AgentPreviewEventSchema>;

/** A queued or replayed image carries the latest metadata for its source. Browser can name its first tab late. */
export function refreshPreviewFrame(
  frame: PreviewUpdate | undefined,
  update: PreviewUpdate,
  stillCurrent?: () => boolean,
): PreviewUpdate | undefined {
  if (!frame || update.state !== "ready" || (stillCurrent && !stillCurrent())) return;

  if (frame.followingAgent || frame.agentObservation)
    return frame.targetId && frame.targetId === update.targetId ? frame : undefined;

  if (frame.targetId ? frame.targetId !== update.targetId : frame.mode !== "stream") return;

  return { ...frame, ...update, state: "frame" };
}

export function previewMetadata(update: PreviewUpdate): PreviewUpdate {
  const { data, ...metadata } = update;

  const targets = [...(metadata.targets ?? [])]
    .sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)))
    .slice(0, 64);

  const bounded = { ...metadata, targets };

  while (targets.length && Buffer.byteLength(JSON.stringify(bounded)) > 32 * 1024) targets.pop();

  if (Buffer.byteLength(JSON.stringify(bounded)) > 32 * 1024) throw new Error("Preview metadata exceeds 32 KiB");

  for (const dimension of [update.width, update.height, update.viewportWidth, update.viewportHeight]) {
    if (dimension !== undefined && (!Number.isInteger(dimension) || dimension < 0 || dimension > 8192))
      throw new Error("Preview dimensions exceed their limit");
  }

  if (data && data.byteLength > MAX_FRAME_BYTES) throw new Error("Preview frame exceeds 2 MiB");

  return { ...bounded, ...(data && { data }) };
}

export class PreviewWatch {
  readonly id: string;
  readonly threadId: string;
  readonly #send: (event: Event) => void | Promise<void>;
  readonly #stop: () => void;
  readonly #capacityChanged: (() => void) | undefined;
  readonly interval: number;
  #lastFrame: string | undefined;
  #lastTarget: string | undefined;
  readonly #leaseMs: number;
  #lease: Timer | undefined;
  #timer: Timer | undefined;
  #latest: PreviewUpdate | undefined;
  #currentCursor: PreviewRuntime["desktopCursor"] | undefined;
  #stillCurrent: (() => boolean) | undefined;
  #sent = 0n;
  #outstanding = 0n;
  #next = 0;
  #sending = false;
  #closed = false;

  constructor(options: {
    id: string;
    threadId: string;
    maxFps: number;
    send: (event: Event) => void | Promise<void>;
    stop: () => void;
    capacityChanged?: () => void;
    leaseMs?: number;
  }) {
    this.id = options.id;
    this.threadId = options.threadId;
    this.#send = options.send;
    this.#stop = options.stop;
    this.#capacityChanged = options.capacityChanged;
    this.interval = 1000 / Math.max(1, options.maxFps || 6);
    this.#leaseMs = options.leaseMs ?? LEASE_MS;
    this.#renew();
  }

  get capacity(): boolean {
    return this.nextFrameIn === 0;
  }

  get nextFrameIn(): number {
    // A capture that finished early already fills the next slot. Wait for its ACK before requesting another.
    if (this.#closed || this.#outstanding || this.#sending || this.#latest) return Infinity;

    return Math.max(0, this.#next - performance.now());
  }

  ack(frameId: bigint): void {
    if (this.#closed || frameId < 0n || frameId > this.#sent) return;
    this.#renew();

    if (frameId && frameId === this.#outstanding) {
      this.#outstanding = 0n;
      this.#flush();
      this.#capacityChanged?.();
    }
  }

  offer(update: PreviewUpdate, currentCursor?: PreviewRuntime["desktopCursor"], stillCurrent?: () => boolean): void {
    if (this.#closed) return;

    if (update.state === "frame") {
      // A passive watcher always receives a freshly verified capture after its previous ACK.
      if (update.followingAgent && (!this.capacity || !stillCurrent?.())) return;

      if (update.agentObservation && !stillCurrent?.()) return;
      this.#latest = update;
      this.#currentCursor = currentCursor;
      this.#stillCurrent = stillCurrent;
      this.#flush();
    } else {
      if (update.state !== "ready" || !update.targetId || update.targetId !== this.#lastTarget)
        this.#lastFrame = undefined;
      const pending = this.#latest;
      this.#latest = refreshPreviewFrame(pending, update, this.#stillCurrent);

      if (pending && !this.#latest) {
        this.#stillCurrent = undefined;
        this.#capacityChanged?.();
      }

      this.#deliver({ ...update, previewId: this.id });
    }
  }

  #renew(): void {
    clearTimeout(this.#lease);
    this.#lease = setTimeout(this.#stop, this.#leaseMs);
    this.#lease.unref();
  }

  #flush(): void {
    if (this.#closed || !this.#latest || this.#outstanding || this.#sending) return;

    // Slow viewers can miss intermediate changes. Compare against this viewer's actual last dispatch.
    const key = frameKey(this.#latest);

    if (key && this.#lastFrame === key) {
      this.#latest = undefined;
      this.#stillCurrent = undefined;
      this.#capacityChanged?.();

      return;
    }

    if (performance.now() < this.#next) {
      this.#timer ??= setTimeout(
        () => {
          this.#timer = undefined;
          this.#flush();
        },
        Math.ceil(this.#next - performance.now()),
      );

      return;
    }

    const update = this.#latest;
    const stillCurrent = this.#stillCurrent;
    this.#latest = undefined;
    this.#stillCurrent = undefined;
    this.#lastFrame = key;
    this.#lastTarget = update.targetId;
    this.#outstanding = ++this.#sent;
    this.#next = performance.now() + this.interval;
    this.#sending = true;
    this.#deliver({ ...update, previewId: this.id, frameId: this.#sent }, true, stillCurrent);
  }

  #deliver(event: Event, frame = false, stillCurrent?: () => boolean): void {
    const delivered = Promise.resolve().then(() => {
      if (frame && (this.#closed || (stillCurrent && !stillCurrent()))) {
        this.#lastFrame = undefined;
        this.#outstanding = 0n;
        this.#next = 0;

        return;
      }

      if (event.cursor) {
        const current = this.#currentCursor?.();

        if (!frame || !current || current.actionId !== event.cursor.actionId) delete event.cursor;
        else if (!current.click && event.cursor.click) event.cursor = { ...event.cursor, click: false };
      }

      return this.#send(event);
    });

    void delivered.then(
      () => {
        if (frame) {
          this.#sending = false;
          this.#flush();
          this.#capacityChanged?.();
        }
      },
      () => this.#stop(),
    );
  }

  close(returnedId?: string): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#lease);
    clearTimeout(this.#timer);
    this.#latest = undefined;
    this.#stillCurrent = undefined;
    this.#deliver({
      previewId: this.id,
      state: "closed",
      ...(returnedId && { browserHandoffId: returnedId, browserReturned: true }),
    });
  }
}
