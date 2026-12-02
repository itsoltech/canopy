import { turnRows } from "../store/turn-record.ts";
import { rowLock } from "../store/storage-sql.ts";
import { toJson } from "@bufbuild/protobuf";
import { CommandResultSchema, type Command, type CommandResult } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { GatewayStore, type TurnRow } from "../store/index.ts";
import { advisorFollowupTurn, recordAdvisorReviewNotice } from "../store/advisor-followup.ts";
import { coreState, HARNESS_ERROR_CODES } from "./core-context.ts";
import { coreRun } from "./core-broadcast.ts";
import type { GatewayCore } from "./core.ts";
import { publishStoredEvent } from "./core-work-loop.ts";
import { threadDiagnostic } from "./thread-diagnostics.ts";

/** A durable rejection ends the turn and publishes any undelivered review in the same commit. */
async function recordStartFailure(
  core: GatewayCore,
  commandId: string,
  start: Extract<Command["kind"], { case: "startTurn" }>["value"],
  result: CommandResult,
) {
  const threadId = (start.profiledThread?.thread ?? start.thread)?.threadId;

  const recorded = await core[coreState].actions.run(
    SqlClient.SqlClient.use((sql) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const store = yield* GatewayStore;

          if (threadId) yield* sql`SELECT id FROM threads WHERE id=${threadId} ${rowLock(sql)}`;

          if (!(yield* store.commandDone(commandId, false, toJson(CommandResultSchema, result)))) return;
          const source = HARNESS_ERROR_CODES.has(result.errorCode) ? "harness" : "platform";

          const [turn] =
            start.advisorReviewItemId || start.advisorReviewDelivery?.review
              ? yield* sql<TurnRow>`SELECT * FROM turns WHERE id=${start.turnId} AND trigger='advisor_review'
              AND status IN ('queued','running')`.pipe(turnRows(sql))
              : [];

          const failed = yield* store.failTurn(
            start.turnId,
            result.errorMessage || result.errorCode,
            source,
            result.errorCode,
          );

          if (!turn) return { failed };
          const review = start.advisorReviewDelivery?.review;

          const resolved = review
            ? { ...turn, input: { advisorReview: review } }
            : yield* advisorFollowupTurn(sql, turn);

          return { failed, notice: yield* recordAdvisorReviewNotice(sql, resolved) };
        }),
      ),
    ),
  );

  if (recorded?.failed)
    threadDiagnostic(core, "turn_finished", {
      threadId: recorded.failed.thread_id,
      turnId: start.turnId,
      source: recorded.failed.trigger,
      status: "failed",
    });

  if (recorded?.notice) publishStoredEvent(core, recorded.notice.threadId, recorded.notice);

  return Boolean(recorded);
}

export function recordCommandResult(
  core: GatewayCore,
  command: Command,
  result: CommandResult,
  legacyThrough?: string,
) {
  if (!result.ok && command.kind.case === "startTurn")
    return recordStartFailure(core, command.commandId, command.kind.value, result);

  return coreRun(core, (store) =>
    store.commandDone(command.commandId, result.ok, toJson(CommandResultSchema, result), legacyThrough),
  );
}
