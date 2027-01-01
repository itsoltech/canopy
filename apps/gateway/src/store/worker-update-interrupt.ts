import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { Command } from "@canopy/contracts";
import { commandEnqueue } from "./outbox.ts";
import { ownerModule } from "./module-access.ts";
import { queueWorkerRecovery } from "./worker-recovery.ts";
import { isSqlite, secondsFromNow } from "./storage-sql.ts";

export function waitingWorkerCommand(sql: SqlClient.SqlClient, owner: string) {
  if (!isSqlite(sql)) return sql`NULL`;

  return sql`CASE WHEN capabilities->'update'->>'state'='waiting_idle'
    AND capabilities->'update'->>'installKind'='binary'
    AND NOT coalesce(capabilities->>'desktopBundled',0)
    AND capabilities->'updateCommand'->>'version'=capabilities->'update'->>'targetVersion'
    AND capabilities->'updateCommand'->>'id' IS DISTINCT FROM capabilities->'update'->>'interruptedCommandId'
    AND EXISTS (SELECT 1 FROM threads t JOIN turns u ON u.thread_id=t.id
      WHERE t.worker_id=workers.id AND t.owner_user_id=${owner} AND u.status='running'
      AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL)
    THEN capabilities->'updateCommand'->>'id' END`;
}

/** One transaction claims the waiting command and its exact active turns. The worker is already draining. */
export function interruptWorkerUpdate(
  owner: string,
  workerId: string,
  commandId: string,
  version: string,
  targetVersion: string,
  ttlSeconds: number,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return;

    const claimed =
      yield* sql`UPDATE workers SET capabilities=json_set(capabilities,'$.update.interruptedCommandId',${commandId})
      WHERE id=${workerId} AND (owner_user_id=${owner} OR owner_user_id IS NULL)
        AND archived_at IS NULL AND revoked_at IS NULL AND version=${version}
        AND capabilities->'updateCommand'->>'version'=${targetVersion}
        AND EXISTS (SELECT 1 FROM users WHERE id=${owner} AND role='admin')
        AND (${waitingWorkerCommand(sql, owner)})=${commandId} RETURNING id`;

    if (!claimed.length) return;

    // UNION deduplicates nested roots. Walk through idle parents to reach running grandchildren.
    const turns = yield* sql<{ worker_id: string; thread_id: string; turn_id: string }>`
      WITH RECURSIVE tree(id) AS (
        SELECT t.id FROM threads t JOIN turns u ON u.thread_id=t.id
          WHERE t.worker_id=${workerId} AND t.owner_user_id=${owner} AND u.status='running'
            AND t.archived_at IS NULL AND t.deleted_at IS NULL AND t.moved_to IS NULL
        UNION
        SELECT t.id FROM threads t JOIN tree p ON p.id=t.parent_thread_id
          WHERE t.owner_user_id=${owner} AND t.kind='side' AND t.deleted_at IS NULL AND t.moved_to IS NULL
      )
      SELECT t.worker_id,t.id AS thread_id,u.id AS turn_id FROM tree
        JOIN threads t ON t.id=tree.id JOIN turns u ON u.thread_id=t.id
        WHERE t.worker_id IS NOT NULL AND t.archived_at IS NULL AND u.status='running'
          AND NOT EXISTS (SELECT 1 FROM worker_commands c WHERE c.turn_id=u.id AND c.kind='interruptTurn'
            AND c.status IN ('pending','delivered','completed'))
        ORDER BY t.depth DESC`;

    const commands: { workerId: string; command: Command }[] = [];
    const enqueue = commandEnqueue(sql);

    for (const turn of turns) {
      const threadId = turn.thread_id;
      const turnId = turn.turn_id;

      const command = yield* enqueue({
        workerId: turn.worker_id,
        threadId,
        turnId,
        ttlSeconds,
        command: { kind: { case: "interruptTurn", value: { threadId, turnId } } },
      });

      yield* sql`INSERT INTO worker_update_interrupts(command_id,worker_id,owner_user_id,thread_id,turn_id,interrupt_id)
        VALUES (${commandId},${workerId},${owner},${threadId},${turnId},${command.commandId})`;
      commands.push({ workerId: turn.worker_id, command });
    }

    yield* sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
      VALUES (${Bun.randomUUIDv7()},${owner},'worker.update.interrupt','worker',${workerId},${JSON.stringify({ commandId, turns: commands.length })})`;

    return commands;
  });
}

/** Most ticks, including those on gateways without any forced updates, need only a read. */
export function hasUpdateInterrupts(owner: string) {
  return SqlClient.SqlClient.use((sql) =>
    isSqlite(sql)
      ? sql`SELECT 1 FROM worker_update_interrupts WHERE owner_user_id=${owner} LIMIT 1`.pipe(
          Effect.map((rows) => rows.length > 0),
        )
      : Effect.succeed(false),
  );
}

export function settleUpdateInterrupts(owner: string, online: ReadonlySet<string>) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{
      command_id: string;
      worker_id: string;
      thread_id: string;
      turn_id: string;
      decision: string;
    }>`
      SELECT i.command_id,i.worker_id,i.thread_id,i.turn_id,
        CASE
          WHEN w.revoked_at IS NOT NULL OR w.archived_at IS NOT NULL
            OR (w.owner_user_id IS NOT NULL AND w.owner_user_id<>i.owner_user_id)
            OR w.capabilities->'updateCommand'->>'id' IS DISTINCT FROM i.command_id
            OR w.capabilities->'update'->>'state' IN ('failed','managed_externally')
            OR c.id IS NULL OR c.status IN ('failed','expired')
            OR c.created_at < ${secondsFromNow(sql, -35 * 60)}
            OR u.status IN ('completed','cancelled','failed')
            OR NOT ${ownerModule(sql, owner, "threads")}
          THEN 'discard'
          WHEN w.capabilities->'update'->>'state'='succeeded'
            AND w.version=w.capabilities->'updateCommand'->>'version'
            AND w.version=w.capabilities->'update'->>'targetVersion'
            AND u.status='interrupted' AND u.interrupt_source='user' AND u.last_seq IS NOT NULL
            AND c.status='completed' AND t.worker_id=c.worker_id
            AND NOT EXISTS (SELECT 1 FROM worker_update_interrupts child
              JOIN agent_bus_calls bus ON bus.target_turn_id=child.turn_id
              JOIN turns pending ON pending.id=child.turn_id
              WHERE child.command_id=i.command_id AND bus.source_turn_id=i.turn_id
                AND bus.notify_status='pending' AND (pending.status='running' OR pending.last_seq IS NULL))
          THEN 'resume'
          ELSE 'wait'
        END AS decision
      FROM worker_update_interrupts i
      JOIN workers w ON w.id=i.worker_id
      JOIN threads t ON t.id=i.thread_id AND t.owner_user_id=i.owner_user_id
      JOIN turns u ON u.id=i.turn_id AND u.thread_id=t.id
      LEFT JOIN worker_commands c ON c.id=i.interrupt_id AND c.turn_id=u.id AND c.kind='interruptTurn'
      WHERE i.owner_user_id=${owner}`;

    const queued: { threadId: string; turnId: string }[] = [];

    for (const row of rows) {
      if (row.decision === "wait") continue;

      if (row.decision === "resume") {
        if (!online.has(row.worker_id)) continue;
        const [turn] = yield* queueWorkerRecovery(sql, row.thread_id, row.turn_id, "worker_update");

        if (turn) queued.push({ threadId: row.thread_id, turnId: turn.id });
      }

      yield* sql`DELETE FROM worker_update_interrupts WHERE command_id=${row.command_id} AND turn_id=${row.turn_id}`;
    }

    return queued;
  });
}

// An interrupted child must not wake its own interrupted parent with a second continuation.
export function supersedeUpdateNotification(sql: SqlClient.SqlClient, turnId: string) {
  if (!isSqlite(sql)) return Effect.void;

  return sql`UPDATE agent_bus_calls SET notify_status='superseded'
            WHERE target_turn_id=${turnId} AND notify_status='pending'
              AND EXISTS (SELECT 1 FROM worker_update_interrupts child JOIN worker_update_interrupts parent
                ON parent.command_id=child.command_id WHERE child.turn_id=${turnId}
                AND parent.turn_id=agent_bus_calls.source_turn_id)`;
}
