import { databaseNow, rowLock } from "./storage-sql.ts";
import type { GoalState } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

interface Binding {
  binding_id: string;
  provider: string;
  profile_id: string;
  session_id: string;
  preparing: boolean;
  switched: boolean;
}

export const normalizedObjective = (text: string) => text.trim().replace(/\s+/g, " ");

/** Capture the emitting generation, including reports journaled before workers started tagging origins. */
export function goalReportBinding(sql: SqlClient.SqlClient, threadId: string, turnId: string, state: GoalState) {
  return Effect.gen(function* () {
    const [active] =
      yield* sql<Binding>`SELECT coalesce(CAST(t.provider_binding_id AS TEXT),'') AS binding_id,t.provider,
      coalesce(t.provider_profile_id,'native') AS profile_id,coalesce(t.provider_thread_id,'') AS session_id,
      EXISTS(SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=t.id AND s.state='preparing') AS preparing,
      EXISTS(SELECT 1 FROM thread_provider_switches s WHERE s.thread_id=t.id AND s.state='completed') AS switched
      FROM threads t WHERE t.id=${threadId}`;

    if (!active) return;

    const [turn] = turnId
      ? yield* sql<{ goal_id: string | null; binding_id: string | null }>`
      SELECT u.goal_id,(SELECT coalesce(leaving.provider_switch->>'sourceBindingId','') FROM thread_provider_switches s
        JOIN turns leaving ON leaving.id=s.id WHERE s.thread_id=u.thread_id AND s.state='completed'
        AND u.first_seq<=s.through_seq ORDER BY s.created_at LIMIT 1) AS binding_id
      FROM turns u WHERE u.id=${turnId} AND u.thread_id=${threadId}`
      : [];

    const tagged = Boolean(state.providerThreadId);
    const bindingId = tagged ? state.providerBindingId : (turn?.binding_id ?? active.binding_id);

    if (tagged && turn?.binding_id != null && turn.binding_id !== bindingId) return;

    if (!tagged && active.switched && !turn) return;

    if (bindingId !== active.binding_id) {
      // A delayed event can add measured work to its original goal. It cannot select a target goal or change its state.
      const buckets = yield* sql<{
        objective: string;
        goal_id: string;
        provider: string;
      }>`SELECT b.goal_id,b.provider,g.objective FROM goal_provider_usage b
        JOIN goals g ON g.id=b.goal_id WHERE g.thread_id=${threadId} AND b.binding_id=${bindingId}
        AND (${!tagged} OR b.session_id=${state.providerThreadId})
        ${turn?.goal_id ? sql`AND g.id=${turn.goal_id}` : sql``}
        ORDER BY g.created_at DESC`;

      const objective = normalizedObjective(state.objective);

      const bucket = turn?.goal_id
        ? buckets[0]
        : buckets.find((row) => normalizedObjective(row.objective) === objective);

      if (!bucket) return;

      return { historical: true, bindingId, goalId: bucket.goal_id, provider: bucket.provider } as const;
    }

    if (tagged && active.session_id && active.session_id !== state.providerThreadId) return;

    if (!active.session_id) active.session_id = state.providerThreadId;

    return { historical: false, active, turnGoal: turn?.goal_id } as const;
  });
}

/** Native reports are cumulative within one evaluator. Add only increases to the platform aggregate. */
export function recordBindingUsage(
  sql: SqlClient.SqlClient,
  goalId: string,
  bindingId: string,
  provider: string,
  state: GoalState,
) {
  return Effect.gen(function* () {
    const [bucket] = yield* sql<{ tokens_used: string; time_used_seconds: number; iterations: number }>`
      SELECT CAST(tokens_used AS TEXT) AS tokens_used,time_used_seconds,iterations FROM goal_provider_usage
      WHERE goal_id=${goalId} AND binding_id=${bindingId} ${rowLock(sql)}`;

    if (!bucket) return;

    const iterations =
      provider === "claude"
        ? state.iterations
        : Number(
            (yield* sql<{ n: string }>`
      SELECT count(*) AS n FROM turns u JOIN threads t ON t.id=u.thread_id WHERE u.goal_id=${goalId} AND u.trigger='provider' AND u.rewind_id IS NULL
        AND coalesce((SELECT leaving.provider_switch->>'sourceBindingId' FROM thread_provider_switches s JOIN turns leaving ON leaving.id=s.id
          WHERE s.thread_id=u.thread_id AND s.state='completed' AND u.first_seq<=s.through_seq ORDER BY s.created_at LIMIT 1),
          CAST(t.provider_binding_id AS TEXT),'')=${bindingId}`)[0]?.n ?? 0,
          );

    const tokens = state.tokensUsed - BigInt(bucket.tokens_used);
    const seconds = Math.max(0, Number(state.timeUsedSeconds) - bucket.time_used_seconds);
    const checks = Math.max(0, iterations - bucket.iterations);

    if (tokens <= 0n && seconds === 0 && checks === 0) return;
    yield* sql`UPDATE goal_provider_usage SET tokens_used=tokens_used+${tokens > 0n ? tokens : 0n},
      time_used_seconds=time_used_seconds+${seconds},iterations=iterations+${checks} WHERE goal_id=${goalId} AND binding_id=${bindingId}`;
    yield* sql`UPDATE goals SET tokens_used=tokens_used+${tokens > 0n ? tokens : 0n},time_used_seconds=time_used_seconds+${seconds},
      turns_used=turns_used+${checks},updated_at=${databaseNow(sql)} WHERE id=${goalId}`;
  });
}
