import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { runDatabase } from "../database-runner.ts";
import { canonicalTime } from "../sql-values.ts";
import { ownerModule } from "../store/module-access.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { noteFromRow, type NoteRow } from "./model.ts";
import { currentHistory, historyMessages } from "./note-review-history.ts";
import { reviewBatch, reviewProposals, type ReviewBatch, type ReviewProposal } from "./note-review-prompt.ts";
import { reflectionGenerate, textGenerationTarget } from "./reflection-generation.ts";
import type { ReflectionSettings } from "./reflection-source.ts";

interface Schedule extends Pick<
  ReflectionSettings,
  "owner_user_id" | "revision" | "interval_minutes" | "provider" | "profile_id" | "model" | "effort"
> {
  state: string;
  thread_history: boolean;
  last_run_at: Date;
  cursor_scope: string;
  cursor_id: string;
}

function schedule(sql: SqlClient.SqlClient, owner: string, now: Date) {
  return sql<Schedule>`SELECT r.*,s.revision,s.provider,s.profile_id,s.model,s.effort,s.interval_minutes
    FROM memory_note_reviews r JOIN memory_reflection_settings s USING(owner_user_id)
    WHERE r.owner_user_id=${owner} AND r.enabled AND (r.next_run_at IS NULL OR r.next_run_at<=${now})
    AND NOT EXISTS (SELECT 1 FROM memory_note_review_runs WHERE owner_user_id=${owner} AND lease_until>${now})`;
}

function accessible(sql: SqlClient.SqlClient, owner: string) {
  return sql`CASE WHEN scope_key LIKE 'bot:%' OR scope_key LIKE 'conversation:%'
    THEN ${ownerModule(sql, owner, "bots")} ELSE ${ownerModule(sql, owner, "threads")} END`;
}

function complete(sql: SqlClient.SqlClient, owner: string, now: Date) {
  return sql`UPDATE memory_note_reviews SET
    state=CASE WHEN total=0 THEN 'empty' ELSE 'completed' END,
    skipped=max(skipped,total-checked-failed),
    next_run_at=canopy_timestamp_add(${now},60000*(SELECT interval_minutes FROM memory_reflection_settings WHERE owner_user_id=${owner}))
    WHERE owner_user_id=${owner}`;
}

// Stable keyset traversal is independent of the UI filters, search relevance and page size.
// New or changed notes after the start of this pass are picked up in the next pass.
function prepare(sql: SqlClient.SqlClient, owner: string, now: Date) {
  if (!isSqlite(sql)) return Effect.succeed(undefined);

  return sql.withTransaction(
    Effect.gen(function* () {
      let [settings] = yield* schedule(sql, owner, now);

      if (!settings) return undefined;

      const [expired] = yield* sql<{ size: number }>`UPDATE memory_note_review_runs SET lease_until=NULL
      WHERE owner_user_id=${owner} AND lease_until<=${now} RETURNING size`;

      if (expired)
        yield* sql`UPDATE memory_note_reviews SET failed=failed+${expired.size} WHERE owner_user_id=${owner}`;

      if (settings.state !== "running" && settings.state !== "unavailable") {
        yield* sql`UPDATE memory_note_reviews SET state='running',cursor_scope='',cursor_id='',last_run_at=${now},next_run_at=NULL,
        total=(SELECT count(*) FROM agent_memory_notes WHERE owner_user_id=${owner} AND updated_at<=${now}),
        checked=0,skipped=0,failed=0 WHERE owner_user_id=${owner}`;
        settings = { ...settings, state: "running", cursor_scope: "", cursor_id: "", last_run_at: now };
      }

      const rows = yield* sql<NoteRow>`SELECT * FROM agent_memory_notes WHERE owner_user_id=${owner}
      AND (scope_key,id)>(${settings.cursor_scope},${settings.cursor_id}) AND updated_at<=${settings.last_run_at}
      AND ${accessible(sql, owner)}
      ORDER BY scope_key,id LIMIT 7`;

      const first = rows[0];

      if (!first) {
        yield* complete(sql, owner, now);

        return undefined;
      }

      const candidates = rows.filter((row) => row.scope_key === first.scope_key).map(noteFromRow);

      return { settings, candidates, scope: first.scope_key, remaining: rows.length };
    }),
  );
}

type Attempt = NonNullable<Effect.Success<ReturnType<typeof prepare>>> & { batch: ReviewBatch; lastId: string };

type Generated = Awaited<ReturnType<typeof reflectionGenerate>>;

function current(sql: SqlClient.SqlClient, run: Attempt, id: string, now: Date) {
  const { settings, scope, batch } = run;
  const owner = settings.owner_user_id;

  return Effect.gen(function* () {
    const [live] = yield* sql`SELECT 1 FROM memory_note_review_runs a JOIN memory_note_reviews r USING(owner_user_id)
      JOIN memory_reflection_settings s USING(owner_user_id)
      WHERE a.owner_user_id=${owner} AND a.id=${id} AND a.lease_until>${now} AND r.enabled AND s.revision=${settings.revision}`;

    if (!live) return false;
    const inputs = [...batch.notes.values()];

    const rows = yield* sql<{
      id: string;
      revision: number;
    }>`SELECT id,revision FROM agent_memory_notes WHERE owner_user_id=${owner}
      AND scope_key=${scope} AND ${accessible(sql, owner)} AND id IN (${uuidSet(
        sql,
        inputs.map((n) => n.id),
      )})`;

    if (!inputs.every((note) => rows.some((row) => row.id === note.id && row.revision === note.revision))) return false;

    return yield* currentHistory(
      sql,
      owner,
      [...batch.history.values()].map((item) => item.message),
    );
  });
}

function postpone(sql: SqlClient.SqlClient, owner: string, now: Date) {
  return sql`UPDATE memory_note_reviews SET state='unavailable',next_run_at=${new Date(+now + 900_000)} WHERE owner_user_id=${owner}`;
}

function reserve(sql: SqlClient.SqlClient, run: Attempt, available: boolean, now: Date) {
  const { settings, batch } = run;
  const owner = settings.owner_user_id;

  return sql.withTransaction(
    Effect.gen(function* () {
      const [row] = yield* schedule(sql, owner, now);

      if (
        !row ||
        row.revision !== settings.revision ||
        row.cursor_id !== settings.cursor_id ||
        canonicalTime(row.last_run_at) !== canonicalTime(settings.last_run_at)
      )
        return undefined;
      const size = batch.targets.size;

      if (size && !available) {
        yield* postpone(sql, owner, now);

        return undefined;
      }

      yield* sql`UPDATE memory_note_reviews SET state='running',next_run_at=NULL,cursor_scope=${run.scope},cursor_id=${run.lastId},
      skipped=skipped+${batch.consumed - size} WHERE owner_user_id=${owner}`;

      if (!size) {
        if (batch.consumed === run.remaining) yield* complete(sql, owner, now);

        return undefined;
      }

      const id = Bun.randomUUIDv7();
      yield* sql`INSERT INTO memory_note_review_runs(id,owner_user_id,created_at,lease_until,size)
      VALUES(${id},${owner},${now},${new Date(+now + 120_000)},${size})`;

      return id;
    }),
  );
}

// A source can disappear or change in place without advancing the timestamp.
// Such a suggestion is already hidden and must not block a replacement for the same note.
function pruneStaleHistory(sql: SqlClient.SqlClient, owner: string, batch: ReviewBatch) {
  const targets = [...batch.notes].flatMap(([key, note]) => (batch.targets.has(key) ? [note.id] : []));

  return Effect.gen(function* () {
    const refs = yield* sql<{
      id: string;
      note_id: string;
      history_turn_id: string;
      history_hash: string;
    }>`SELECT id,note_id,history_turn_id,history_hash FROM memory_note_suggestions
      WHERE owner_user_id=${owner} AND NOT dismissed AND history_turn_id IS NOT NULL AND note_id IN (${uuidSet(sql, targets)})`;

    if (!refs.length) return;
    const messages = yield* historyMessages(sql, owner, refs);
    const live = new Set(messages.map((message) => message.hash));
    const stale = refs.flatMap((row) => (live.has(row.history_hash) ? [] : [row.id]));

    if (stale.length)
      yield* sql`DELETE FROM memory_note_suggestions WHERE owner_user_id=${owner} AND id IN (${uuidSet(sql, stale)})`;
  });
}

function suggest(sql: SqlClient.SqlClient, run: Attempt, proposal: ReviewProposal) {
  const { note, action, evidence, reason, body, message, quote } = proposal;
  const owner = run.settings.owner_user_id;
  const time = message ? Date.parse(message.at) : (evidence?.updatedAt.getTime() ?? null);

  // Keep the ID stable across recurring checks unless a newer source supersedes the pending suggestion.
  // A new ID prevents a stale dialog from approving the replacement.
  return sql`INSERT INTO memory_note_suggestions AS pending(id,owner_user_id,scope_key,note_id,note_revision,evidence_id,evidence_revision,action,reason,proposed_body,
      evidence_ms,history_turn_id,history_hash,quote_start,quote_length)
    SELECT ${Bun.randomUUIDv7()},${owner},${run.scope},${note.id},${note.revision},${evidence?.id ?? null},${evidence?.revision ?? null},${action},${reason},${body},
      ${time},${message?.turn_id ?? null},${message?.hash ?? null},${message && quote ? message.text.indexOf(quote) : null},${quote?.length ?? null}
    WHERE NOT EXISTS (SELECT 1 FROM memory_note_suggestions WHERE owner_user_id=${owner} AND note_id=${note.id}
      AND dismissed AND action=${action} AND evidence_id IS ${evidence?.id ?? null} AND history_hash IS ${message?.hash ?? null})
    ON CONFLICT(note_id) WHERE NOT dismissed DO UPDATE SET
      id=excluded.id,evidence_id=excluded.evidence_id,evidence_revision=excluded.evidence_revision,
      action=excluded.action,reason=excluded.reason,proposed_body=excluded.proposed_body,
      evidence_ms=excluded.evidence_ms,history_turn_id=excluded.history_turn_id,history_hash=excluded.history_hash,
      quote_start=excluded.quote_start,quote_length=excluded.quote_length
    WHERE excluded.evidence_ms IS NOT NULL AND (pending.evidence_ms IS NULL OR excluded.evidence_ms>pending.evidence_ms)`;
}

function finish(sql: SqlClient.SqlClient, run: Attempt, id: string, result: Generated, now: Date) {
  const { settings, batch } = run;
  const owner = settings.owner_user_id;
  const size = batch.targets.size;
  const proposals = result.state === "completed" ? reviewProposals(result.text, batch) : undefined;

  return sql.withTransaction(
    Effect.gen(function* () {
      if (result.state === "unsent") {
        const [cancelled] =
          yield* sql`DELETE FROM memory_note_review_runs WHERE id=${id} AND owner_user_id=${owner} AND lease_until IS NOT NULL RETURNING id`;

        if (cancelled) {
          yield* sql`UPDATE memory_note_reviews SET cursor_id=${settings.cursor_id},cursor_scope=${settings.cursor_scope},
          skipped=skipped-${batch.consumed - size} WHERE owner_user_id=${owner}`;
          yield* postpone(sql, owner, now);
        }

        return;
      }

      const valid = yield* current(sql, run, id, now);

      const [lease] = yield* sql`UPDATE memory_note_review_runs SET lease_until=NULL
      WHERE id=${id} AND owner_user_id=${owner} AND lease_until IS NOT NULL RETURNING id`;

      if (!lease) return;

      if (valid && proposals) {
        if (settings.thread_history) yield* pruneStaleHistory(sql, owner, batch);

        for (const proposal of proposals) yield* suggest(sql, run, proposal);
        yield* sql`UPDATE memory_note_reviews SET checked=checked+${size} WHERE owner_user_id=${owner}`;
      } else {
        yield* sql`UPDATE memory_note_reviews SET failed=failed+${size} WHERE owner_user_id=${owner}`;
      }

      if (batch.consumed === run.remaining) yield* complete(sql, owner, now);
    }),
  );
}

export async function tickNoteReview(core: GatewayCore, now: Date) {
  const { runtime, userId, relocation } = core[coreState].options;

  if (relocation?.draining) return;
  const start = performance.now();
  const time = () => new Date(+now + performance.now() - start);

  const plan = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => prepare(sql, userId, now)),
  );

  if (!plan) return;
  const batch = await reviewBatch(runtime, userId, plan.candidates, now, plan.settings.thread_history);
  const last = plan.candidates[batch.consumed - 1];

  if (!last || relocation?.draining) return;
  const run = { ...plan, batch, lastId: last.id };
  const target = batch.targets.size ? await textGenerationTarget(core, plan.settings) : undefined;

  const id = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => reserve(sql, run, !!target?.connection.isOpen, time())),
  );

  if (id && target) {
    const result = await reflectionGenerate(core, target, run.settings, id, batch.prompt, (sql) =>
      current(sql, run, id, time()),
    );

    await runDatabase(
      runtime,
      SqlClient.SqlClient.use((sql) => finish(sql, run, id, result, time())),
    );
  }

  core.feeds.habitsChanged();
}
