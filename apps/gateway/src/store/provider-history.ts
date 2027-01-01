import { withReadSnapshot, withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { isSqlite } from "./storage-sql.ts";
import { jsonRows } from "../sql-values.ts";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { ProfileModelsSchema } from "@canopy/contracts";
import { providerOf } from "@canopy/domain/harnesses";
import { findModel } from "./models.ts";
import type { AgentBusArgs } from "@canopy/domain";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "./errors.ts";
import { scanHistory } from "./provider-history-scan.ts";
import type { HistoryEntry } from "./provider-history-rows.ts";
import { HistorySummary, providerHistoryBudget, utf8Prefix } from "./provider-history-summary.ts";

export { providerHistoryBudget };

const Cursor = Schema.Struct({
  thread: Schema.String,
  handoff: Schema.String.check(Schema.isUUID()),
  through: Schema.String.check(Schema.isPattern(/^\d{1,19}$/)),
  key: Schema.String,
  offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  filters: Schema.String,
});

const decodeCursor = Schema.decodeUnknownOption(Schema.fromJsonString(Cursor));

/** Serialize up to budget UTF-8 bytes through throughSeq (inclusive). Omitting afterSeq
 * includes inherited and moved history. An explicit sequence resumes strictly after that
 * checkpoint in the thread's own sequence space, including when the checkpoint is zero. */
export function providerHistoryContext(
  sql: SqlClient.SqlClient,
  threadId: string,
  throughSeq: bigint | string,
  afterSeq?: bigint | string,
  budget = providerHistoryBudget(undefined, ""),
) {
  return summarizeHistory(sql, threadId, "switch", budget, throughSeq, afterSeq);
}

/** Only the worker knows whether the native rollout is protected. Select the child's
 * frozen ancestors even if the source has since been rewound or continued. */
export function forkHistoryContext(threadId: string) {
  return SqlClient.SqlClient.use((sql) =>
    withReadSnapshot(sql, summarizeHistory(sql, threadId, "fork", 64 * 1024, 0n)),
  );
}

function summarizeHistory(
  sql: SqlClient.SqlClient,
  threadId: string,
  purpose: HistorySummary["purpose"],
  budget: number,
  throughSeq: bigint | string,
  afterSeq?: bigint | string,
) {
  return Effect.gen(function* () {
    if (budget <= 0) return "";
    const summary = new HistorySummary(budget, purpose);
    yield* scanHistory(sql, {
      thread: threadId,
      through: String(throughSeq),
      after: String(afterSeq ?? 0n),
      incremental: afterSeq !== undefined,
      filters: {},
      summary,
      visit: (_key, entry) => {
        if (summary.purpose === "switch" || ["user", "agent", "assistant"].includes(entry.role)) summary.add(entry);

        return true;
      },
    });

    return summary.finish();
  }).pipe(withSqliteReadOffload());
}

type HistoryRead = AgentBusArgs["read_provider_history"];

function parseCursor(args: HistoryRead, thread: string, filters: string) {
  if (!args.cursor) return Effect.succeed(undefined);
  const decoded = decodeCursor(Buffer.from(args.cursor, "base64url").toString("utf8"));

  if (Option.isNone(decoded) || decoded.value.thread !== thread || decoded.value.filters !== filters)
    return Effect.fail(new Invalid("Use this history cursor with its original search and thread."));

  return Effect.succeed(decoded.value);
}

interface SwitchWindow {
  id: string;
  cutoff: string;
  context_limit: string | null;
  provider: string;
  profile: string;
  model: string;
  profiles: JsonValue[] | null;
}

function pageBudget(row: SwitchWindow, requested: number) {
  const profile = row.profiles
    ?.map((p) => fromJson(ProfileModelsSchema, p, { ignoreUnknownFields: true }))
    .find((p) => p.provider === providerOf(row.provider) && p.profileId === row.profile);

  const advertised = profile && findModel(profile, row.model)?.contextWindowTokens;
  const windows = [Number(row.context_limit), advertised ?? 0].filter((n) => n > 0);
  const window = Math.min(...windows);

  return Math.min(requested, Math.max(4, Math.floor(window / 4)));
}

export function readProviderHistory(sql: SqlClient.SqlClient, owner: string, thread: string, args: HistoryRead) {
  return withReadSnapshot(
    sql,
    Effect.gen(function* () {
      // Each request checks both the frozen cutoff and today's visibility under one database snapshot.
      if (!isSqlite(sql)) yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`;
      const filters = JSON.stringify([args.turn_id, args.item_id, args.query]);
      const cursor = yield* parseCursor(args, thread, filters);

      const [switchRow] = yield* sql<SwitchWindow>`
      SELECT s.id,CAST(s.through_seq AS TEXT) AS cutoff,t.context_usage->>'limitTokens' AS context_limit,
        t.provider,coalesce(nullif(t.provider_profile_id,''),'native') AS profile,
        coalesce((SELECT u.model FROM turns u WHERE u.thread_id=t.id AND u.status='running' ORDER BY u.ordinal DESC LIMIT 1),
        t.settings->>'model','') AS model, c.profiles FROM thread_provider_switches s
      JOIN turns admission ON admission.id=s.id AND admission.thread_id=s.thread_id AND admission.rewind_id IS NULL
      JOIN threads t ON t.id=s.thread_id LEFT JOIN worker_model_catalogs c ON c.worker_id=t.worker_id WHERE t.id=${thread} AND t.owner_user_id=${owner}
        AND t.deleted_at IS NULL AND t.moved_to IS NULL AND s.state='completed'
        AND ${cursor ? sql`s.id=${cursor.handoff}` : sql`true`}
        AND (CAST(${cursor?.through ?? null} AS TEXT) IS NULL OR CAST(s.through_seq AS TEXT)=${cursor?.through ?? null})
      ORDER BY s.through_seq DESC LIMIT 1`.pipe(Effect.map(jsonRows(sql, "profiles")));

      if (!switchRow)
        return yield* Effect.fail(new Invalid("There is no completed provider handoff available to this thread."));
      const entries: (HistoryEntry & { offset: number })[] = [];
      const query = args.query?.toLowerCase();
      let next: typeof Cursor.Type | undefined;
      let remaining = pageBudget(switchRow, args.max_text_bytes ?? 8192);
      yield* scanHistory(sql, {
        thread,
        through: switchRow.cutoff,
        after: "0",
        incremental: false,
        filters: args,
        ...(cursor && { resume: cursor.key }),
        full: () => remaining === 0 || entries.length >= 16,
        defer: (key) => {
          next = { thread, handoff: switchRow.id, through: switchRow.cutoff, filters, key };
        },
        visit: (key, e) => {
          const match = query ? e.text.toLowerCase().indexOf(query) : 0;

          if (match < 0) return true;
          const offset = key === cursor?.key && cursor.offset !== undefined ? cursor.offset : Math.max(0, match - 120);

          if (offset >= e.text.length) return true;
          const rest = e.text.slice(offset);
          const bytes = Math.min(remaining, 4096);
          const chunk = utf8Prefix(rest, bytes);
          let consumed = 0;

          if (chunk && entries.length < 16) {
            consumed = chunk.length;
            entries.push({ ...e, text: chunk, offset });
            remaining -= Buffer.byteLength(chunk);

            if (chunk.length === rest.length) return true;
          }

          next = { thread, handoff: switchRow.id, through: switchRow.cutoff, filters, key, offset: offset + consumed };

          return false;
        },
      });

      return { entries, next_cursor: next ? Buffer.from(JSON.stringify(next)).toString("base64url") : null };
    }),
  );
}
