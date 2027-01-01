import { create } from "@bufbuild/protobuf";
import { EmptySchema } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { messageTimestamp } from "../sql-values.ts";
import { Invalid } from "../store/errors.ts";
import { SettingsConflict } from "../store/settings.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { checkedDraft, noteFromRow, type NoteRow, uuid } from "./model.ts";
import { editNote, removeNote } from "./mutations.ts";
import { historyMessages } from "./note-review-history.ts";
import { labelsFor, uiNote } from "./ui.ts";

interface Progress {
  state: string;
  enabled: boolean;
  last_run_at: Date | null;
  next_run_at: Date | null;
  total: number;
  checked: number;
  skipped: number;
  failed: number;
}

function progress(sql: SqlClient.SqlClient, owner: string) {
  return sql<Progress>`SELECT state,enabled,last_run_at,next_run_at,total,checked,skipped,failed
    FROM memory_note_reviews WHERE owner_user_id=${owner}`;
}

interface Suggestion {
  id: string;
  note_id: string;
  note_revision: number;
  action: string;
  reason: string;
  proposed_body: string;
  evidence_id: string | null;
  evidence_revision: number | null;
  history_turn_id: string | null;
  history_hash: string | null;
  quote_start: number | null;
  quote_length: number | null;
}

function page(sql: SqlClient.SqlClient, owner: string, after: string, id?: string) {
  return sql<Suggestion>`SELECT s.* FROM memory_note_suggestions s
    JOIN agent_memory_notes n ON n.id=s.note_id AND n.owner_user_id=s.owner_user_id AND n.scope_key=s.scope_key
    LEFT JOIN agent_memory_notes e ON e.id=s.evidence_id AND e.owner_user_id=s.owner_user_id AND e.scope_key=s.scope_key
    WHERE s.owner_user_id=${owner} AND NOT s.dismissed AND n.revision=s.note_revision
      AND (s.evidence_id IS NULL OR e.revision=s.evidence_revision)
      ${id ? sql`AND s.id=${id}` : sql`AND s.id>${after}`}
    ORDER BY s.id LIMIT 50`;
}

function pending(sql: SqlClient.SqlClient, owner: string, id?: string) {
  return Effect.gen(function* () {
    const live = [];
    let after = "";

    // A changed or inaccessible message must not displace a valid suggestion on the next page.
    while (live.length < 50) {
      const rows = yield* page(sql, owner, after, id);
      const refs = rows.filter((row) => row.history_turn_id);
      const messages = refs.length ? yield* historyMessages(sql, owner, refs) : [];
      const byHash = new Map(messages.map((m) => [m.hash, m]));

      for (const row of rows) {
        const message = row.history_hash ? byHash.get(row.history_hash) : undefined;

        if (row.history_turn_id && !message) continue;
        const start = row.quote_start ?? 0;

        const threadEvidence = message
          ? create(ui.MemoryThreadEvidenceSchema, {
              threadId: message.thread_id,
              turnId: message.turn_id,
              itemId: message.item_id,
              title: message.title,
              author: message.author,
              archived: Boolean(message.archived),
              occurredAt: messageTimestamp(message.at),
              excerpt: message.text.slice(start, start + (row.quote_length ?? 0)),
            })
          : undefined;

        live.push({ ...row, threadEvidence });
      }

      const last = rows.at(-1);

      if (id || !last || rows.length < 50) break;
      after = last.id;
    }

    return live.slice(0, 50);
  });
}

export function noteReviewChanges(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return undefined;
    const [review] = yield* progress(sql, owner);

    if (!review) return undefined;

    const rows = yield* pending(sql, owner);

    return { review, ids: rows.map((row) => [row.id, row.threadEvidence?.archived]) };
  });
}

export function noteReviewSnapshot(sql: SqlClient.SqlClient, owner: string) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return {};
    const [review] = yield* progress(sql, owner);

    const noteReview = create(
      ui.MemoryNoteReviewSchema,
      review
        ? {
            state: review.state,
            total: review.total,
            checked: review.checked,
            skipped: review.skipped,
            failed: review.failed,
            ...(review.last_run_at && { lastRunAt: messageTimestamp(review.last_run_at) }),
            ...(review.enabled && review.next_run_at && { nextRunAt: messageTimestamp(review.next_run_at) }),
          }
        : {},
    );

    const rows = yield* pending(sql, owner);

    if (!rows.length) return { noteReview };

    const ids = rows.flatMap((row) => (row.evidence_id ? [row.note_id, row.evidence_id] : [row.note_id]));

    const inputs =
      yield* sql<NoteRow>`SELECT * FROM agent_memory_notes WHERE owner_user_id=${owner} AND id IN (${uuidSet(sql, ids)})`;

    const notes = new Map(inputs.map((row) => [row.id, noteFromRow(row)]));

    const labels = yield* labelsFor(
      sql,
      owner,
      [...notes.values()].map((n) => n.scope),
    );

    const noteSuggestions = rows.flatMap((row) => {
      const note = notes.get(row.note_id);
      const evidence = row.evidence_id ? notes.get(row.evidence_id) : undefined;

      if (note?.revision !== row.note_revision || (row.evidence_id && evidence?.revision !== row.evidence_revision))
        return [];

      return [
        create(ui.MemoryNoteSuggestionSchema, {
          id: row.id,
          note: uiNote(note, labels),
          action: row.action,
          reason: row.reason,
          proposedBody: row.proposed_body,
          threadEvidence: row.threadEvidence,
          ...(evidence && { evidence: uiNote(evidence, labels) }),
        }),
      ];
    });

    return { noteReview, noteSuggestions };
  });
}

export function resolveNoteSuggestion(
  sql: SqlClient.SqlClient,
  owner: string,
  request: ui.ResolveMemoryNoteSuggestionRequest,
) {
  const id = uuid(request.suggestionId);

  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql)) return yield* Effect.fail(new Invalid("Update the gateway to review notes."));
      const stale = new SettingsConflict("This suggestion changed. Reload the suggestions and try again.");
      const [suggestion] = yield* pending(sql, owner, id);

      if (!suggestion || suggestion.note_revision !== request.expectedNoteRevision) return yield* Effect.fail(stale);

      if (!request.approve) {
        yield* sql`UPDATE memory_note_suggestions SET dismissed=1,reason='',proposed_body='' WHERE owner_user_id=${owner} AND id=${id}`;
      } else if (suggestion.action === "delete") {
        if (!request.confirmDelete || request.body)
          return yield* Effect.fail(new Invalid("Confirm deletion of this note."));
        yield* removeNote(sql, owner, suggestion.note_id, suggestion.note_revision);
      } else {
        if (request.confirmDelete) return yield* Effect.fail(new Invalid("Review this note before saving."));

        const [note] = yield* sql<{
          title: string;
        }>`SELECT title FROM agent_memory_notes WHERE owner_user_id=${owner} AND id=${suggestion.note_id}`;

        if (!note) return yield* Effect.fail(stale);
        const draft = checkedDraft({ title: note.title, body: request.body });
        yield* editNote(sql, owner, suggestion.note_id, draft, suggestion.note_revision);
      }

      return create(EmptySchema);
    }),
  );
}
