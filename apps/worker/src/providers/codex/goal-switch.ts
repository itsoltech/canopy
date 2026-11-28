import { Effect } from "effect";
import type { ThreadSpec } from "@canopy/contracts";
import { threadEvents } from "./thread-events.ts";
import { fail, type CodexThreadContext, type Entry } from "./thread-types.ts";

/** Clear a previous visit's counters before arming a new evaluator. Reconcile an ambiguous native set from its snapshot. */
export function restoreCodexGoal(
  ctx: CodexThreadContext,
  entry: Entry,
  spec: ThreadSpec,
  goalId: string,
  objective: string,
  budget: bigint,
) {
  return Effect.gen(function* () {
    const reason = fail(spec.threadId, "restore goal");

    if (!goalId || !spec.providerBindingId || !objective || entry.codexId !== spec.providerThreadId)
      return yield* reason({ message: "The prepared Codex goal session changed." });

    const prepared = yield* ctx.journal
      .goalResetPrepared(spec.threadId, spec.providerBindingId, goalId)
      .pipe(Effect.mapError(reason));

    const { goal } = yield* ctx.codex
      .request("thread/goal/get", { threadId: entry.codexId })
      .pipe(Effect.mapError(reason));

    if (prepared && goal) {
      if (goal.objective !== objective)
        return yield* reason({ message: "The native goal changed after it was installed." });
      yield* threadEvents(ctx).record(entry, {
        method: "thread/goal/updated",
        params: { threadId: entry.codexId, turnId: null, goal },
      });

      return;
    }

    if (!prepared) {
      if (goal) {
        entry.mapper.resettingGoal = true;
        yield* ctx.codex
          .request("thread/goal/clear", { threadId: entry.codexId, origin: "user" })
          .pipe(Effect.mapError(reason));
      }

      // If the worker dies before recording the clear, the next get sees null. After this write, a matching native
      // goal proves that set ran, including one that finished before its command ACK reached the gateway.
      yield* ctx.journal.prepareGoalReset(spec.threadId, spec.providerBindingId, goalId).pipe(Effect.mapError(reason));
    }

    yield* ctx.codex
      .request("thread/goal/set", {
        threadId: entry.codexId,
        origin: "user",
        objective,
        status: "active",
        tokenBudget: budget > 0n ? Number(budget) : null,
      })
      .pipe(Effect.mapError(reason));
  });
}

/** Do not wake the evaluator or restore a looser cap if two corrections arrive in reverse order. */
export function adjustCodexGoalBudget(ctx: CodexThreadContext, nativeId: string, objective: string, budget: bigint) {
  return Effect.gen(function* () {
    const { goal } = yield* ctx.codex.request("thread/goal/get", { threadId: nativeId });

    if (!goal || goal.objective !== objective || goal.status === "complete") return;
    const cap = Number(budget);

    if (goal.tokenBudget !== null && goal.tokenBudget <= cap) return;
    const exhausted = cap <= goal.tokensUsed;
    yield* ctx.codex.request("thread/goal/set", {
      threadId: nativeId,
      origin: "user",
      ...(cap > 0 && { tokenBudget: cap }),
      ...(exhausted && goal.status === "active" && { status: "paused" }),
    });
  });
}
