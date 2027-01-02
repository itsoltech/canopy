import { rowLock, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { jsonRows, wallTime } from "../sql-values.ts";
import { create } from "@bufbuild/protobuf";
import { EmptySchema } from "@bufbuild/protobuf/wkt";
import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { SettingsConflict } from "../store/settings.ts";
import { uuid } from "./model.ts";
import { noteReviewChanges } from "./note-review-ui.ts";
import { saveNote } from "./mutations.ts";

const SUGGESTION_LIMIT = 50;
const EVIDENCE_LIMIT = 5;
const RULE_LIMIT = 240;

function currentEvidence(sql: SqlClient.SqlClient, owner: string, habitId?: string) {
  // Start with the small set of cited messages. Joining the inputs view directly can make
  // SQLite pair every visible thread with every message by the owner on each overview check.
  return sql`
    SELECT h.id AS habit_id,t.id AS thread_id,t.title,e.message_id,e.family_id,e.created_at
    FROM memory_habit_evidence e JOIN memory_habits h ON h.id=e.habit_id AND h.owner_user_id=${owner}
    JOIN threads t ON t.id=e.thread_id AND t.project_id=h.project_id AND t.owner_user_id=h.owner_user_id
    WHERE ${habitId ? sql`e.habit_id=${habitId}` : sql`h.state IN ('pending','suspended')`}
      AND t.deleted_at IS NULL AND t.moved_to IS NULL AND t.memory_audience=''
      AND e.created_at>=${secondsFromNow(sql, -5184000)}
      AND EXISTS (SELECT 1 FROM memory_reflection_inputs i
        WHERE i.message_id=e.message_id AND i.thread_id=e.thread_id AND i.author_user_id=t.owner_user_id)`;
}

interface SuggestionRow {
  id: string;
  revision: number;
  projectId: string;
  projectName: string;
  rule: string;
  evidenceCount: number;
  evidence: { threadId: string; title: string; messageId: string }[];
  suspended: boolean;
  noteRevision: number;
}

/** The overview feed compares progress and open suggestions without retaining note or habit text. */
export const memoryReviewFingerprint = (owner: string) =>
  SqlClient.SqlClient.use((sql) =>
    Effect.gen(function* () {
      const habits = yield* suggestionsFor(sql, owner);
      const notes = yield* noteReviewChanges(sql, owner);

      return JSON.stringify({ habits: habits.map(({ id, revision }) => `${id}:${revision}`).sort(), notes });
    }),
  ).pipe(queryFamily("overview.feeds"), queryRpc);

export function suggestionsFor(sql: SqlClient.SqlClient, owner: string) {
  const entries = isSqlite(sql)
    ? sql`json_group_array(json_object('threadId',thread_id,'title',title,'messageId',message_id) ORDER BY position)`
    : sql`jsonb_agg(jsonb_build_object('threadId',thread_id,'title',title,'messageId',message_id) ORDER BY position)`;

  return sql<SuggestionRow>`
    WITH authorized AS MATERIALIZED (${currentEvidence(sql, owner)}), latest AS (
      SELECT *,row_number() OVER (PARTITION BY habit_id,thread_id ORDER BY created_at DESC,message_id DESC) AS which
      FROM authorized
    ), ranked AS (
      SELECT *,row_number() OVER (PARTITION BY habit_id ORDER BY created_at DESC,message_id DESC) AS position
      FROM latest WHERE which=1
    ), evidence AS (
      SELECT habit_id,CAST(count(*) AS integer) AS count,${entries} FILTER (WHERE position<=${EVIDENCE_LIMIT}) AS entries
      FROM ranked GROUP BY habit_id
    ), families AS (
      SELECT habit_id,count(DISTINCT family_id) AS count FROM authorized GROUP BY habit_id
    )
    SELECT h.id,h.revision,h.project_id AS "projectId",p.name AS "projectName",
      CASE WHEN h.state='suspended' THEN n.body ELSE h.rule END AS rule,
      coalesce(e.count,0) AS "evidenceCount",coalesce(e.entries,'[]') AS evidence,h.state='suspended' AS suspended,
      coalesce(n.revision,0) AS "noteRevision"
    FROM memory_habits h JOIN projects p ON p.id=h.project_id AND p.owner_user_id=h.owner_user_id
    LEFT JOIN agent_memory_notes n ON n.id=h.note_id AND n.owner_user_id=h.owner_user_id
      AND n.scope_key='project:' || CAST(h.project_id AS text)
    LEFT JOIN evidence e ON e.habit_id=h.id LEFT JOIN families f ON f.habit_id=h.id
    WHERE h.owner_user_id=${owner} AND p.kind='project' AND p.archived_at IS NULL AND NOT p.config_deleted
      AND ((h.state='pending' AND e.count>=3 AND f.count>=2) OR (h.state='suspended' AND n.id IS NOT NULL))
    ORDER BY h.updated_at DESC,h.id DESC LIMIT ${SUGGESTION_LIMIT}`.pipe(
    Effect.map(jsonRows(sql, "evidence")),
    Effect.map((rows) => rows.map((row) => ({ ...row, suspended: Boolean(row.suspended) }))),
  );
}

interface LinkedNote {
  id: string;
  title: string;
  body: string;
  revision: number;
}

function linkedNotes(sql: SqlClient.SqlClient, owner: string, habitId: string) {
  // Take the note lock first, as deleting a note locks the linked habit to clear its foreign key.
  return sql<LinkedNote>`SELECT n.id,n.title,n.body,n.revision FROM agent_memory_notes n
    JOIN memory_habits h ON h.note_id=n.id AND h.owner_user_id=n.owner_user_id
    WHERE h.id=${habitId} AND h.owner_user_id=${owner} AND h.state='suspended'
      AND n.scope_key='project:' || CAST(h.project_id AS text)
    ${rowLock(sql, sql`FOR UPDATE OF n`)}`;
}

function approveHabit(
  sql: SqlClient.SqlClient,
  owner: string,
  habit: { id: string; project_id: string; rule: string },
  input: ui.ResolveMemoryHabitRequest,
  linked: LinkedNote | undefined,
) {
  return Effect.gen(function* () {
    if (linked) {
      if (linked.revision !== input.expectedNoteRevision)
        return yield* Effect.fail(new SettingsConflict("This habit’s note changed. Reload it and try again."));
    } else {
      const evidence = currentEvidence(sql, owner, habit.id);

      const eligible = yield* sql`SELECT count(*) FROM (${evidence}) live
        HAVING count(DISTINCT thread_id)>=3 AND count(DISTINCT family_id)>=2`;

      if (!eligible.length)
        return yield* Effect.fail(new SettingsConflict("This suggestion changed. Reload it and try again."));
    }

    const text = input.rule || linked?.body || habit.rule;

    if (linked && text === linked.body) return { rule: linked.body, noteId: linked.id };
    const rule = text.trim().replace(/\s+/gu, " ");

    if (!rule || rule.length > RULE_LIMIT || rule.includes("\0"))
      return yield* Effect.fail(new Invalid(`Use a rule of 1–${RULE_LIMIT} characters.`));

    const title = linked?.title ?? (rule.length <= 160 ? rule : `${Array.from(rule).slice(0, 79).join("").trimEnd()}…`);

    const note = yield* saveNote(
      sql,
      owner,
      { kind: "project", projectId: habit.project_id },
      { title, body: rule },
      linked ? { id: linked.id, expectedRevision: linked.revision } : {},
    );

    return { rule, noteId: note.id };
  });
}

export function resolveHabit(sql: SqlClient.SqlClient, owner: string, input: ui.ResolveMemoryHabitRequest) {
  const id = uuid(input.habitId);

  if (!input.expectedRevision) throw new Invalid("Provide the current suggestion revision.");

  return sql.withTransaction(
    Effect.gen(function* () {
      const [note] = yield* linkedNotes(sql, owner, id);

      const [habit] = yield* sql<{
        id: string;
        project_id: string;
        rule: string;
        revision: number;
        state: string;
        note_id: string | null;
      }>`
        SELECT h.id,h.project_id,h.rule,h.revision,h.state,h.note_id FROM memory_habits h
        JOIN projects p ON p.id=h.project_id AND p.owner_user_id=h.owner_user_id
        WHERE h.id=${id} AND h.owner_user_id=${owner} AND p.kind='project' AND p.archived_at IS NULL
          AND NOT p.config_deleted
        ${rowLock(sql, sql`FOR UPDATE OF h FOR SHARE OF p`)}`;

      if (!habit) return yield* Effect.fail(new NotFound("Habit suggestion not found."));
      const suspended = habit.state === "suspended";
      const linked = suspended && note?.id === habit.note_id ? note : undefined;

      if (
        (!suspended && habit.state !== "pending") ||
        (suspended && !linked) ||
        habit.revision !== input.expectedRevision
      )
        return yield* Effect.fail(new SettingsConflict("This suggestion changed. Reload it and try again."));

      const { rule, noteId } = input.approve
        ? yield* approveHabit(sql, owner, habit, input, linked)
        : { rule: habit.rule, noteId: habit.note_id };

      yield* sql`UPDATE memory_habits SET rule=${rule},state=${input.approve ? "approved" : "rejected"},
        note_id=${noteId},revision=revision+1,updated_at=${wallTime(sql)}
        WHERE id=${id} AND owner_user_id=${owner}`;

      return create(EmptySchema);
    }),
  );
}
