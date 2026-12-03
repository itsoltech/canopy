import { daysFromNow, databaseNow, secondsFromNow, rowLock, isSqlite } from "../store/storage-sql.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { compactBotCommands } from "../store/command-tools.ts";
import { pruneGitHubCache } from "../github/prune-cache.ts";
import { pruneDiagnostics } from "./diagnostics.ts";
import { queryFamily } from "../diagnostics/query-context.ts";
import { pruneComposerDrafts } from "../drafts/query.ts";
import { pruneStorage } from "./storage.ts";
import { lockedOwnerModule } from "../store/module-access.ts";
import { pruneExpiredThreads } from "./thread-retention.ts";
import { compactTranscript } from "./transcript.ts";
import { pruneThreadReplication } from "./thread-replication.ts";
import { prunePush } from "../push/store.ts";

const BATCH = 256;

/** Large history is removed after archive expiry or explicit thread deletion. */
export const pruneDatabase = (owner: string, threadsChanged?: (ids: readonly string[]) => Promise<void>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const schedule = (yield* sql<{
      due: boolean;
    }>`SELECT next_run_at<=${databaseNow(sql)} AS due FROM database_maintenance WHERE owner_user_id=${owner}`)[0];

    if (schedule && !schedule.due) return 0;

    const result = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!isSqlite(sql)) {
          yield* sql`SET LOCAL lock_timeout='100ms'`;
          yield* sql`SET LOCAL statement_timeout='1000ms'`;
        }

        if (!schedule)
          yield* sql`INSERT INTO database_maintenance(owner_user_id) VALUES(${owner}) ON CONFLICT DO NOTHING`;

        const claimed = yield* sql`SELECT owner_user_id FROM database_maintenance
      WHERE owner_user_id=${owner} AND next_run_at<=${databaseNow(sql)} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}`;

        if (!claimed.length) return { touched: 0, ids: [] };
        let touched = 0;
        let archivedIds: readonly string[] = [];

        if (yield* lockedOwnerModule(sql, owner, "threads")) {
          const threads = yield* pruneExpiredThreads(sql, owner);
          archivedIds = threads.ids;
          touched += threads.touched;
          touched += yield* compactTranscript(sql, owner);
          touched += yield* pruneComposerDrafts(sql, owner);
        }

        touched += yield* pruneStorage(sql, owner);
        touched += yield* pruneGitHubCache(sql, owner);

        touched += (yield* sql`DELETE FROM github_device_auth WHERE id IN (
          SELECT id FROM github_device_auth WHERE owner_user_id=${owner} AND expires_at<${secondsFromNow(sql, -86400)}
          ORDER BY expires_at LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING id`).length;
        touched += yield* pruneDiagnostics(sql, owner);
        touched += yield* prunePush(sql, owner, BATCH);

        touched += (yield* sql`DELETE FROM computer_thread_changes WHERE (owner_user_id,revision) IN (
      SELECT c.owner_user_id,c.revision FROM computer_thread_changes c JOIN computer_thread_clock h USING(owner_user_id)
      WHERE c.owner_user_id=${owner} AND c.revision<=h.revision-10000
      ORDER BY c.revision LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE OF c SKIP LOCKED`)}) RETURNING revision`).length;

        // The expiry index visits finished commands in completion order; check ownership before the batch limit.
        // Their IDs and results remain available to receipts and queue gates.
        touched +=
          (yield* sql`UPDATE worker_commands SET payload=${new Uint8Array()},payload_pruned_at=${databaseNow(sql)} WHERE id IN (
      SELECT c.id FROM worker_commands c
      WHERE c.thread_id IS NOT NULL AND c.payload_pruned_at IS NULL
        AND c.status IN ('completed','failed') AND c.completed_at<${daysFromNow(sql, -7)}
        AND EXISTS(SELECT 1 FROM threads t WHERE t.owner_user_id=${owner} AND t.id=c.thread_id)
        AND NOT EXISTS(SELECT 1 FROM bot_harness_turns h WHERE h.command_id=c.id)
      ORDER BY c.completed_at,c.id LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE OF c SKIP LOCKED`)}) RETURNING id`)
            .length;

        touched += yield* compactBotCommands(sql, owner);
        touched += yield* pruneHarness(sql, owner);
        touched += yield* pruneMirror(sql, owner);
        touched += (yield* sql`DELETE FROM config_history WHERE id IN (
      SELECT id FROM config_history WHERE owner_user_id=${owner} AND superseded_at<${daysFromNow(sql, -90)}
      ORDER BY superseded_at,id LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING id`).length;
        touched += (yield* sql`DELETE FROM connector_oauth_states WHERE state_hash IN (
      SELECT state_hash FROM connector_oauth_states WHERE owner_user_id=${owner} AND expires_at<${daysFromNow(sql, -7)}
      ORDER BY expires_at LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING state_hash`).length;
        touched += (yield* sql`DELETE FROM agent_skill_source_previews WHERE id IN (
      SELECT id FROM agent_skill_source_previews WHERE owner_user_id=${owner} AND expires_at<${databaseNow(sql)}
      ORDER BY expires_at LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING id`).length;
        // This takes the journal advisory fence only after all unrelated
        // maintenance has finished, so ingest never waits for those scans.
        touched += yield* pruneThreadReplication(sql, owner);
        yield* sql`UPDATE database_maintenance SET next_run_at=${secondsFromNow(sql, touched ? 1 : 60)}
      WHERE owner_user_id=${owner}`;

        return { touched, ids: archivedIds };
      }),
    );

    if (result.ids.length && threadsChanged) yield* Effect.promise(() => threadsChanged(result.ids));

    return result.touched;
  }).pipe(queryFamily("retention.prune"));

const pruneHarness = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    // Lock the same terminal harness row as ingestion. A replay cannot race removal or alter its projection.
    const rows = yield* sql<{ turn_id: string }>`SELECT h.turn_id FROM bot_harness_turns h JOIN bots b ON b.id=h.bot_id
    WHERE b.owner_user_id=${owner} AND h.outcome IS NOT NULL AND h.finished_at<${daysFromNow(sql, -7)}
      AND h.events_pruned_at IS NULL
      AND (NOT EXISTS(SELECT 1 FROM bot_harness_events e WHERE e.turn_id=h.turn_id)
        OR EXISTS(SELECT 1 FROM bot_harness_events e JOIN bot_harness_cursors c
          ON c.worker_id=e.worker_id AND c.journal_id=e.journal_id AND c.bot_id=h.bot_id
          WHERE e.turn_id=h.turn_id AND e.journal_seq<=c.last_seq))
      ORDER BY h.finished_at,h.turn_id LIMIT 1 ${rowLock(sql, sql`FOR UPDATE OF h SKIP LOCKED`)}`;

    const turn = rows[0]?.turn_id;

    if (!turn) return 0;

    const deleted = yield* sql`DELETE FROM bot_harness_events WHERE event_id IN (
    SELECT e.event_id FROM bot_harness_events e JOIN bot_harness_turns h ON h.turn_id=e.turn_id
    JOIN bot_harness_cursors c ON c.worker_id=e.worker_id AND c.journal_id=e.journal_id AND c.bot_id=h.bot_id
    WHERE e.turn_id=${turn} AND e.journal_seq<=c.last_seq ORDER BY e.journal_seq
    LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE OF e SKIP LOCKED`)}) RETURNING event_id`;

    yield* sql`UPDATE bot_harness_turns SET events_pruned_at=${databaseNow(sql)} WHERE turn_id=${turn}
    AND NOT EXISTS(SELECT 1 FROM bot_harness_events WHERE turn_id=${turn})`;

    return Math.max(1, deleted.length);
  });

const pruneMirror = (sql: SqlClient.SqlClient, owner: string) =>
  Effect.gen(function* () {
    // SHARE conflicts with checkpoint/subscription UPDATE. KEY SHARE would allow an expired staging race.
    const rows = yield* sql<{ origin_node_id: string; generation: string }>`SELECT g.origin_node_id,g.generation
    FROM computer_mirror_generations g JOIN computer_mirror_state s USING(owner_user_id,origin_node_id)
    WHERE g.owner_user_id=${owner} AND g.generation<>s.generation
      AND (g.subscription_id<>s.subscription_id OR g.lease_until<${databaseNow(sql)})
    ORDER BY g.origin_node_id,g.generation LIMIT 1 ${rowLock(sql, sql`FOR UPDATE OF g SKIP LOCKED FOR SHARE OF s SKIP LOCKED`)}`;

    const row = rows[0];

    if (!row) return 0;

    const deleted =
      yield* sql`DELETE FROM computer_mirror_threads WHERE (owner_user_id,origin_node_id,generation,thread_id) IN (
    SELECT owner_user_id,origin_node_id,generation,thread_id FROM computer_mirror_threads
    WHERE owner_user_id=${owner} AND origin_node_id=${row.origin_node_id} AND generation=${row.generation}
    ORDER BY thread_id LIMIT ${BATCH} ${rowLock(sql, sql`FOR UPDATE SKIP LOCKED`)}) RETURNING thread_id`;

    yield* sql`DELETE FROM computer_mirror_generations WHERE owner_user_id=${owner}
    AND origin_node_id=${row.origin_node_id} AND generation=${row.generation} AND NOT EXISTS(
      SELECT 1 FROM computer_mirror_threads WHERE owner_user_id=${owner}
        AND origin_node_id=${row.origin_node_id} AND generation=${row.generation})`;

    return Math.max(1, deleted.length);
  });
