import type { Database } from "bun:sqlite";
import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { type AdvisorConsultation, AdvisorTrigger, ItemSchema, ItemStatus, type Item } from "@canopy/contracts";
import { actionableAdvisorReview, finalAdvisorReview } from "@canopy/domain/advisor-review";
import type { Effect } from "effect";
import type { JournalError, ThreadEventInit } from "./journal.ts";
import type { ThreadEvent } from "@canopy/contracts";

interface ConsultationRow {
  thread_id: string;
  consultation_key: string;
  turn_id: string;
  item: Uint8Array;
  completed: number;
}

type Append = (threadId: string, event: ThreadEventInit) => ThreadEvent;

const encodeItem = (item: Item) => toBinary(ItemSchema, item);

function decodeAdvisorItem(bytes: Uint8Array): Item | undefined {
  try {
    return fromBinary(ItemSchema, bytes);
  } catch {
    return;
  }
}

function pendingLocalReview(review: AdvisorConsultation): boolean {
  return (
    !(finalAdvisorReview(review.trigger) && review.gatewayFollowup) &&
    actionableAdvisorReview(review.trigger, review.severity) &&
    Boolean(review.advice.trim())
  );
}

function storeCompletedReview(db: Database, row: ConsultationRow, item: Item) {
  const { thread_id: thread, turn_id: turn, consultation_key: key } = row;
  const review = item.content.case === "advisorConsultation" ? item.content.value : undefined;
  const finalReview = review && finalAdvisorReview(review.trigger);

  // Older workers consult delivery_turn without decoding severity or recognizing a final answer review.
  // The source turn already started, so recording it here also retires its superseded plan notes after a downgrade.
  if (finalReview && item.status === ItemStatus.COMPLETED)
    db.query(
      "UPDATE advisor_consultations SET delivery_turn=turn_id WHERE thread_id=? AND turn_id=? AND automatic=1 AND completed=1",
    ).run(thread, turn);

  db.query(
    "UPDATE advisor_consultations SET item=?, completed=1, delivery_turn=? WHERE thread_id=? AND consultation_key=?",
  ).run(encodeItem(item), review && pendingLocalReview(review) ? "" : turn, thread, key);
}

export function advisorJournal(
  db: Database,
  attempt: <A>(operation: string, run: () => A) => Effect.Effect<A, JournalError>,
  append: Append,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS advisor_consultations (
      thread_id TEXT NOT NULL, consultation_key TEXT NOT NULL, turn_id TEXT NOT NULL, item BLOB NOT NULL,
      completed INTEGER NOT NULL, automatic INTEGER NOT NULL, delivery_turn TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (thread_id, consultation_key)
    );
    CREATE INDEX IF NOT EXISTS advisor_pending ON advisor_consultations(completed) WHERE completed=0;
  `);

  const lookup = db.query<ConsultationRow, [string, string]>(
    "SELECT * FROM advisor_consultations WHERE thread_id=? AND consultation_key=?",
  );

  const start = db.transaction((thread: string, key: string, turn: string, input: Item) => {
    const existing = lookup.get(thread, key);

    if (existing) return { item: fromBinary(ItemSchema, existing.item) };

    const automatic =
      input.content.case === "advisorConsultation" && input.content.value.trigger !== AdvisorTrigger.REQUESTED;

    const event = append(thread, { turnId: turn, body: { case: "itemStarted", value: { item: input } } });

    db.query(
      "INSERT INTO advisor_consultations(thread_id,consultation_key,turn_id,item,completed,automatic) VALUES(?,?,?,?,0,?)",
    ).run(
      thread,
      key,
      turn,
      encodeItem(event.body.case === "itemStarted" ? (event.body.value.item ?? input) : input),
      automatic,
    );

    return { item: input, event };
  });

  const settle = (row: ConsultationRow, item: Item, usage?: ThreadEventInit) => {
    const { thread_id: thread, turn_id: turn } = row;

    const event = append(thread, { turnId: turn, body: { case: "itemCompleted", value: { item } } });
    const safe = event.body.case === "itemCompleted" ? (event.body.value.item ?? item) : item;

    storeCompletedReview(db, row, safe);

    return usage ? [event, append(thread, usage)] : [event];
  };

  const complete = db.transaction((thread: string, key: string, item: Item, usage?: ThreadEventInit) => {
    const row = lookup.get(thread, key);

    return row && !row.completed ? settle(row, item, usage) : [];
  });

  const recover = db.transaction(() => {
    for (const row of db.query<ConsultationRow, []>("SELECT * FROM advisor_consultations WHERE completed=0").all()) {
      const item = fromBinary(ItemSchema, row.item);

      if (item.content.case !== "advisorConsultation") continue;
      item.status = ItemStatus.INTERRUPTED;
      item.content.value.error = "The worker restarted before the advisor returned.";

      settle(row, item);
    }
  });

  const legacyReview = (threadId: string, itemId: string) => {
    const rows = db
      .query<Pick<ConsultationRow, "item">, [string]>(`
        SELECT item FROM advisor_consultations WHERE thread_id=? AND completed=1 AND automatic=1 ORDER BY rowid DESC`)
      .iterate(threadId);

    for (const row of rows) {
      const item = decodeAdvisorItem(row.item);

      if (
        item?.itemId !== itemId ||
        item.status !== ItemStatus.COMPLETED ||
        item.content.case !== "advisorConsultation"
      )
        continue;
      const { trigger, severity, question, advice } = item.content.value;

      if (finalAdvisorReview(trigger) && actionableAdvisorReview(trigger, severity) && advice.trim())
        return { question, advice };
    }

    return undefined;
  };

  const notes = db.transaction((threadId: string, turnId: string, matches: (item: Item) => boolean) => {
    const rows = db
      .query<ConsultationRow, [string, string]>(`
      SELECT a.* FROM advisor_consultations a WHERE a.thread_id=? AND a.turn_id<>? AND a.completed=1 AND a.automatic=1
        AND NOT EXISTS (SELECT 1 FROM started_turns s WHERE s.thread_id=a.thread_id AND s.turn_id=a.delivery_turn)
      ORDER BY a.rowid DESC`)
      .all(threadId, turnId);

    const items: Item[] = [];

    const assign = db.query(
      "UPDATE advisor_consultations SET delivery_turn=? WHERE thread_id=? AND consultation_key=?",
    );

    const reviewedTurns = new Set<string>();

    for (const row of rows) {
      const item = decodeAdvisorItem(row.item);

      if (item?.status !== ItemStatus.COMPLETED || item.content.case !== "advisorConsultation") continue;
      const { trigger } = item.content.value;
      const finalReview = finalAdvisorReview(trigger);

      if (!pendingLocalReview(item.content.value)) {
        if (finalReview) reviewedTurns.add(row.turn_id);
        assign.run(turnId, threadId, row.consultation_key);
        continue;
      }

      if (!matches(item)) continue;

      if (trigger === AdvisorTrigger.PLAN_REVIEW && reviewedTurns.has(row.turn_id)) {
        assign.run(turnId, threadId, row.consultation_key);
        continue;
      }

      if (items.length >= 2) break;

      if (finalReview) reviewedTurns.add(row.turn_id);
      assign.run(turnId, threadId, row.consultation_key);
      items.unshift(item);
    }

    return items;
  });

  return {
    startAdvisor: (...args: Parameters<typeof start>) => attempt("startAdvisor", () => start(...args)),
    completeAdvisor: (...args: Parameters<typeof complete>) => attempt("completeAdvisor", () => complete(...args)),
    recoverAdvisors: () => attempt("recoverAdvisors", recover),
    legacyAdvisorReview: (...args: Parameters<typeof legacyReview>) =>
      attempt("legacyAdvisorReview", () => legacyReview(...args)),
    advisorNotes: (...args: Parameters<typeof notes>) => attempt("advisorNotes", () => notes(...args)),
  };
}
