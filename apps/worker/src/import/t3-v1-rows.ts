import type { T3Database } from "./t3-database.ts";
import { bounded, columns, MAX_ROWS, type T3Row } from "./t3-rows.ts";

interface LegacyRow {
  id: string;
  type: string;
  runId: string | null;
  messageId: string | null;
  text: string | null;
  body: string | null;
  attachmentsJson: string | null;
  status: string | null;
  created: string;
  updated: string;
}

const MESSAGES = "projection_thread_messages";
const ACTIVITIES = "projection_thread_activities";
const PLANS = "projection_thread_proposed_plans";
const TURNS = "projection_turns";

function* records(source: T3Database, thread: string) {
  const fields = columns(source, MESSAGES);
  const turns = source.tables.has(TURNS);

  const sql = `SELECT m.message_id AS id,m.role || '_message' AS type,
    ${fields.has("turn_id") ? "m.turn_id" : "NULL"} AS runId,
    m.message_id AS messageId,${bounded("m.text")} AS text,'{}' AS body,
    ${fields.has("attachments_json") ? `CASE WHEN m.role IN ('user','assistant') THEN CASE WHEN length(CAST(m.attachments_json AS BLOB))>1048576 THEN '{}' ELSE m.attachments_json END END` : "NULL"} AS attachmentsJson,
    CASE WHEN m.is_streaming THEN 'running' ELSE 'completed' END AS status,m.created_at AS created,m.updated_at AS updated
    FROM ${MESSAGES} m WHERE m.thread_id=? AND m.role IN ('user','assistant','reasoning','system') ORDER BY m.created_at,m.message_id`;

  const queries = [sql];

  if (source.tables.has(ACTIVITIES)) {
    const sequence = columns(source, ACTIVITIES).has("sequence") ? "sequence," : "";
    queries.push(`SELECT activity_id AS id,'activity:' || kind AS type,turn_id AS runId,NULL AS messageId,
      ${bounded("summary")} AS text,${bounded("payload_json")} AS body,NULL AS attachmentsJson,tone AS status,created_at AS created,created_at AS updated
      FROM ${ACTIVITIES} WHERE thread_id=? ORDER BY created_at,${sequence}activity_id`);
  }

  if (source.tables.has(PLANS))
    queries.push(`SELECT plan_id AS id,'proposed_plan' AS type,turn_id AS runId,NULL AS messageId,
    ${bounded("plan_markdown")} AS text,'{}' AS body,NULL AS attachmentsJson,'completed' AS status,created_at AS created,updated_at AS updated
    FROM ${PLANS} WHERE thread_id=? ORDER BY created_at,plan_id`);

  if (turns)
    queries.push(`SELECT CAST(row_id AS TEXT) AS id,'checkpoint' AS type,turn_id AS runId,NULL AS messageId,'' AS text,
    CASE WHEN length(CAST(checkpoint_files_json AS BLOB))<=16777216 THEN json_object('files',json(checkpoint_files_json)) END AS body,
    NULL AS attachmentsJson,checkpoint_status AS status,coalesce(completed_at,started_at,requested_at) AS created,
    coalesce(completed_at,started_at,requested_at) AS updated FROM ${TURNS}
    WHERE thread_id=? AND checkpoint_ref IS NOT NULL ORDER BY created,row_id`);

  // Each projection is already ordered. Merge their heads without buffering or sorting full tool outputs.
  const iterators = queries.map((query) => source.db.query<LegacyRow, [string]>(query).iterate(thread));

  try {
    const heads = iterators.map((rows) => rows.next());

    while (true) {
      let earliest = -1;

      for (const [index, head] of heads.entries()) {
        if (!head.done && (earliest < 0 || head.value.created < heads[earliest]!.value.created)) earliest = index;
      }

      if (earliest < 0) return;
      yield heads[earliest]!.value;
      heads[earliest] = iterators[earliest]!.next();
    }
  } finally {
    for (const rows of iterators) rows.return?.();
  }
}

interface LegacyTurn {
  id: string | null;
  prompt: string | null;
  reply: string | null;
  runStatus: string;
  runStarted: string;
  runEnded: string | null;
}

function legacyTurns(source: T3Database, thread: string) {
  const byId = new Map<string, LegacyTurn>();
  const byMessage = new Map<string, LegacyTurn>();

  if (source.tables.has(TURNS)) {
    const sql = `SELECT turn_id AS id,pending_message_id AS prompt,assistant_message_id AS reply,state AS runStatus,
      coalesce(started_at,requested_at) AS runStarted,completed_at AS runEnded FROM ${TURNS} WHERE thread_id=? LIMIT ${MAX_ROWS + 1}`;

    let count = 0;

    for (const turn of source.db.query<LegacyTurn, [string]>(sql).iterate(thread)) {
      if (++count > MAX_ROWS) throw new Error("too many T3 turns");

      if (turn.id) byId.set(turn.id, turn);

      if (turn.prompt) byMessage.set(turn.prompt, turn);

      if (turn.reply) byMessage.set(turn.reply, turn);
    }
  }

  return { byId, byMessage };
}

export function* v1Rows(source: T3Database, thread: string): Generator<T3Row> {
  const turns = legacyTurns(source, thread);

  for (const row of records(source, thread)) {
    const meta = row.runId ? turns.byId.get(row.runId) : row.messageId ? turns.byMessage.get(row.messageId) : undefined;
    const runId = row.runId ?? meta?.id ?? null;
    yield {
      ...row,
      sourceThreadId: thread,
      parent: null,
      runId,
      providerTurn: runId,
      model: null,
      runStatus: meta?.runStatus ?? null,
      runStarted: meta?.runStarted ?? null,
      runEnded: meta?.runEnded ?? null,
    };
  }
}
