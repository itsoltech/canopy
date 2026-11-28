import { fromBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { historyInput, historyItem, historyOutcome, historyRole } from "./provider-history-items.ts";
import { StoredThreadFields } from "../computers/stored-thread-fields.ts";
import { movedKeys, type MovedKey } from "./provider-history-moved-index.ts";
import type { HistorySummary } from "./provider-history-summary.ts";
import { cleanHistoryText } from "./provider-history-redaction.ts";
import { readHistoryBlobs, type Segment } from "./provider-history-rows.ts";

function snapshotInput(input: ui.Turn | ui.Steer, message: string, role: string, kind: string) {
  const parts = [message || input.inputText];

  if (message || !input.inputText) {
    for (const quote of input.quotes) parts.push(`Quote: ${quote.text}${quote.comment ? "\n" + quote.comment : ""}`);
  }

  for (const file of input.attachments) parts.push(`Attachment: ${file.name} (${file.mimeType}, ${file.id})`);

  return historyInput(
    { text: parts.filter(Boolean).join("\n"), ...(input.shellCommand && { shellCommand: input.shellCommand }) },
    role,
    kind,
    input.sourceThreadId || input.sender?.threadId || input.sender?.botId,
  );
}

function snapshotSteer(steer: ui.Steer) {
  const role =
    steer.backgroundItemIds.length || steer.prChecks.length
      ? "platform"
      : steer.sourceThreadId || steer.sender
        ? "agent"
        : "user";

  return snapshotInput(steer, steer.text, role, "steer");
}

export function movedHistory(sql: SqlClient.SqlClient, segment: Segment) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      size: number;
    }>`SELECT octet_length(history) AS size FROM computer_moved_threads WHERE thread_id=${segment.id}::uuid`;

    if (!row) return;
    // The transaction's connection lives in the Effect context; use it for every chunk.
    const run = Effect.runPromiseWith(yield* Effect.context<never>());

    const fields = new StoredThreadFields(
      { query: <A extends object>(text: string, params: unknown[] = []) => run(sql.unsafe<A>(text, params)) },
      segment.id,
      row.size,
    );

    const keys = yield* Effect.promise(() => movedKeys(fields, BigInt(segment.cutoff)));

    const read = (key: MovedKey, summary?: HistorySummary) =>
      Effect.gen(function* () {
        if (summary && !summary.admitPayload(key.length)) return;

        // One selected entity, assembled from the same bounded reads used by stored thread fields.
        const data = yield* Effect.promise(async () => {
          if (key.length <= 24 * 1024) return fields.bytes(key.start, key.length);
          const out = new Uint8Array(key.length);

          for (let at = 0; at < key.length; at += 24 * 1024) {
            out.set(await fields.bytes(key.start + at, Math.min(24 * 1024, key.length - at)), at);
          }

          return out;
        });

        if (key.kind === "steer") return snapshotSteer(fromBinary(ui.SteerSchema, data));

        if (key.kind === "goal") {
          const goal = fromBinary(ui.GoalSchema, data);

          return { role: "platform", kind: "goal", status: goal.status, text: cleanHistoryText(goal.objective) };
        }

        if (key.kind === "item") {
          const item = fromBinary(ui.TimelineItemSchema, data).item;

          if (item) return historyItem(item, yield* readHistoryBlobs(sql, segment.id, [item], summary));

          return;
        }

        const t = fromBinary(ui.TurnSchema, data);

        if (key.kind === "end") return historyOutcome(t.status, t.error || t.interruptReason);
        const role = historyRole(t.trigger, t.sourceKind, !t.sourceThreadId && !t.sender?.botId);

        return snapshotInput(t, t.messageText, role, t.sourceKind || "message");
      });

    return { keys, read };
  });
}

export function movedSummaryKeys(keys: readonly MovedKey[]) {
  const chosen = new Set(keys.slice(-12));

  const add = (categories: string[], count: number) => {
    for (let i = keys.length - 1; i >= 0; i--) {
      const k = keys[i]!;

      if (!categories.includes(k.category)) continue;
      chosen.add(k);

      if (--count === 0) return;
    }
  };

  const inputs = ["input", "user_message", "steer"];
  const origin = keys.find((k) => inputs.includes(k.category));

  if (origin) chosen.add(origin);
  add(inputs, 8);

  for (const category of ["plan", "goal", "context_compaction"]) add([category], 1);
  add(["tool", "end"], 8);

  return chosen;
}
