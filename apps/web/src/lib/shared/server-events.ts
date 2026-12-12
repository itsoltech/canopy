import { Code, ConnectError } from "@connectrpc/connect";
import { readThreadWatchFailure } from "@canopy/domain/thread-watch-recovery";
import { requireMigrationReview } from "./server-sqlite-migration.ts";

interface ServerEventOptions {
  maxEventBytes: number;
  interrupted: string;
  onmessage: (data: string) => void;
}

/** Read a streaming POST from sseResponse, with no automatic reconnect or replay. */
export async function readServerEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  options: ServerEventOptions,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const lines: string[] = [];
  const fragments: string[] = [];
  let size = 0;

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();

      // EOF without an empty line is an interrupted event, even if its JSON happens to be complete.
      if (done) return;

      // Inspect each byte just once. Re-scanning accumulated base64 text per network packet
      // stalls large frames, and limiting a whole read rejects valid events delivered together.
      for (let offset = 0; offset < value.length;) {
        const newline = value.indexOf(10, offset);
        const end = newline < 0 ? value.length : newline;
        size += end - offset + Number(newline >= 0);

        if (size > options.maxEventBytes) throw new Error("The event exceeded the stream limit.");

        fragments.push(decoder.decode(value.subarray(offset, end), { stream: newline < 0 }));

        if (newline < 0) break;
        offset = newline + 1;
        const line = fragments.join("").replace(/\r$/, "");
        fragments.length = 0;

        if (line) lines.push(line);
        else {
          handleBlock(lines, options);

          if (signal.aborted) return;
          lines.length = 0;
          size = 0;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function handleBlock(lines: readonly string[], options: ServerEventOptions): void {
  const kind = lines
    .find((line) => line.startsWith("event:"))
    ?.slice(6)
    .trim();

  if (kind === "server-sqlite-migration") {
    requireMigrationReview();
    throw new ConnectError("Review the server database migration, then retry.", Code.FailedPrecondition);
  }

  if (kind === "away") throw new ConnectError(options.interrupted, Code.Unavailable);

  if (kind === "heartbeat" || kind === "ready") return;

  const data = lines.flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : [])).join("\n");

  if (kind === "failure") throw new ConnectError(options.interrupted, readThreadWatchFailure(data).code);

  if (!data || data === "{}") return;

  options.onmessage(data);
}
