import { Code, ConnectError } from "@connectrpc/connect";
import type { ConnectionRecovery } from "@canopy/client-state/connection-recovery";

const STREAM_SLICE_MS = 5;

export interface StreamClock {
  now: () => number;
  /** Resolves after `ms` or as soon as `signal` aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

const systemClock: StreamClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };

      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
    }),
};

/** Pure transport loop: suspension cancels work without reporting a watch failure. */
export async function runStream<T>(options: {
  signal: AbortSignal;
  started: () => void;
  recovery: ConnectionRecovery;
  start: (signal: AbortSignal) => AsyncIterable<T>;
  thread?: boolean;
  receive: (value: T) => void | boolean | null;
  failed: (error: ConnectError) => boolean;
  retryAt: () => number;
  planned: () => boolean;
  publish: (phase?: "connecting" | "syncing") => void;
  clock?: StreamClock;
}) {
  const { signal, recovery, publish, clock = systemClock } = options;

  while (!signal.aborted) {
    // A fresh thread subscription may be building its first history window. The native
    // response timeout or a watch error starts recovery if the request actually fails.
    if (options.thread && recovery.unavailableAt === undefined) publish("connecting");
    else {
      const opening = recovery.snapshot.status === "reconnecting" && recovery.unavailableAt === undefined;
      recovery.begin(clock.now());
      publish(opening ? "connecting" : undefined);
    }

    let received = false;
    const started = clock.now();
    let sliceStart = started;
    let lastFrameEnd = started;
    options.started();

    try {
      for await (const value of options.start(signal)) {
        if (signal.aborted) return;
        const now = clock.now();

        if (now - lastFrameEnd >= STREAM_SLICE_MS) sliceStart = now;
        const ready = options.receive(value);

        if (ready !== null || (!received && options.thread)) {
          received = true;

          if (ready === false || ready === null) {
            recovery.receiving();
            publish("syncing");
          } else {
            recovery.succeeded(clock.now());
            publish();
          }
        }

        // Buffered Connect frames can drain as a single chain of microtasks.
        // Give native input a turn without releasing the iterator or reordering frames.
        lastFrameEnd = clock.now();

        if (lastFrameEnd - sliceStart >= STREAM_SLICE_MS) {
          await clock.sleep(1, signal);

          if (signal.aborted) return;
          sliceStart = clock.now();
        }
      }

      if (!signal.aborted)
        throw new ConnectError("Live update stream ended", Code.Unavailable, { "canopy-stream-ended": "true" });
    } catch (error) {
      if (signal.aborted || !options.failed(ConnectError.from(error))) return;
    }

    if (signal.aborted) return;
    const now = clock.now();
    const { retryAt } = recovery.failed(now);

    const delay = options.planned()
      ? Math.max(0, 2500 - (now - started))
      : Math.max(retryAt ?? 0, options.retryAt()) - now;

    publish();
    await clock.sleep(delay, signal);
  }
}
