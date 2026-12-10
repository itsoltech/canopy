import { Effect } from "effect";
import { one } from "../store/errors.ts";
import {
  discussion,
  idsFromJson,
  invalid,
  members,
  refsFromJson,
  uuid,
  type DiscussionRow,
  type JobRow,
  type RoomRole,
  type RoomRow,
  type RoomSql,
} from "./access.ts";

export function addEntry(
  sql: RoomSql,
  r: RoomRow,
  input: {
    kind: string;
    text: string;
    id?: string;
    discussionId?: string | null | undefined;
    authorId?: string;
    workId?: string;
    quoteId?: string | undefined;
    revision?: number;
  },
) {
  const id = input.id ?? uuid();

  return Effect.gen(function* () {
    const [head] = yield* sql<{
      seq: string;
    }>`UPDATE bot_rooms SET last_seq=last_seq+1 WHERE id=${r.id} AND epoch=${r.epoch} AND NOT archived RETURNING cast(last_seq AS TEXT) AS seq`;

    if (!head) return yield* invalid("The group context closed.");

    const closed = sql`EXISTS(SELECT 1 FROM bot_room_discussions d LEFT JOIN bot_room_jobs j ON j.id=${input.workId ?? null}
      WHERE d.id=${input.discussionId ?? null} AND d.status!='collecting' AND coalesce(j.role,'')!='synthesis'
      AND ${input.kind} IN ('result','correction','workspace_report'))`;

    yield* sql`INSERT INTO bot_room_entries(id,seq,room_id,epoch,kind,text,discussion_id,author_bot_id,work_id,quote_entry_id,revision,after_collection_closed)
      VALUES(${id},${head.seq},${r.id},${r.epoch},${input.kind},${input.text},${input.discussionId ?? null},
        ${input.authorId ?? null},${input.workId ?? null},${input.quoteId ?? null},${input.revision ?? 1},${closed})`;

    return { id, seq: head.seq };
  });
}

export function linkedOwnerAnswer(sql: RoomSql, r: RoomRow, j: JobRow, entryId: string) {
  return sql<{ text: string }>`SELECT a.text FROM bot_room_entries q
    JOIN bot_room_entries a ON a.quote_entry_id=q.id AND a.room_id=q.room_id AND a.epoch=q.epoch
    WHERE q.id=${entryId} AND q.room_id=${r.id} AND q.epoch=${r.epoch}
      AND q.work_id=${j.id} AND q.kind='question_to_owner' AND q.author_bot_id=${j.bot_id}
      AND a.author_bot_id IS NULL AND a.kind='note' ORDER BY a.seq LIMIT 1`.pipe(Effect.map(([answer]) => answer));
}

export function enqueue(
  sql: RoomSql,
  r: RoomRow,
  d: DiscussionRow,
  bot: string,
  role: RoomRole,
  prompt: string,
  seq: string,
  revision = 0,
  replyBudget = 0,
) {
  return Effect.gen(function* () {
    const [member] = yield* sql<{
      id: string;
    }>`SELECT id FROM bot_room_members WHERE room_id=${r.id} AND epoch=${r.epoch} AND bot_id=${bot}`;

    if (!member) return yield* invalid("Choose a current group member.");
    const id = uuid();
    yield* sql`INSERT INTO bot_room_jobs(id,discussion_id,room_id,epoch,membership_id,bot_id,role,prompt,through_seq,snapshot_revision,reply_budget)
   VALUES(${id},${d.id},${r.id},${r.epoch},${member.id},${bot},${role},${prompt},${seq},${revision},${replyBudget})`;

    return id;
  });
}

export function sourceSet(sql: RoomSql, d: DiscussionRow) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      bot_id: string;
      entry_id: string | null;
      revision: number;
    }>`SELECT j.bot_id,j.entry_id,e.revision
   FROM bot_room_jobs j LEFT JOIN bot_room_entries e ON e.id=j.entry_id WHERE j.discussion_id=${d.id}
     AND (j.role IN ('opinion','consult','reply') OR (j.role='lead' AND NOT EXISTS
      (SELECT 1 FROM bot_room_jobs c WHERE c.discussion_id=j.discussion_id AND c.role='consult'))) ORDER BY j.rowid`;

    const reports = yield* sql<{
      id: string;
      revision: number;
    }>`SELECT e.id,e.revision FROM bot_room_thread_delegations t JOIN bot_room_entries e ON e.id=t.report_entry_id WHERE t.discussion_id=${d.id} AND t.settled=1`;

    return {
      sources: [
        ...rows.flatMap((row) => (row.entry_id ? [{ entryId: row.entry_id, revision: row.revision }] : [])),
        ...reports.map((report) => ({ entryId: report.id, revision: report.revision })),
      ],
      missing: rows.filter((row) => !row.entry_id).map((row) => row.bot_id),
    };
  });
}

export function savedSnapshot(sql: RoomSql, id: string, revision: number) {
  return sql<{
    sources: string;
    missing: string;
  }>`SELECT sources,missing FROM bot_room_snapshots WHERE discussion_id=${id} AND revision=${revision}`.pipe(
    Effect.flatMap((rows) => one(rows, "Group snapshot")),
    Effect.map((row) => ({ sources: refsFromJson(row.sources), missing: idsFromJson(row.missing) })),
  );
}

function freeze(sql: RoomSql, d: DiscussionRow) {
  return Effect.gen(function* () {
    const snapshot = yield* sourceSet(sql, d);
    const rev = d.snapshot_revision + 1;
    yield* sql`INSERT INTO bot_room_snapshots(discussion_id,revision,sources,missing)
     VALUES(${d.id},${rev},${JSON.stringify(snapshot.sources)},${JSON.stringify(snapshot.missing)})`;
    yield* sql`UPDATE bot_room_discussions SET snapshot_revision=${rev} WHERE id=${d.id}`;

    return { ...snapshot, rev };
  });
}

export function requestSynthesis(sql: RoomSql, r: RoomRow, d: DiscussionRow, lead: string, revision: number) {
  return Effect.gen(function* () {
    const [question] = yield* sql<{
      seq: string;
      text: string;
    }>`SELECT CAST(seq AS TEXT) AS seq,text FROM bot_room_entries WHERE id=${d.id}`;

    if (!question) return yield* invalid("The discussion has no source question.");
    yield* enqueue(sql, r, d, lead, "synthesis", question.text, question.seq, revision);
    yield* sql`UPDATE bot_room_discussions SET status='synthesizing',lead_bot_id=${lead} WHERE id=${d.id}`;
  });
}

export function closeCollection(sql: RoomSql, r: RoomRow, d: DiscussionRow) {
  return Effect.gen(function* () {
    if (d.status !== "collecting") return;
    yield* sql`UPDATE bot_room_jobs SET status='expired',detail='Collection closed before this assignment started.'
    WHERE discussion_id=${d.id} AND (status='queued' OR (status='running' AND NOT EXISTS(SELECT 1 FROM bot_room_harness_runs h JOIN worker_commands c ON c.id=h.command_id WHERE h.job_id=bot_room_jobs.id AND c.status!='pending')))`;
    const snapshot = yield* freeze(sql, d);

    const consultants =
      d.mode === "consultation" &&
      (yield* sql`SELECT 1 FROM bot_room_jobs WHERE discussion_id=${d.id} AND role='consult' LIMIT 1`).length > 0;

    const hasOpinion =
      (yield* sql`SELECT 1 FROM bot_room_jobs WHERE discussion_id=${d.id} AND role!='synthesis' AND entry_id IS NOT NULL LIMIT 1`)
        .length > 0;

    if (hasOpinion && d.lead_bot_id && (d.mode === "synthesis" || consultants)) {
      yield* requestSynthesis(sql, r, d, d.lead_bot_id, snapshot.rev);
    } else {
      const status = snapshot.sources.length && !snapshot.missing.length ? "completed" : "partial";
      yield* sql`UPDATE bot_room_discussions SET status=${status} WHERE id=${d.id}`;
    }
  });
}

export function maybeClose(sql: RoomSql, r: RoomRow, id: string, now: number) {
  return Effect.gen(function* () {
    const d = yield* discussion(sql, r, id);

    if (d.status !== "collecting") return;

    if (
      d.deadline_ms > now &&
      (yield* sql`SELECT 1 FROM bot_room_jobs WHERE discussion_id=${id}
     AND status IN ('queued','running','checking') UNION ALL SELECT 1 FROM bot_room_thread_delegations WHERE discussion_id=${id} AND NOT settled LIMIT 1`)
        .length
    )
      return;
    yield* closeCollection(sql, r, d);
  });
}

export function rerunSynthesis(sql: RoomSql, r: RoomRow, d: DiscussionRow, bot: string | undefined, refresh: boolean) {
  return Effect.gen(function* () {
    const lead = bot?.toLowerCase() || d.lead_bot_id;

    if (
      !d.snapshot_revision ||
      d.status === "stopped" ||
      d.mode === "opinions" ||
      !lead ||
      !(yield* members(sql, r)).some((m) => m.bot_id === lead)
    )
      return yield* invalid("Choose a group lead for a closed collection.");
    const current = yield* savedSnapshot(sql, d.id, d.snapshot_revision);
    let rev = d.snapshot_revision;

    if (refresh) {
      const latest = yield* sourceSet(sql, d);

      if (!latest.sources.length || JSON.stringify(latest) === JSON.stringify(current))
        return yield* invalid("There are no new opinions to synthesize.");
      rev = (yield* freeze(sql, d)).rev;
    } else if (!current.sources.length) return yield* invalid("No opinions were available in this snapshot.");

    const opinion =
      yield* sql`SELECT 1 FROM bot_room_snapshots s,json_each(s.sources) ref JOIN bot_room_entries e ON e.id=ref.value->>'entryId'
     WHERE s.discussion_id=${d.id} AND s.revision=${rev} AND e.kind IN ('result','correction') LIMIT 1`;

    if (!opinion.length) return yield* invalid("This snapshot has no opinions to synthesize.");

    const live =
      yield* sql`SELECT id FROM bot_room_jobs WHERE discussion_id=${d.id} AND role='synthesis' AND status IN ('running','queued','checking')`;

    if (live.length) return yield* invalid("A synthesis is still in progress.");

    const done = yield* sql`SELECT id FROM bot_room_jobs WHERE discussion_id=${d.id} AND role='synthesis'
    AND snapshot_revision=${rev} AND bot_id=${lead} AND status='completed'`;

    if (done.length) return yield* invalid("This lead already completed the synthesis.");
    yield* requestSynthesis(sql, r, d, lead, rev);
  });
}

export function stopDiscussion(sql: RoomSql, r: RoomRow, id: string, reason: string) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_room_discussions SET status='stopped' WHERE id=${id} AND room_id=${r.id} AND epoch=${r.epoch}`;
    yield* sql`UPDATE bot_room_jobs SET status='cancelled',detail=${reason} WHERE discussion_id=${id}
    AND room_id=${r.id} AND status IN ('queued','running','checking')`;
  });
}
