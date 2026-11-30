import { createHash } from "node:crypto";
import { t3ForkHistory } from "./t3-forks.ts";
import { timeMs } from "./scan-types.ts";
import type { T3Database } from "./t3-database.ts";
import type { Projection, T3Thread } from "./t3-projection.ts";
import { MAX_ROWS, rowBytes, startsTurn, type T3Row } from "./t3-rows.ts";
import { v1Rows } from "./t3-v1-rows.ts";
import { v2Rows } from "./t3-v2-rows.ts";
import { inspectT3Attachments } from "./t3-attachments.ts";

export function t3Transcript(source: T3Database, version: Projection, thread: T3Thread, full?: () => boolean) {
  const inherited = t3ForkHistory(source, thread);

  function inspect(segments: typeof inherited) {
    function* timeline() {
      for (const segment of segments ?? []) yield* v2Rows(source, segment.threadId, segment);

      if (version === "v2" && !thread.legacy) yield* v2Rows(source, thread.id);
      else yield* v1Rows(source, thread.id);
    }

    return snapshot(source.root, timeline, segments === undefined, thread, full);
  }

  try {
    return inspect(inherited);
  } catch (error) {
    if (!inherited?.length) throw error;

    return inspect(undefined);
  }
}

export function attachmentInput(root: string, row: T3Row) {
  return {
    root,
    sourceThreadId: row.sourceThreadId,
    messageId: row.messageId ?? row.id,
    attachmentsJson: row.attachmentsJson,
  };
}

/** Scan and page traverse one read transaction with the same effective order and fork membership. */
function snapshot(
  root: string,
  timeline: () => Iterable<T3Row>,
  partial: boolean,
  thread: T3Thread,
  full?: () => boolean,
) {
  const hash = createHash("sha256").update(JSON.stringify([thread, partial]));
  const attachments = new Map<number, { digest: string; bytes: number }>();
  let bytes = 0;
  let turns = 0;
  let rows = 0;
  let firstPrompt = "";
  let previous: T3Row | undefined;

  for (const row of timeline()) {
    if (full?.()) return undefined;

    if (rows >= MAX_ROWS) throw new Error("too many T3 timeline items");
    bytes += rowBytes(row);
    hash.update(JSON.stringify(row));

    if (row.attachmentsJson) {
      const files = inspectT3Attachments(attachmentInput(root, row));

      if (files.digest) {
        attachments.set(rows, files);
        bytes += files.bytes;
        hash.update(JSON.stringify(files));
      }
    }

    rows++;

    if (startsTurn(row, previous)) turns++;
    previous = row;

    if (row.type === "user_message") firstPrompt ||= row.text ?? "";
  }

  return {
    snapshot: {
      size: BigInt(bytes),
      modifiedMs: BigInt(timeMs(thread.updated) ?? 0),
      prefixSha256: hash.digest("hex"),
    },
    root,
    turns,
    rows,
    timeline,
    attachments,
    partial,
    firstPrompt,
  };
}
