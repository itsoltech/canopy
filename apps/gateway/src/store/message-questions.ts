import { ItemStatus, type AsyncUserQuestion, type ThreadEvent } from "@canopy/contracts";
import { DEFAULT_BUS_LIMITS, type UserQuestion } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { busHops } from "./agent-bus-queries.ts";
import { writeInteractionTimeline } from "./interaction-timeline.ts";
import { ownerModule } from "./module-access.ts";
import { THREADS_DISABLED_REASON } from "./module-worker-commands.ts";
import { insertQuestionSet } from "./questions.ts";
import { toInteraction } from "./ui-mappers.ts";

function formQuestions(input: readonly AsyncUserQuestion[]): UserQuestion[] {
  return input.flatMap(({ title, options }, index) => {
    if (!title.trim()) return [];
    const labels = [...new Set(options.map((label) => label.trim()).filter(Boolean))];

    return [
      {
        id: `q${index + 1}`,
        header: "",
        question: title,
        kind: labels.length ? "single_choice" : "text",
        options: labels.map((label) => ({ label })),
      },
    ];
  });
}

/** Materialize the form in the message's journal transaction, before acknowledging the worker. */
export function recordMessageQuestions(sql: SqlClient.SqlClient, event: ThreadEvent, seq: bigint) {
  const item = event.body.case === "itemCompleted" ? event.body.value.item : undefined;

  if (!event.turnId || !item?.itemId || item.status !== ItemStatus.COMPLETED || item.content.case !== "agentMessage")
    return Effect.succeed(undefined);

  const questions = formQuestions(item.content.value.asyncQuestions);

  if (!questions.length) return Effect.succeed(undefined);

  return Effect.gen(function* () {
    // The ingest lock serializes repeated completions, including a replay with a new event id.
    const [thread] = yield* sql<{ route: string }>`
      SELECT t.interaction_route AS route FROM threads t JOIN turns u ON u.thread_id = t.id
      WHERE t.id = ${event.threadId}::uuid AND u.id = ${event.turnId}::uuid
        AND t.archived_at IS NULL AND t.rewind_pending_id IS NULL AND u.rewind_id IS NULL
        AND u.started_at IS NOT NULL AND u.trigger <> 'import' AND u.interrupt_reason IS DISTINCT FROM ${THREADS_DISABLED_REASON}
        AND ${ownerModule(sql, sql`t.owner_user_id`, "threads")}
        AND NOT EXISTS (SELECT FROM agent_bus_calls c WHERE c.source_thread_id=t.id AND c.source_turn_id=u.id
          AND c.source_item_id=${item.itemId} AND c.tool='ask_user')`;

    if (!thread) return undefined;
    const hops = (yield* busHops(sql, event)) + 1;

    if (hops > DEFAULT_BUS_LIMITS.maxHops) return undefined;

    const row = yield* insertQuestionSet(
      sql,
      { callId: Bun.randomUUIDv7(), threadId: event.threadId, turnId: event.turnId, itemId: item.itemId },
      { questions, wait: false },
      { route: thread.route, hops },
    );

    const stored = yield* writeInteractionTimeline(sql, row, seq);

    return { ...stored, interaction: toInteraction(row) };
  });
}
