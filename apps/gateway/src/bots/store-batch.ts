import { isDeepStrictEqual } from "node:util";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { batchRemote, supportsBatch } from "../connectors/batch-tools.ts";
import type { BatchRequest } from "../connectors/batch-transport.ts";
import { Invalid } from "../store/errors.ts";
import { requireDirectDecision } from "./approval-admission.ts";
import {
  batchPrompt,
  batchResult,
  batchSummary,
  type Batch,
  type BatchInput,
  type BatchItem,
  type Preview,
} from "./batch-model.ts";
import { newerInput } from "./pending-source.ts";
import { databaseNow, isSqlite, jsonRows } from "./storage.ts";
import { requireWaitingHarness } from "./store-actions.ts";
import type { BotAccess } from "./store-access.ts";
import { authorizedStoredCall, batchToolNames } from "./tool-origin.ts";
import type { BotTurn, StoredCall } from "./types.ts";

export interface BatchContext {
  owner: string;
  call: StoredCall;
  turn: BotTurn;
}

const unavailable = () =>
  Effect.fail(new Invalid("Batch unavailable. Check this bot’s connector access and account revision."));

const stale = () => Effect.fail(new Invalid("Batch state changed. Check get_connector_batch before continuing."));

/** Approval and the plan stay on the same saved call. A previous card can never authorize a new attempt. */
function decision(sql: SqlClient.SqlClient, { turn, call }: BatchContext, batch: Batch) {
  return Effect.gen(function* () {
    if (!batch.plan_json) return yield* stale();
    const [card] = yield* sql<{ prompt: string }>`SELECT prompt FROM bot_approvals WHERE id=${call.id}`;

    if (card && card.prompt !== batchPrompt(batch)) return yield* stale();

    const automatic =
      sql`SELECT 1 FROM bots WHERE id=${turn.bot_id} AND configuration->>'approvalPolicy' IN ('full_auto','full_access')`.pipe(
        Effect.map((rows) => rows.length > 0),
      );

    yield* requireDirectDecision(sql, turn, call.id, batch.needs_decision ? Effect.succeed(false) : automatic);
  });
}

function insertBatch(sql: SqlClient.SqlClient, ctx: BatchContext, input: BatchInput, revision: string) {
  const { owner, turn, call } = ctx;
  const { account_id, operation, entries, fingerprint } = input;

  return Effect.gen(function* () {
    const [previous] = yield* sql<{
      id: string;
      account_revision: string;
    }>`SELECT b.id,b.account_revision FROM bot_connector_batches b
      WHERE b.owner_user_id=${owner} AND b.bot_id=${turn.bot_id} AND b.account_id=${account_id} AND b.operation=${operation}
      AND (b.fingerprint=${fingerprint} OR EXISTS (SELECT 1 FROM json_each(b.items_json) entry
        WHERE entry.value->>'idempotency_key' IN (SELECT value FROM json_each(${JSON.stringify(entries.map((i) => i.idempotency_key))}))))
      LIMIT 1`;

    if (previous && previous.account_revision !== revision) return yield* unavailable();

    if (previous)
      return yield* Effect.fail(
        new Invalid(
          `Items already tracked by batch ${previous.id}. Check get_connector_batch. Resume only on request.`,
        ),
      );
    yield* sql`INSERT INTO bot_connector_batches(id,owner_user_id,bot_id,account_id,account_revision,operation,fingerprint,items_json,call_id)
      VALUES(${call.id},${owner},${turn.bot_id},${account_id},${revision},${operation},${fingerprint},${JSON.stringify(entries)},${call.id})`;
  });
}

function nextAttempt(sql: SqlClient.SqlClient, ctx: BatchContext, job: Batch) {
  const { call, turn } = ctx;

  return Effect.gen(function* () {
    const [prior] = yield* sql<{
      turn_id: string;
      status: string;
      turn_status: string;
      approval: string | null;
    }>`SELECT c.turn_id,c.status,t.status AS turn_status,a.status AS approval
      FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id LEFT JOIN bot_approvals a ON a.id=c.id WHERE c.id=${job.call_id}`;

    if (
      (prior?.status === "pending" || prior?.status === "running") &&
      ["running", "waiting", "queued"].includes(prior.turn_status)
    )
      return yield* stale();
    const declined = prior?.approval === "discarded" || prior?.approval === "expired";

    if (declined && prior.turn_id === turn.id)
      return yield* Effect.fail(new Invalid("The owner declined this batch. Do not retry it."));
    yield* sql`UPDATE bot_connector_batches SET call_id=${call.id},plan_json=NULL,generation=generation+1,
      needs_decision=${declined || (Boolean(job.needs_decision) && prior?.approval !== "approved")}
      WHERE id=${job.id} AND call_id=${job.call_id}`;
  });
}

function accessChecks(sql: SqlClient.SqlClient, core: BotAccess) {
  const { connections } = core;

  const verify = ({ owner, turn, call }: BatchContext, write: boolean) =>
    Effect.gen(function* () {
      const live = yield* core.fenced(turn, owner);
      const saved = yield* authorizedStoredCall(sql, live, call);

      if (
        !isSqlite(sql) ||
        saved.tool.source !== "platform" ||
        !batchToolNames.has(saved.tool.name) ||
        !isDeepStrictEqual(saved.arguments, call.arguments) ||
        (write && (saved.status !== "pending" || saved.tool.name === "get_connector_batch"))
      )
        return yield* stale();

      if (write) {
        yield* requireWaitingHarness(sql, turn.id);

        const changed = yield* sql`SELECT 1 FROM bot_messages m JOIN bot_messages later ON ${newerInput(sql)}
       WHERE m.turn_id=${turn.id} AND m.message_key='input' LIMIT 1`;

        if (changed.length)
          return yield* Effect.fail(new Invalid("A newer message arrived. Check progress before resuming."));
      }
    });

  const account = ({ turn, owner }: BatchContext, id: string) =>
    Effect.gen(function* () {
      const row = yield* connections.authorize({ botId: turn.bot_id, userId: owner, accountId: id });

      if (row.id !== id || row.connector_type !== "custom" || !supportsBatch(connections.tools(row)))
        return yield* unavailable();

      return String(row.revision);
    });

  const load = (ctx: BatchContext, id: string) =>
    Effect.gen(function* () {
      const [job] =
        yield* sql<Batch>`SELECT b.*,a.name,d.status AS approval FROM bot_connector_batches b JOIN connector_accounts a ON a.id=b.account_id LEFT JOIN bot_approvals d ON d.id=b.call_id
      WHERE b.id=${id} AND b.owner_user_id=${ctx.owner} AND b.bot_id=${ctx.turn.bot_id}`.pipe(
          jsonRows(sql, "items_json", "plan_json"),
        );

      if (!job || job.account_revision !== (yield* account(ctx, job.account_id))) return yield* unavailable();

      return job;
    });

  const current = (ctx: BatchContext, id: string, generation?: number) =>
    Effect.gen(function* () {
      yield* verify(ctx, true);
      const job = yield* load(ctx, id);

      if (job.call_id !== ctx.call.id || (generation !== undefined && Number(job.generation) !== generation))
        return yield* stale();

      return job;
    });

  return { verify, account, load, current };
}

export function batchStore(sql: SqlClient.SqlClient, core: BotAccess) {
  const { verify, account, load, current } = accessChecks(sql, core);
  const { connections } = core;

  return {
    batchBegin: (ctx: BatchContext, id: string, input?: BatchInput) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* verify(ctx, true);

          if (input && ctx.call.tool.name === "run_connector_batch" && id === ctx.call.id) {
            const exists = yield* sql`SELECT 1 FROM bot_connector_batches WHERE id=${id}`;

            if (!exists.length) yield* insertBatch(sql, ctx, input, yield* account(ctx, input.account_id));
          } else if (
            !input &&
            ctx.call.tool.name === "resume_connector_batch" &&
            id === ctx.call.arguments["batch_id"]
          ) {
            const job = yield* load(ctx, id);

            if (job.call_id !== ctx.call.id) yield* nextAttempt(sql, ctx, job);
          } else return yield* stale();
          const job = yield* load(ctx, id);

          if (job.call_id !== ctx.call.id) return yield* stale();

          return job;
        }),
      ),
    batchReady: (ctx: BatchContext, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const job = yield* current(ctx, id);

          if (job.plan_json?.length) yield* decision(sql, ctx, job);

          return job;
        }),
      ),
    batchAccess: (
      ctx: BatchContext,
      job: Batch,
      phase: BatchRequest["phase"],
      outcome?: BatchItem["status"] | "completed" | "error",
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const live = yield* current(ctx, job.id, Number(job.generation));

          if (phase === "apply") yield* decision(sql, ctx, live);

          if (!outcome) {
            yield* sql`UPDATE connector_accounts SET last_used_at=${databaseNow(sql)} WHERE id=${job.account_id}`;

            if (phase !== "apply") return;
          }

          yield* connections.audit(
            { botId: ctx.turn.bot_id, userId: ctx.owner, accountId: job.account_id },
            batchRemote[phase],
            outcome ?? "started",
          );
        }),
      ),
    batchCheckpoint: (ctx: BatchContext, job: Batch, items: readonly BatchItem[], plan?: readonly Preview[]) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const live = yield* current(ctx, job.id, Number(job.generation));

          if (plan) {
            if (live.plan_json !== null) return yield* stale();
            yield* sql`UPDATE bot_connector_batches SET plan_json=${JSON.stringify(plan)},needs_decision=needs_decision OR ${plan.some((i) => i.additional_changes.length > 0)}
          WHERE id=${job.id}`;
          } else yield* decision(sql, ctx, live);
          yield* sql`UPDATE bot_connector_batches SET items_json=${JSON.stringify(items)},generation=generation+1 WHERE id=${job.id}`;

          return yield* load(ctx, job.id);
        }),
      ),
    batchRead: (ctx: BatchContext, id?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* verify(ctx, false);

          if (id) return batchResult(yield* load(ctx, id));

          const rows =
            yield* sql<Batch>`SELECT b.*,a.name,d.status AS approval FROM bot_connector_batches b JOIN connector_accounts a ON a.id=b.account_id AND a.owner_user_id=b.owner_user_id LEFT JOIN bot_approvals d ON d.id=b.call_id
        WHERE b.owner_user_id=${ctx.owner} AND b.bot_id=${ctx.turn.bot_id} AND b.account_revision=CAST(a.revision AS TEXT) AND a.status='connected'
        AND (a.all_bots OR EXISTS (SELECT 1 FROM connector_bot_grants g WHERE g.account_id=a.id AND g.bot_id=b.bot_id))
        ORDER BY b.created_at DESC,b.id DESC LIMIT 50`.pipe(jsonRows(sql, "items_json"));

          return { batches: rows.map(batchSummary) };
        }),
      ),
  };
}
