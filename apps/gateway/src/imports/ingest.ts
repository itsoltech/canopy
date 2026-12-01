import { isSqlite, databaseNow } from "../store/storage-sql.ts";
import { timestampText, timestampParam } from "../sql-values.ts";
import type { ImportPage, ImportedTurn } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { applyItem, insertEvent } from "../store/ingest-events.ts";
import { modelChangeEvent } from "../store/turn-model-change.ts";
import { pathStyle, scratchCwd } from "../store/paths.ts";
import { bindImportFiles, type ImportedFiles } from "./attachments.ts";
import { importProvider } from "./candidates.ts";
import { importTransaction } from "./locks.ts";
import type { ItemRow } from "./store.ts";
import { fenceItem } from "./transitions.ts";

/**
 * Writing an imported thread (docs/import.md, "Zapis"): the thread is created once per item with the source's times
 * and placement, in the same transaction as its import mark and the item's link to it; then each page is one
 * transaction: its turns (trigger import, the source's times), their item events through the timeline's own reducer,
 * the thread's last_seq and the item's cursor. A page read again (retry, restart) carries the same turn and event
 * ids: nothing is duplicated. A stored turn read again (the last turn, when turns the CLI added are imported) gets
 * only the events it did not have, and its end.
 */

const at = (value: ImportedTurn["startedAt"]) => (value ? timestampText(value) : null);

/** The item's thread, created with its import mark and link in one transaction (the item is locked). */
export const ensureThread = (sql: SqlClient.SqlClient, item: ItemRow, startedAt: Date | null) =>
  importTransaction(sql, { items: [item.id] }, (locks) =>
    Effect.gen(function* () {
      yield* fenceItem(locks, item.id);
      const threadId = locks.items.get(item.id)?.thread_id;

      if (threadId) return threadId;

      return yield* createThread(sql, item, startedAt);
    }),
  );

const createThread = (sql: SqlClient.SqlClient, item: ItemRow, startedAt: Date | null) =>
  Effect.gen(function* () {
    const id = Bun.randomUUIDv7();
    const title = item.title || "Imported thread";
    const provider = importProvider(item.agent_cli, item.target.sourceAgent);
    const snooze = item.target.snoozedUntil ?? null;
    let cwd = item.target.cwd;

    if (!cwd) {
      // T3 histories placed outside projects and CLI transcripts without a directory use private scratch.
      const [scratch] = yield* sql<{
        root_path: string;
        os: string;
      }>`SELECT pw.root_path,w.os FROM project_workspaces pw
        JOIN projects p ON p.id=pw.project_id JOIN workers w ON w.id=pw.worker_id
        WHERE pw.id=${item.target.workspaceId} AND p.kind='scratch' AND p.owner_user_id=${item.owner_user_id}
          AND w.id=${item.worker_id}`;

      if (!scratch) return yield* Effect.fail(new Error("The worker's scratch workspace is unavailable."));
      cwd = scratchCwd(scratch.root_path, id, pathStyle(scratch.os, scratch.root_path));
    }

    yield* sql`
      INSERT INTO threads (worktree_id, id, project_id, owner_user_id, kind, root_thread_id, depth, runtime, provider, worker_id,
                           workspace_id, cwd, settings, status, title, title_source, created_at, imported_acp_agent, snoozed, snoozed_until)
      VALUES (${item.target.worktreeId ?? null}, ${id}, ${item.target.projectId}, ${item.owner_user_id}, 'main', ${id}, 0, 'worker',
              ${provider}, ${item.worker_id}, ${item.target.workspaceId}, ${cwd},
              ${JSON.stringify({ permissionMode: "ASK", model: item.target.sourceModel })}, 'idle', ${title.slice(0, 200)},
              ${item.title ? "user" : "provisional"}, coalesce(${timestampParam(sql, item.target.sourceCreatedAt ?? startedAt)}, ${databaseNow(sql)}),
              ${provider === "acp" ? item.agent_cli : null}, coalesce(${timestampParam(sql, snooze)} > ${databaseNow(sql)}, false),
              CASE WHEN ${timestampParam(sql, snooze)} > ${databaseNow(sql)} THEN ${timestampParam(sql, snooze)} END)`;
    yield* sql`
      INSERT INTO thread_imports (thread_id, owner_user_id, item_id, agent_cli, native_id, mode, source_cli_version, source_agent, source_branch)
      VALUES (${id}, ${item.owner_user_id}, ${item.id}, ${item.agent_cli}, ${item.native_id},
              ${item.target.mode}, ${item.target.cliVersion ?? ""}, ${item.target.sourceAgent || null}, ${item.target.sourceBranch || null})`;
    yield* sql`UPDATE import_items SET thread_id = ${id}, status = 'importing', updated_at = ${databaseNow(sql)} WHERE id = ${item.id}`;

    return id;
  });

function turnEnd(turn: ImportedTurn) {
  switch (turn.status) {
    case "failed":
      return { status: "failed", error: turn.error || "The CLI recorded an error", source: "harness", interrupt: null };
    case "interrupted":
      return { status: "interrupted", error: null, source: null, interrupt: "user" };
    default:
      return { status: "completed", error: null, source: null, interrupt: null };
  }
}

export const ingestPage = (
  sql: SqlClient.SqlClient,
  item: ItemRow,
  threadId: string,
  page: ImportPage,
  files?: ImportedFiles,
) =>
  importTransaction(sql, { items: [item.id], threads: [threadId] }, (locks) =>
    Effect.gen(function* () {
      // A cancelled or undone run writes nothing more, even for a page that was on its way.
      yield* fenceItem(locks, item.id);

      const locked = yield* sql<{ last_seq: string; ordinal: number }>`
        SELECT CAST(t.last_seq AS text) AS last_seq, coalesce((SELECT max(ordinal) FROM turns WHERE thread_id = t.id), 0) AS ordinal
          FROM threads t WHERE t.id = ${threadId}`;

      if (!locks.threads.has(threadId) || !locked[0])
        return yield* Effect.fail(new Error("the imported thread is gone"));
      let seq = BigInt(locked[0].last_seq);
      let ordinal = Number(locked[0].ordinal);
      let added = 0;

      for (const turn of page.turns) {
        if (turn.events.some(modelChangeEvent))
          return yield* Effect.fail(new Error("The import page contains a reserved model change item."));
        const end = turnEnd(turn);

        const inserted = yield* sql<{ id: string }>`
          INSERT INTO turns (id, thread_id, ordinal, status, trigger, input, model, provider_turn_ref, error, error_source,
                             interrupt_source, queued_at, started_at, completed_at, first_seq, last_seq)
          VALUES (${turn.turnId}, ${threadId}, ${ordinal + 1}, ${end.status}, 'import',
                  ${JSON.stringify({ text: turn.prompt })}, ${turn.model}, ${turn.providerTurnRef || null},
                  ${end.error}, ${end.source}, ${end.interrupt},
                  coalesce(${timestampParam(sql, at(turn.startedAt))}, ${databaseNow(sql)}), ${timestampParam(sql, at(turn.startedAt))},
                  coalesce(${timestampParam(sql, at(turn.completedAt))}, ${timestampParam(sql, at(turn.startedAt))}),
                  ${seq + 1n}, ${seq + BigInt(turn.events.length)})
          ON CONFLICT (id) DO NOTHING RETURNING id`;

        if (inserted.length === 0) {
          seq = yield* reconcileTurn(sql, threadId, seq, turn);
          continue;
        }

        ordinal += 1;
        added += 1;

        const attachments = files?.get(turn.turnId);

        const events = attachments
          ? yield* bindImportFiles(sql, turn, threadId, item.owner_user_id, attachments)
          : turn.events;

        for (const event of events) {
          seq += 1n;
          yield* insertEvent(sql, threadId, seq, event, "worker");
          yield* applyItem(sql, threadId, seq, event);
        }
      }

      // The thread started when its CLI session did (the sidebar sorts it into the past, not to the top).
      yield* sql`UPDATE threads SET last_seq = ${seq}, updated_at = ${databaseNow(sql)},
                        created_at = coalesce(${timestampParam(sql, item.target.sourceCreatedAt ?? null)},
                          (SELECT coalesce(min(started_at), threads.created_at) FROM turns WHERE thread_id = ${threadId} AND started_at<threads.created_at))
                  WHERE id = ${threadId}`;

      if (page.title)
        yield* sql`UPDATE threads SET title = ${page.title.slice(0, 200)}, title_source = 'user'
                    WHERE id = ${threadId} AND title_source = 'provisional'`;
      yield* sql`
        UPDATE import_items SET cursor = ${page.nextCursor}, bytes_done = ${page.bytesRead}, turns = turns + ${added},
               warnings = ${
                 isSqlite(sql)
                   ? sql`(SELECT json_group_array(value) FROM (
                 SELECT value FROM json_each(warnings) UNION SELECT value FROM json_each(${JSON.stringify(page.warnings)})
               ))`
                   : sql`(SELECT coalesce(jsonb_agg(DISTINCT w), '[]'::jsonb)
                 FROM jsonb_array_elements_text(warnings || ${JSON.stringify(page.warnings)}::jsonb) w)`
               },
               updated_at = ${databaseNow(sql)}
         WHERE id = ${item.id}`;
      // Imported history is not news: the owner has seen it.
      yield* sql`
        INSERT INTO thread_reads (user_id, thread_id, seen_seq) VALUES (${item.owner_user_id}, ${threadId}, ${seq})
        ON CONFLICT (user_id, thread_id) DO UPDATE SET seen_seq = CASE WHEN thread_reads.seen_seq > excluded.seen_seq THEN thread_reads.seen_seq ELSE excluded.seen_seq END`;

      return added;
    }),
  );

/**
 * A stored turn read again: the events it does not have yet (steps that changed since, new steps) are added at the
 * end of the thread, and the turn takes the end the source records now (its outcome, error and provider ref), also
 * when no step changed. Only the thread's last imported turn is read again, so the timeline stays in order.
 */
const reconcileTurn = (sql: SqlClient.SqlClient, threadId: string, from: bigint, turn: ImportedTurn) =>
  Effect.gen(function* () {
    const known = new Set(
      (yield* sql<{ event_id: string }>`
          SELECT event_id FROM thread_events WHERE thread_id = ${threadId} AND turn_id = ${turn.turnId}`).map(
        (r) => r.event_id,
      ),
    );

    const fresh = turn.events.filter(
      (e) => !known.has(e.eventId) && e.body.case !== "turnStarted" && e.body.case !== "turnFinished",
    );

    let seq = from;

    for (const event of fresh) {
      seq += 1n;
      yield* insertEvent(sql, threadId, seq, event, "worker");
      yield* applyItem(sql, threadId, seq, event);
    }

    const end = turnEnd(turn);
    yield* sql`
      UPDATE turns SET status = ${end.status}, error = ${end.error}, error_source = ${end.source},
             interrupt_source = ${end.interrupt}, provider_turn_ref = ${turn.providerTurnRef || null},
             model = coalesce(nullif(${turn.model}, ''), model),
             last_seq = coalesce(CAST(${fresh.length > 0 ? seq : null} AS bigint), last_seq),
             completed_at = coalesce(${timestampParam(sql, at(turn.completedAt))}, completed_at)
       WHERE id = ${turn.turnId} AND thread_id = ${threadId} AND trigger = 'import'`;

    return seq;
  });
