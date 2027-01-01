import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import {
  historyBatch,
  historySegments,
  type HistoryEntry,
  type HistoryFilter,
  type HistoryKey,
} from "./provider-history-rows.ts";
import { historyKeys, pageKeys } from "./provider-history-keys.ts";
import { movedHistory, movedSummaryKeys } from "./provider-history-moved.ts";
import type { HistorySummary } from "./provider-history-summary.ts";

function orderedKey(level: number, moved: boolean, seq: string, kind: HistoryKey["kind"], id: string) {
  const rank = { input: 0, item: 1, steer: 1, goal: 1, end: 2 }[kind];

  return [String(2147483647 - level).padStart(10, "0"), moved ? "0" : "1", seq.padStart(20, "0"), rank, id].join("/");
}

function seekFromKey(key: string) {
  const match = /^\d{10}\/1\/(\d{20})\/([012])\/([\s\S]*)$/.exec(key);

  if (!match || BigInt(match[1]!) > 9223372036854775807n) return undefined;

  return { seq: match[1]!, rank: Number(match[2]), id: match[3]! };
}

interface Scan {
  summary?: HistorySummary;
  full?: () => boolean;
  defer?: (key: string) => void;
  thread: string;
  through: string;
  after: string;
  incremental: boolean;
  filters: HistoryFilter;
  resume?: string;
  visit: (key: string, entry: HistoryEntry) => boolean;
}

/** All text passes through the same projection on initial handoff and subsequent reads. */
export function scanHistory(sql: SqlClient.SqlClient, request: Scan) {
  return Effect.gen(function* () {
    const fork = request.summary?.purpose === "fork";
    const segments = yield* historySegments(sql, request.thread, request.through);
    const visibleKey = (key: string) => request.resume === undefined || key >= request.resume;

    // A sparse literal search can return an empty page with a continuation.
    let left = request.summary ? Math.min(256, Math.max(24, Math.ceil(request.summary.budget / 128))) : 36;

    for (const seg of segments) {
      if (seg.level > 0 && request.incremental) continue;

      if (seg.level === 0 && fork) continue;
      const prefix = orderedKey(seg.level, false, "0", "input", "").slice(0, 13);

      if (request.resume && request.resume.slice(0, 13) > prefix) continue;

      const moved =
        request.incremental || request.resume?.startsWith(prefix) ? undefined : yield* movedHistory(sql, seg);

      if (moved) {
        const chosen = request.summary && moved.keys.length > left ? movedSummaryKeys(moved.keys) : undefined;

        if (chosen && request.summary) request.summary.omitted = true;

        for (const [i, k] of moved.keys.entries()) {
          if (chosen && !chosen.has(k)) continue;

          if (fork && !["input", "steer", "user_message", "agent_message"].includes(k.category)) continue;

          if (request.filters.turn_id && k.turn !== request.filters.turn_id) continue;

          if (request.filters.item_id && k.id !== request.filters.item_id) continue;
          const key = orderedKey(seg.level, true, String(i), "item", k.id);

          if (!visibleKey(key)) continue;

          if (!request.summary && (left <= 0 || request.full?.())) {
            request.defer?.(key);

            return;
          }

          left = Math.max(0, left - 1);
          const e = yield* moved.read(k, request.summary);

          if (e && !request.visit(key, { ...e, turn_id: k.turn, item_id: k.id })) return;
        }
      }

      const seek = request.resume?.startsWith(prefix) ? seekFromKey(request.resume) : undefined;
      const options = { limit: left + 1, messagesOnly: fork, ...(seek && { seek }) };

      const select = (summary: boolean) =>
        historyKeys(sql, seg, request.after, request.filters, request.incremental, { ...options, summary });

      let keys = yield* select(false);
      const overflow = keys.length > left;

      if (overflow && request.summary) {
        request.summary.omitted = true;
        keys = yield* select(true);
      }

      const deferred = overflow && !request.summary ? keys.at(-1) : undefined;

      if (deferred) keys = keys.slice(0, -1);
      left = Math.max(0, left - keys.length);
      const pending = keys.map((k) => ({ k, key: orderedKey(seg.level, false, k.seq, k.kind, k.id) }));

      const batchSize = request.summary ? pageKeys : 4;

      for (let i = 0; i < pending.length; i += batchSize) {
        const batch = pending.slice(i, i + batchSize);

        if (request.full?.()) {
          request.defer?.(batch[0]!.key);

          return;
        }

        const entry = yield* historyBatch(
          sql,
          seg,
          batch.map(({ k }) => k),
          request.summary,
        );

        for (const { k, key } of batch) {
          if (request.full?.()) {
            request.defer?.(key);

            return;
          }

          const e = yield* entry(k);

          if (e && !request.visit(key, { turn_id: k.turn_id, item_id: k.id, ...e })) return;
        }
      }

      if (deferred) {
        request.defer?.(orderedKey(seg.level, false, deferred.seq, deferred.kind, deferred.id));

        return;
      }
    }
  });
}
