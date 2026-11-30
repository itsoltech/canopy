import { createHash } from "node:crypto";
import { t3ForkHistory, inheritedMessages } from "./t3-forks.ts";
import { timeMs } from "./scan-types.ts";
import type { T3Database } from "./t3-database.ts";
import { t3LocalMessages, type Projection, type T3Thread, type T3Message } from "./t3-projection.ts";

/** Snapshot, page and preview consume precisely the same ordered messages. */
export function t3Transcript(source: T3Database, version: Projection, thread: T3Thread, full?: () => boolean) {
  const inherited = t3ForkHistory(source, thread);

  function inspect(segments: typeof inherited) {
    function* messages() {
      for (const segment of segments ?? []) yield* inheritedMessages(source, segment);
      yield* t3LocalMessages(source, version, thread);
    }

    return snapshot(messages, segments === undefined, thread, full);
  }

  try {
    return inspect(inherited);
  } catch (error) {
    if (!inherited?.length) throw error;

    return inspect(undefined);
  }
}

/** Hash only the effective transcript. Activity after a parent's fork point cannot invalidate the child. */
function snapshot(messages: () => Iterable<T3Message>, partial: boolean, thread: T3Thread, full?: () => boolean) {
  const hash = createHash("sha256").update(JSON.stringify([thread, partial]));
  let bytes = 0;
  let turns = 0;
  let rows = 0;
  let firstPrompt = "";

  for (const row of messages()) {
    if (full?.()) return undefined;

    if (row.text === null) throw new Error("a T3 message exceeds the import limit or has no text");
    const size = Buffer.byteLength(row.text);
    hash.update(JSON.stringify([row.id, row.role, row.created, row.updated, row.streaming, size]));
    hash.update(row.text);
    bytes += size;

    rows++;

    if (!row.text || row.role !== "user") continue;
    turns++;
    firstPrompt ||= row.text;
  }

  return {
    snapshot: {
      size: BigInt(bytes),
      modifiedMs: BigInt(timeMs(thread.updated) ?? 0),
      prefixSha256: hash.digest("hex"),
    },
    turns,
    rows,
    messages,
    partial,
    firstPrompt,
  };
}
