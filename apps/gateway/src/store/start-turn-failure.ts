import { classifyFailure } from "@canopy/domain/failures";
import { pauseForPolicy } from "./policy-pause.ts";
import { withSqlTransaction } from "./transaction.ts";
import { toJson } from "@bufbuild/protobuf";
import { type Command, CommandResultSchema, type CommandResult } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { advisorFollowupTurn, recordAdvisorReviewNotice } from "./advisor-followup.ts";
import type { TurnRow } from "./rows.ts";
import { rowLock } from "./storage-sql.ts";
import { GatewayStore } from "./store.ts";
import { turnRows } from "./turn-record.ts";

export function saveStartFailure(
  threadId: string | undefined,
  commandId: string,
  start: Extract<Command["kind"], { case: "startTurn" }>["value"],
  result: CommandResult,
  source: "harness" | "platform",
) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const store = yield* GatewayStore;

      if (threadId) yield* sql`SELECT id FROM threads WHERE id=${threadId} ${rowLock(sql)}`;

      if (!(yield* store.commandDone(commandId, false, toJson(CommandResultSchema, result)))) return;

      const [turn] =
        start.advisorReviewItemId || start.advisorReviewDelivery?.review
          ? yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${start.turnId} AND trigger='advisor_review'
              AND status IN ('queued','running')`.pipe(turnRows(sql))
          : [];

      if (
        threadId &&
        source === "harness" &&
        classifyFailure(result.errorMessage, result.errorCode) === "policy_rejection"
      )
        yield* pauseForPolicy(sql, threadId, start.turnId);

      const failed = yield* store.failTurn(
        start.turnId,
        result.errorMessage || result.errorCode,
        source,
        result.errorCode,
      );

      if (!turn) return { failed };
      const review = start.advisorReviewDelivery?.review;

      const resolved = review ? { ...turn, input: { advisorReview: review } } : yield* advisorFollowupTurn(sql, turn);

      return { failed, notice: yield* recordAdvisorReviewNotice(sql, resolved) };
    }),
  );
}

export function saveAdvisorReviewNotice(turn: TurnRow) {
  return SqlClient.SqlClient.use((sql) => recordAdvisorReviewNotice(sql, turn));
}
