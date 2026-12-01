import { uuidSet } from "./storage-sql.ts";
import { TurnOutcome, UsageScope, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventUsage } from "../usage/accounting.ts";
import { providerHistoryContext } from "./provider-history.ts";

import { visibleBinding } from "./provider-context-binding.ts";

export function sourceContextPending(sql: SqlClient.SqlClient, threadId: string) {
  return sql`SELECT id FROM (${visibleBinding(sql, threadId)}) active WHERE NOT context_delivered`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
}

export function claimProviderContext(threadId: string, turnId: string, budget: number) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ id: string; through_seq: string; context_after_seq: string; native: boolean }>`
      SELECT id, CAST(through_seq AS TEXT) AS through_seq, CAST(context_after_seq AS TEXT) AS context_after_seq,native FROM (${visibleBinding(sql, threadId)}) active WHERE NOT context_delivered`;

      if (!row || budget <= 0) return "";

      const context = yield* providerHistoryContext(
        sql,
        threadId,
        BigInt(row.through_seq),
        row.native ? BigInt(row.context_after_seq) : undefined,
        budget,
      );

      yield* sql`UPDATE thread_provider_switches SET context_turn_id=${turnId},context_delivered=${!context}
      WHERE id=${row.id}`;

      return context;
    }),
  );
}

/** A StartTurn ACK can precede authentication, setup or model admission. Only model progress confirms receipt. */
export function receivedProviderContext(event: ThreadEvent) {
  if (!event.turnId) return false;
  const { body } = event;

  if (body.case === "turnFinished" && body.value.outcome === TurnOutcome.COMPLETED) return true;
  const usage = eventUsage(event);

  if (usage?.scope === UsageScope.TURN && (usage.inputTokens > 0n || usage.outputTokens > 0n)) return true;

  if (body.case !== "itemCompleted" && body.case !== "itemStarted") return false;
  const content = body.value.item?.content;

  if (content?.case === "agentMessage") return content.value.phase !== "harness_error" && Boolean(content.value.text);

  return (
    content?.case === "toolCall" ||
    content?.case === "fileChange" ||
    content?.case === "commandExecution" ||
    content?.case === "webSearch"
  );
}

export function confirmProviderContext(sql: SqlClient.SqlClient, threadId: string, ids: ReadonlySet<string>) {
  return sql`UPDATE thread_provider_switches SET context_delivered=true WHERE thread_id=${threadId}
    AND NOT context_delivered AND context_turn_id IN (${uuidSet(sql, [...ids])})
    AND id=(SELECT id FROM (${visibleBinding(sql, threadId)}) active)`.pipe(Effect.asVoid);
}
