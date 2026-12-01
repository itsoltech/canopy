import { jsonRows } from "../sql-values.ts";
import { harnessOf, supportsAdvisor } from "@canopy/domain/harnesses";
import { fromBinary, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { CommandSchema, ui, UsageScope, type Usage, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { counterDelta, usageTotals, COUNT_FIELDS, COST_FIELDS, TOKEN_FIELDS } from "./totals.ts";
import { freezeRequestedTier, validRequestedTier } from "./speed.ts";
import { counterWorker, lockUsageOwner, incrementBucket, type UsageWorker } from "./storage.ts";
import type { UsageActivity } from "./activity.ts";

export interface UsageIdentity {
  owner: string;
  subject: string;
  counter: string;
  provider: string;
  model: string;
  requestedServiceTier?: string;
  activity: UsageActivity;
  worker: UsageWorker;
  threadId?: string;
  threadTurnId?: string;
  botId?: string;
}

/** Runs inside the event/command transaction, before the durable acknowledgement. */
export function recordUsage(sql: SqlClient.SqlClient, identity: UsageIdentity, usage: Usage, observedAt: Date) {
  return Effect.gen(function* () {
    if (usage.scope !== UsageScope.TURN) return;
    const { owner, subject, counter, provider } = identity;
    const model = usage.model || identity.model;
    yield* lockUsageOwner(sql, owner);

    const requestedTier = yield* freezeRequestedTier(
      sql,
      identity,
      validRequestedTier(usage.requestedServiceTier) || validRequestedTier(identity.requestedServiceTier),
    );

    const old = (yield* sql<
      UsageWorker & {
        totals: JsonValue;
        first_bucket: Date;
        pricing_version: string;
      }
    >`SELECT totals,first_bucket,pricing_version,worker_key AS id,worker_name AS name FROM usage_counters
      WHERE owner_user_id=${owner} AND subject_id=${subject} AND provider=${provider}
        AND model=${model} AND counter_id=${counter}`.pipe(Effect.map(jsonRows(sql, "totals"))))[0];

    const previous = old ? fromJson(ui.UsageTotalsSchema, old.totals) : undefined;
    const incoming = usageTotals(usage);
    const { next, delta } = counterDelta(previous, incoming);

    const pricingVersion =
      next.unknownEstimatedCostReports === 0n &&
      usage.estimatedCostUsd === next.estimatedCostUsd &&
      TOKEN_FIELDS.every((field) => incoming[field] >= next[field]) &&
      usage.pricingVersion.length <= 65_536 &&
      !usage.pricingVersion.includes("\u0000")
        ? usage.pricingVersion || old?.pricing_version || ""
        : old?.pricing_version || "";

    if (
      !COUNT_FIELDS.some((field) => delta[field] !== 0n) &&
      !COST_FIELDS.some((field) => delta[field] !== 0) &&
      pricingVersion === (old?.pricing_version ?? "")
    )
      return;
    const hour = old?.first_bucket ?? new Date(Math.floor(observedAt.getTime() / 3_600_000) * 3_600_000);
    // A turn/model stays in its first observed hour, including delayed corrections. Subset counters
    // therefore remain subsets of the same bucket even when fields arrive at different times.
    const worker = counterWorker(identity.worker, old);
    yield* incrementBucket(
      sql,
      { owner, hour, provider, model, activity: identity.activity, worker },
      requestedTier,
      delta,
    );
    yield* sql`INSERT INTO usage_counters(owner_user_id,subject_id,thread_id,bot_id,thread_turn_id,bot_turn_id,provider,model,
      requested_service_tier,counter_id,first_bucket,totals,pricing_version,worker_key,worker_name)
      VALUES(${owner},${subject},${identity.threadId ?? null},${identity.botId ?? null},
        ${identity.threadId ? (identity.threadTurnId ?? counter) : null},${identity.botId ? counter : null},${provider},${model},${requestedTier},
        ${counter},${hour},${JSON.stringify(toJson(ui.UsageTotalsSchema, next))},${pricingVersion},${worker.id},substr(CAST(${worker.name} AS text),1,200))
      ON CONFLICT(owner_user_id,subject_id,provider,model,counter_id) DO UPDATE SET totals=excluded.totals,
        requested_service_tier=excluded.requested_service_tier,pricing_version=excluded.pricing_version,worker_name=excluded.worker_name`;
  });
}

export function eventUsage(event: ThreadEvent): Usage | undefined {
  const body = event.body;

  return body.case === "usageUpdated" || body.case === "turnFinished" ? body.value.usage : undefined;
}

/** Only existing local turns count: imports, mirrors and fork history cannot manufacture usage. */
export function accountThreadUsage(sql: SqlClient.SqlClient, threadId: string, event: ThreadEvent) {
  return Effect.gen(function* () {
    if (event.body.case === "advisorUsage") return yield* accountAdvisorUsage(sql, threadId, event);
    const usage = eventUsage(event);

    if (!usage || usage.scope !== UsageScope.TURN || !event.turnId) return;

    const row = (yield* sql<
      UsageWorker & { owner_user_id: string; provider: string; model: string; service_tier: string }
    >`
      SELECT t.owner_user_id,u.provider,u.model,u.service_tier,coalesce(CAST(w.id AS text),'') AS id,coalesce(w.name,'') AS name
      FROM threads t JOIN turns u ON u.thread_id=t.id
      LEFT JOIN workers w ON w.id=t.worker_id AND (w.owner_user_id=t.owner_user_id OR w.owner_user_id IS NULL)
      WHERE t.id=${threadId} AND u.id=${event.turnId} AND u.provider IS NOT NULL`)[0];

    if (!row) return;
    yield* recordUsage(
      sql,
      {
        owner: row.owner_user_id,
        subject: `thread:${threadId}`,
        counter: event.turnId,
        provider: row.provider,
        model: row.model,
        requestedServiceTier: row.service_tier,
        activity: { key: "thread" },
        worker: row,
        threadId,
      },
      usage,
      event.occurredAt ? timestampDate(event.occurredAt) : new Date(),
    );
  });
}

function accountAdvisorUsage(sql: SqlClient.SqlClient, threadId: string, event: ThreadEvent) {
  return Effect.gen(function* () {
    if (event.body.case !== "advisorUsage" || !event.turnId) return;
    const { advisor, consultationId, usages } = event.body.value;

    if (!advisor?.model || !supportsAdvisor(advisor.provider) || !/^advisor:[\da-f-]{36}$/i.test(consultationId))
      return;

    const provider = harnessOf(advisor.provider);

    if (!provider) return;

    const row = (yield* sql<UsageWorker & { owner_user_id: string }>`
      SELECT t.owner_user_id,coalesce(CAST(w.id AS text),'') AS id,coalesce(w.name,'') AS name
      FROM threads t JOIN turns u ON u.thread_id=t.id
      LEFT JOIN workers w ON w.id=t.worker_id AND (w.owner_user_id=t.owner_user_id OR w.owner_user_id IS NULL)
      WHERE t.id=${threadId} AND u.id=${event.turnId} AND u.provider IS NOT NULL`)[0];

    if (!row) return;
    const observedAt = event.occurredAt ? timestampDate(event.occurredAt) : new Date();

    for (const usage of usages)
      yield* recordUsage(
        sql,
        {
          owner: row.owner_user_id,
          subject: `thread:${threadId}`,
          counter: consultationId,
          provider,
          model: advisor.model,
          activity: { key: "thread" },
          worker: row,
          threadId,
          threadTurnId: event.turnId,
        },
        usage,
        observedAt,
      );
  });
}

export function accountBotUsage(sql: SqlClient.SqlClient, botId: string, event: ThreadEvent) {
  return Effect.gen(function* () {
    const usage = eventUsage(event);

    if (!usage || usage.scope !== UsageScope.TURN || !event.turnId) return;

    const row = (yield* sql<UsageWorker & { owner_user_id: string; payload: Uint8Array; bot_name: string }>`
      SELECT b.owner_user_id,c.payload,substr(coalesce(b.configuration->>'name',''),1,80) AS bot_name,
        coalesce(CAST(w.id AS text),'') AS id,coalesce(w.name,'') AS name
      FROM bots b JOIN bot_harness_turns h ON h.bot_id=b.id JOIN worker_commands c ON c.id=h.command_id AND c.worker_id=h.worker_id
      LEFT JOIN workers w ON w.id=c.worker_id AND (w.owner_user_id=b.owner_user_id OR w.owner_user_id IS NULL)
      WHERE b.id=${botId} AND h.turn_id=${event.turnId}`)[0];

    if (!row) return;
    // Usage reads only provider, model and service tier, which remain inline in compact SQLite commands.
    const command = fromBinary(CommandSchema, row.payload);

    if (command.kind.case !== "runBotTurn") return;
    const input = command.kind.value;

    const provider = harnessOf(input.provider);

    if (!provider) return;

    yield* recordUsage(
      sql,
      {
        owner: row.owner_user_id,
        subject: `bot:${botId}`,
        counter: event.turnId,
        provider,
        model: input.model,
        requestedServiceTier: input.serviceTier,
        activity: { key: `bot:${botId.toLowerCase()}`, botName: row.bot_name },
        worker: row,
        botId,
      },
      usage,
      event.occurredAt ? timestampDate(event.occurredAt) : new Date(),
    );
  });
}
