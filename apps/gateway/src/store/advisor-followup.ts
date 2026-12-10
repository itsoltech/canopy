import { StoreHooks } from "./hooks.ts";
import { isSqlite } from "./storage-sql.ts";
import { turnRows } from "./turn-record.ts";
import { create, fromJsonString } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ItemSchema, ItemStatus, NoticeLevel, type ThreadEvent, ThreadEventSchema } from "@canopy/contracts";
import { actionableAdvisorReview, advisorReviewEnabled, finalAdvisorReview } from "@canopy/domain/advisor-review";
import { DEFAULT_BUS_LIMITS } from "@canopy/domain";
import { ADVISOR_REVIEW_REPORT } from "@canopy/domain/turn-notices";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { busPermissionMode } from "./agent-bus-types.ts";
import { ownerModule } from "./module-access.ts";
import { storedAdvisor } from "./thread-advisor.ts";
import type { TurnRow } from "./rows.ts";
import { insertEvent } from "./ingest-events.ts";

export function advisorFollowupPrompt(reportOnly: boolean | undefined): string {
  return reportOnly
    ? "Summarize the advisor’s findings for the earlier task and explain which findings still apply. The task or its checkout may have changed. This turn is for reporting only. Make no changes to files, branches, pull requests, or external state."
    : "Assess the advisor’s findings against the original task, the available evidence, and any newer instructions. Correct the earlier answer or work where the findings hold up, within the scope already authorized. Briefly report what you verified or corrected.";
}

const decodeQueuedReview = Schema.decodeUnknownOption(
  Schema.Struct({ question: Schema.String, advice: Schema.String.check(Schema.isPattern(/\S/u)) }),
);

function reviewFromStoredItem(content: string | null | undefined) {
  if (!content) return;

  try {
    const item = fromJsonString(ItemSchema, content, { ignoreUnknownFields: true });

    if (item.status !== ItemStatus.COMPLETED || item.content.case !== "advisorConsultation") return;
    const { trigger, severity, question, advice } = item.content.value;

    return finalAdvisorReview(trigger) && actionableAdvisorReview(trigger, severity) && advice.trim()
      ? { question, advice }
      : undefined;
  } catch {
    return;
  }
}

/** Recheck the source under queue admission. Owner input may have arrived while the review was waiting. */
export function advisorFollowupTurn(sql: SqlClient.SqlClient, turn: TurnRow) {
  return Effect.gen(function* () {
    const queuedReview = Option.getOrUndefined(decodeQueuedReview(turn.input.advisorReview));
    const legacyItemId = queuedReview ? null : (turn.input.advisorReviewItemId ?? null);

    const [source] = yield* sql<{ report_only: boolean; legacy_review: string | null }>`
        SELECT (
          coalesce(nullif(${turn.permission_mode ?? ""},''), t.settings->>'permissionMode','ASK')='READ_ONLY'
          OR EXISTS (SELECT 1 FROM turns newer WHERE newer.thread_id=original.thread_id
            AND newer.ordinal>original.ordinal AND newer.rewind_id IS NULL AND newer.withdrawn IS NULL
            AND ((newer.status<>'cancelled' AND newer.author_user_id=t.owner_user_id
              AND newer.input->>'humanAuthored' IS DISTINCT FROM ${isSqlite(sql) ? sql`0` : sql`'false'`}) OR newer.worktree_switch_source_cwd IS NOT NULL))
          OR original.worktree_switch_source_cwd IS NOT NULL
          OR EXISTS (SELECT 1 FROM thread_events e WHERE e.thread_id=original.thread_id AND e.seq>original.first_seq
            AND e.origin='gateway' AND e.kind='notice' AND e.payload->'notice'->>'code' IN ('branch_switched','origin_pulled'))
          OR EXISTS (SELECT 1 FROM turn_steers s JOIN turns target ON target.id=s.turn_id
            WHERE s.thread_id=original.thread_id AND s.author_user_id=t.owner_user_id
              AND s.input->>'humanAuthored' IS DISTINCT FROM ${isSqlite(sql) ? sql`0` : sql`'false'`} AND s.status<>'failed'
              AND target.ordinal>=original.ordinal AND target.rewind_id IS NULL)
        ) AS report_only, CAST(legacy.content AS TEXT) AS legacy_review
        FROM turns original JOIN threads t ON t.id=original.thread_id
        LEFT JOIN thread_items legacy ON legacy.thread_id=original.thread_id AND legacy.turn_id=original.id
          AND legacy.item_id=${legacyItemId}
        WHERE original.thread_id=${turn.thread_id} AND CAST(original.id AS TEXT)=${turn.input.advisorReviewOf ?? ""}
          AND original.rewind_id IS NULL`;

    const reportOnly =
      turn.input.advisorReportOnly ||
      turn.input.permissionCeiling === "read_only" ||
      Boolean(source?.report_only ?? true);

    const advisorReview = queuedReview ?? reviewFromStoredItem(source?.legacy_review);

    const permissionCeiling = reportOnly ? "read_only" : turn.input.permissionCeiling;

    const input: TurnRow["input"] = {
      ...(advisorReview && { advisorReview }),
      advisorReportOnly: reportOnly,
      ...(permissionCeiling && { permissionCeiling }),
    };

    return { ...turn, input };
  });
}

/** Tool authorization and outbox replay must see the decision made under queue admission. */
export function admitAdvisorFollowup(turn: TurnRow) {
  if (turn.trigger !== "advisor_review") return Effect.succeed(turn);

  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const resolved = yield* advisorFollowupTurn(sql, turn);
    yield* sql`UPDATE turns SET input=${isSqlite(sql) ? sql`json_patch(input,${JSON.stringify(resolved.input)})` : sql`input || ${JSON.stringify(resolved.input)}::jsonb`} WHERE id=${turn.id}`;

    return resolved;
  });
}

/** The caller holds the thread lock. Ingest supplies the next sequence in its current batch. */
export function recordAdvisorReviewNotice(sql: SqlClient.SqlClient, turn: TurnRow, nextSeq?: bigint) {
  return Effect.gen(function* () {
    const review = turn.input.advisorReview;

    if (!review?.advice.trim()) return;

    const seq =
      nextSeq ??
      BigInt(
        (yield* sql<{ last_seq: string }>`
        UPDATE threads SET last_seq=last_seq+1 WHERE id=${turn.thread_id} RETURNING CAST(last_seq AS TEXT) AS last_seq`)[0]!
          .last_seq,
      );

    const event = create(ThreadEventSchema, {
      eventId: Bun.randomUUIDv7(),
      threadId: turn.thread_id,
      turnId: turn.id,
      occurredAt: timestampNow(),
      body: {
        case: "notice",
        value: {
          level: NoticeLevel.INFO,
          code: ADVISOR_REVIEW_REPORT,
          message: ["Advisor review for the earlier task.", review.question, review.advice]
            .filter(Boolean)
            .join("\n\n"),
        },
      },
    });

    yield* insertEvent(sql, turn.thread_id, seq, event, "gateway");

    return { threadId: turn.thread_id, seq, event };
  });
}

/** Preserve the report if the harness finished or disappeared before answering. */
export function reportUnansweredReview(sql: SqlClient.SqlClient, threadId: string, turnId: string, nextSeq?: bigint) {
  return Effect.gen(function* () {
    const [turn] = yield* sql<TurnRow>`
      SELECT u.* FROM turns u JOIN threads t ON t.id=u.thread_id
      WHERE u.id=${turnId} AND t.id=${threadId} AND u.trigger='advisor_review'
        AND u.rewind_id IS NULL AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM thread_items i WHERE u.status='completed' AND i.thread_id=t.id AND i.turn_id=u.id
          AND i.type='agent_message' AND i.status='completed' AND i.parent_item_id IS NULL
          AND coalesce(i.content->'agentMessage'->>'phase','') IN ('','final_answer')
          AND i.content->'agentMessage'->>'text' ${isSqlite(sql) ? sql`REGEXP ${"\\S"}` : sql`~ '[^[:space:]]'`})
        AND NOT EXISTS (SELECT 1 FROM thread_events e WHERE e.thread_id=t.id AND e.turn_id=u.id
          AND e.origin='gateway' AND e.kind='notice' AND e.payload->'notice'->>'code'=${ADVISOR_REVIEW_REPORT})`.pipe(
      turnRows(sql),
    );

    if (!turn) return;

    return yield* recordAdvisorReviewNotice(sql, yield* advisorFollowupTurn(sql, turn), nextSeq);
  });
}

export function reportLostReviews(
  sql: SqlClient.SqlClient,
  turns: readonly { id: string; thread_id: string; trigger: string }[],
) {
  return Effect.gen(function* () {
    const notices = [];

    for (const turn of turns) {
      if (turn.trigger !== "advisor_review") continue;
      const notice = yield* reportUnansweredReview(sql, turn.thread_id, turn.id);

      if (notice) notices.push(notice);
    }

    return notices;
  });
}

/** Under the ingest thread lock so replay, archiving and ordinary queue admission serialize with the wake-up. */
export function queueAdvisorFollowup(sql: SqlClient.SqlClient, event: ThreadEvent, owner: string) {
  return Effect.gen(function* () {
    if (event.body.case !== "itemCompleted" || !event.turnId) return;
    const { threadId, turnId } = event;
    const item = event.body.value.item;

    if (
      item?.status !== ItemStatus.COMPLETED ||
      !item.itemId ||
      item.parentItemId ||
      item.content.case !== "advisorConsultation"
    )
      return;
    const { advisor, trigger, severity, question, advice, gatewayFollowup } = item.content.value;

    if (
      !gatewayFollowup ||
      !advisor ||
      !finalAdvisorReview(trigger) ||
      !actionableAdvisorReview(trigger, severity) ||
      !advisorReviewEnabled(advisor, trigger) ||
      !advice.trim()
    )
      return;

    const [source] = yield* sql<{ advisor: string | null; hops: number; permission_mode: string }>`
      SELECT CAST(t.settings->'advisor' AS TEXT) AS advisor, u.hops, coalesce(nullif(u.permission_mode, ''), t.settings->>'permissionMode', '') AS permission_mode
      FROM turns u JOIN threads t ON t.id=u.thread_id
      WHERE u.id=${turnId} AND t.id=${threadId} AND t.owner_user_id=${owner}
        AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.rewind_pending_id IS NULL AND t.transfer_pending_id IS NULL
        AND ${ownerModule(sql, owner, "threads")}
        AND u.status='completed' AND u.rewind_id IS NULL AND u.trigger<>'advisor_review' AND u.hops<${DEFAULT_BUS_LIMITS.maxHops}
        AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.thread_id=t.id
          AND c.kind='unloadThread' AND c.status IN ('pending','delivered'))
        AND NOT EXISTS (SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=t.id AND s.state='completed'
          AND u.first_seq<=s.through_seq)
        AND NOT EXISTS (SELECT 1 FROM turns later WHERE later.thread_id=t.id AND later.ordinal>u.ordinal
          AND later.rewind_id IS NULL AND later.trigger='advisor_review' AND later.input->>'advisorReviewOf'=CAST(u.id AS TEXT))`;

    if (!source) return;
    const current = storedAdvisor(source.advisor ? JSON.parse(source.advisor) : undefined);

    if (
      !current ||
      !advisorReviewEnabled(current, trigger) ||
      current.provider !== advisor.provider ||
      current.providerProfileId !== advisor.providerProfileId ||
      current.model !== advisor.model
    )
      return;

    if (!(yield* StoreHooks.use((h) => h.claimAdvisorReaction(sql, turnId)))) return;

    const input = JSON.stringify({
      advisorReviewOf: turnId,
      advisorReviewItemId: item.itemId,
      advisorReview: { question, advice },
      permissionCeiling: busPermissionMode(source.permission_mode),
    });

    const [queued] = yield* sql<{ id: string }>`
      INSERT INTO turns (id, thread_id, ordinal, trigger, hops, input)
      SELECT ${Bun.randomUUIDv7()}, ${threadId}, coalesce(max(ordinal),0)+1,
        'advisor_review', ${source.hops + 1}, ${input}
      FROM turns WHERE thread_id=${threadId}
      RETURNING id`;

    return queued?.id;
  });
}
