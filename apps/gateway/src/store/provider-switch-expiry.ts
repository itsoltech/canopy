import { databaseNow, rowLock } from "./storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { settleFailedGoalSwitch } from "./goal-provider-switch.ts";

/** Also reconciles a command already expired by maintenance while its worker was disconnected. */
export function expiredSwitch(sql: SqlClient.SqlClient, threadId: string) {
  return sql`SELECT s.id,s.command_id FROM thread_provider_switches s
    LEFT JOIN worker_commands c ON c.id=s.command_id WHERE s.thread_id=${threadId} AND s.state='preparing'
    AND (c.id IS NULL OR c.status IN ('expired','failed') OR c.expires_at<=${databaseNow(sql)})`;
}

export function expireProviderSwitch(threadId: string, owner: string) {
  return SqlClient.SqlClient.use((sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const owned = yield* sql`SELECT 1 FROM threads WHERE id=${threadId} AND owner_user_id=${owner} ${rowLock(sql)}`;

        if (!owned.length) return;

        const [expired] = yield* sql<{
          id: string;
          command_id: string;
        }>`SELECT * FROM (${expiredSwitch(sql, threadId)}) s`;

        if (!expired) return;
        const reason = "The worker did not confirm the provider change in time. Resend the message to try again.";
        yield* sql`UPDATE thread_provider_switches SET state='failed',error=${reason} WHERE id=${expired.id}`;
        yield* sql`UPDATE worker_commands SET status='expired',completed_at=${databaseNow(sql)} WHERE id=${expired.command_id}
      AND status IN ('pending','delivered')`;
        yield* sql`UPDATE turns SET status='failed',error_source='platform',error_code='PROVIDER_SWITCH_EXPIRED',
      error=${reason},completed_at=${databaseNow(sql)} WHERE id=${expired.id} AND status='queued'`;

        yield* settleFailedGoalSwitch(sql, threadId);

        return expired.id;
      }),
    ),
  );
}
