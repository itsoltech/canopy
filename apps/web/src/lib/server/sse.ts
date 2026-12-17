import type { JsonValue } from "@bufbuild/protobuf";
import { syncMetrics, syncCpu, syncCpuMicros } from "@canopy/transport";
import { computerFailure, serverMigrationRequired, transportLoss } from "./gateway-errors.ts";
import { ConnectError } from "@connectrpc/connect";
import { bffMeasurements } from "./diagnostics.ts";
import { threadWatchFailure } from "@canopy/domain/thread-watch-recovery";

const SSE_BUFFER_BYTES = 1024 * 1024;
const DRAIN_TIMEOUT_MS = 3000;

function failureFrame(cause: unknown): string | undefined {
  const error = ConnectError.from(cause);

  const failure = threadWatchFailure(
    error.code,
    error.metadata.get("canopy-sync-reason") ?? "",
    computerFailure(cause),
    Number(error.metadata.get("canopy-frame-bytes")),
  );

  const code = failure.code;

  if (serverMigrationRequired(error)) return "event: server-sqlite-migration\ndata: {}\n\n";

  if (computerFailure(cause)) return `event: away\ndata: ${JSON.stringify({ code, computer: true })}\n\n`;

  // A transport loss reconnects with backoff without spending the thread's repair budget.
  if (transportLoss(cause)) {
    console.warn("Event stream lost the gateway connection", { code });

    return;
  }

  console.warn("Event stream failed", { code });

  return `event: failure\ndata: ${JSON.stringify(failure)}\n\n`;
}

/** One producer per response. Pause it after the frame that fills the queue, even for a single large snapshot. */
export function sseResponse<T>(
  request: Request,
  source: (signal: AbortSignal) => AsyncIterable<T>,
  encode: (value: T) => JsonValue,
  event?: (value: T) => string,
  highWaterMark = SSE_BUFFER_BYTES,
  drainTimeoutMs = DRAIN_TIMEOUT_MS,
): Response {
  const upstream = new AbortController();
  const encoder = new TextEncoder();
  const measured = bffMeasurements.enabled;
  const started = measured ? performance.now() : 0;
  let messages = 0;
  let bytesSent = 0;
  let drain: PromiseWithResolvers<void> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const resume = () => {
    if (!drain) return;
    clearTimeout(timeout);
    drain.resolve();
    drain = undefined;
  };

  const abort = () => {
    clearInterval(heartbeat);
    request.signal.removeEventListener("abort", abort);
    upstream.abort();
    resume();
  };

  async function pump(controller: ReadableStreamDefaultController<Uint8Array>) {
    const send = (text: string, start = syncMetrics && syncCpu()) => {
      if (upstream.signal.aborted) return;

      try {
        const bytes = encoder.encode(text);

        if (start)
          syncMetrics?.record(
            "bff.sse.encode",
            bytes.length,
            syncCpuMicros(start),
            text.startsWith("event: heartbeat") ? "heartbeat" : "",
          );
        controller.enqueue(bytes);

        if (measured) bytesSent += bytes.length;

        if ((controller.desiredSize ?? 0) <= 0) {
          drain = Promise.withResolvers<void>();
          timeout = setTimeout(() => {
            const queuedBytes = highWaterMark - (controller.desiredSize ?? 0);
            console.warn("Event stream stalled", { queuedBytes, highWaterMark, drainTimeoutMs });
            controller.error(new Error("Event stream fell behind"));
            abort();
          }, drainTimeoutMs);
        }
      } catch {
        console.warn("Event stream write failed");
        abort();
      }
    };

    try {
      if (request.signal.aborted) return;
      request.signal.addEventListener("abort", abort, { once: true });
      heartbeat = setInterval(() => {
        if (!drain) send("event: heartbeat\ndata: {}\n\n");
      }, 10_000);
      send("event: ready\ndata: {}\n\n");

      if (drain) await drain.promise;

      if (upstream.signal.aborted) return;

      for await (const value of source(upstream.signal)) {
        // A heartbeat could have filled the queue while waiting for the next update.
        if (drain) await drain.promise;

        if (upstream.signal.aborted) break;

        if (measured && !messages++) bffMeasurements.record(8, performance.now() - started);
        const start = syncMetrics && syncCpu();
        const name = event?.(value);
        send(`${name ? `event: ${name}\n` : ""}data: ${JSON.stringify(encode(value))}\n\n`, start);

        if (drain) await drain.promise;

        if (upstream.signal.aborted) break;
      }
    } catch (cause) {
      if (drain) await drain.promise;

      if (!upstream.signal.aborted) {
        const frame = failureFrame(cause);

        if (frame) send(frame);
      }
    } finally {
      if (measured) {
        bffMeasurements.record(9, performance.now() - started);
        bffMeasurements.record(10, messages);
        bffMeasurements.record(11, bytesSent);
      }

      abort();

      try {
        controller.close();
      } catch {
        // Already cancelled or timed out.
      }
    }
  }

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        // Pull is disabled until start returns. The pump must be able to wait for it.
        void pump(controller);
      },
      pull: resume,
      cancel: abort,
    },
    new ByteLengthQueuingStrategy({ highWaterMark }),
  );

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
