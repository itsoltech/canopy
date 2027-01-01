import type { Database } from "bun:sqlite";
import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus, TurnOrigin, TurnOutcome, type ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import type { JournalError, OpenTurn, ThreadEventInit, TurnHarness } from "./journal.ts";
import { projectSecretHistory } from "./project-secret-history.ts";

interface HarnessRow {
  harness: TurnHarness["harness"];
  transcript: string;
  session_id: string;
  start_offset: number;
  provider_turn: string;
}

function turnHarness(row: HarnessRow): TurnHarness {
  return {
    harness: row.harness,
    transcript: row.transcript,
    sessionId: row.session_id,
    offset: row.start_offset,
    providerTurn: row.provider_turn,
  };
}

function prepareServiceInvocation(db: Database, serviceInvocation: string) {
  const columns = db.query<{ name: string }, []>("PRAGMA table_info(open_turns)").all();

  if (!columns.some((column) => column.name === "service_invocation"))
    db.exec("ALTER TABLE open_turns ADD COLUMN service_invocation TEXT NOT NULL DEFAULT ''");

  // A supervisor update can replace the worker without ending the service. Even if this recovery itself
  // crashes, a later service failure must never be attributed to that earlier process's turns.
  if (serviceInvocation)
    db.query("UPDATE open_turns SET service_invocation = '' WHERE service_invocation = ?").run(serviceInvocation);
}

function harnessWriter(db: Database) {
  const upsertHarness = db.query(
    `INSERT INTO turn_harness (thread_id, turn_id, harness, transcript, session_id, start_offset, provider_turn)
     VALUES ($thread, $turn, $harness, $transcript, $session, $offset, $provider_turn)
     ON CONFLICT (thread_id, turn_id) DO UPDATE SET harness = excluded.harness, transcript = excluded.transcript,
       session_id = excluded.session_id, start_offset = min(turn_harness.start_offset, excluded.start_offset),
       provider_turn = CASE WHEN excluded.provider_turn <> '' THEN excluded.provider_turn ELSE turn_harness.provider_turn END`,
  );

  return function saveHarness(threadId: string, turnId: string, harness: TurnHarness) {
    upsertHarness.run({
      thread: threadId,
      turn: turnId,
      harness: harness.harness,
      transcript: harness.transcript,
      session: harness.sessionId,
      offset: harness.offset,
      provider_turn: harness.providerTurn,
    });
  };
}

function voiceTurnEvents(turnId: string, text: string, overlapping: boolean): ThreadEventInit[] {
  const events: ThreadEventInit[] = [];

  // Gateway supersedes a running turn on turnStarted. An overlapping input can
  // finish directly from queued, leaving the delegated work and its tools alone.
  if (!overlapping) events.push({ turnId, body: { case: "turnStarted", value: { origin: TurnOrigin.COMMAND } } });

  const item = {
    itemId: Bun.randomUUIDv7(),
    status: ItemStatus.COMPLETED,
    content: { case: "userMessage" as const, value: { text, clientId: turnId } },
  };

  events.push({ turnId, body: { case: "itemCompleted", value: { item } } });
  events.push({ turnId, body: { case: "turnFinished", value: { outcome: TurnOutcome.COMPLETED } } });

  return events;
}

export function turnTracking(
  db: Database,
  attempt: <A>(operation: string, run: () => A) => Effect.Effect<A, JournalError>,
  serviceInvocation: string,
) {
  prepareServiceInvocation(db, serviceInvocation);
  const projectSecrets = projectSecretHistory(db, attempt);

  const insertTurn = db.query(
    "INSERT OR IGNORE INTO open_turns (thread_id, turn_id, service_invocation) VALUES ($thread, $turn, $invocation)",
  );

  const insertStarted = db.query("INSERT OR IGNORE INTO started_turns (thread_id, turn_id) VALUES ($thread, $turn)");
  const selectStarted = db.query("SELECT 1 FROM started_turns WHERE thread_id = $thread AND turn_id = $turn");
  const active = db.query("SELECT 1 FROM open_turns WHERE thread_id = ? LIMIT 1");

  // The shell can start the current turn before its session opens. Only settled admissions prove prior use.
  const settled = db.query(`SELECT 1 FROM started_turns AS s WHERE s.thread_id=?
    AND NOT EXISTS (SELECT 1 FROM open_turns AS o WHERE o.thread_id=s.thread_id AND o.turn_id=s.turn_id) LIMIT 1`);

  const deleteTurn = db.query("DELETE FROM open_turns WHERE thread_id = $thread AND turn_id = $turn");

  const selectTurns = db.query<{ thread_id: string; turn_id: string; service_invocation: string }, []>(
    "SELECT thread_id, turn_id, service_invocation FROM open_turns ORDER BY rowid",
  );

  const upsertItem = db.query(
    `INSERT INTO turn_items (thread_id, turn_id, item_id, item, done)
     SELECT $thread, $turn, $item_id, $item, $done WHERE EXISTS (SELECT 1 FROM open_turns WHERE thread_id = $thread AND turn_id = $turn)
     ON CONFLICT (thread_id, item_id) DO UPDATE SET item = excluded.item, done = max(turn_items.done, excluded.done)`,
  );

  const deleteItems = db.query("DELETE FROM turn_items WHERE thread_id = $thread AND turn_id = $turn");
  db.exec(`CREATE TABLE IF NOT EXISTS native_session_ends (
    thread_id TEXT NOT NULL,harness TEXT NOT NULL,session_id TEXT NOT NULL,turn_ref TEXT NOT NULL,
    PRIMARY KEY(thread_id,harness,session_id))`);

  const finishSession = db.query(`INSERT OR REPLACE INTO native_session_ends
    SELECT thread_id,harness,session_id,? FROM turn_harness WHERE thread_id=? AND turn_id=?`);

  const deleteHarness = db.query("DELETE FROM turn_harness WHERE thread_id = $thread AND turn_id = $turn");

  const insertInterrupt = db.query(
    "INSERT OR IGNORE INTO turn_interrupts (thread_id, turn_id) VALUES ($thread, $turn)",
  );

  const deleteInterrupt = db.query("DELETE FROM turn_interrupts WHERE thread_id = $thread AND turn_id = $turn");

  const selectInterrupt = db.query<{ n: number }, { thread: string; turn: string }>(
    "SELECT count(*) AS n FROM turn_interrupts WHERE thread_id = $thread AND turn_id = $turn",
  );

  const trackTurn = (threadId: string, turnId: string, body: ThreadEvent["body"]) => {
    if (!turnId) return;

    if (body.case === "turnStarted") {
      insertTurn.run({ thread: threadId, turn: turnId, invocation: serviceInvocation });
      insertStarted.run({ thread: threadId, turn: turnId });
    }

    if (body.case === "turnFinished") {
      finishSession.run(body.value.providerTurnRef, threadId, turnId);
      deleteTurn.run({ thread: threadId, turn: turnId });
      deleteItems.run({ thread: threadId, turn: turnId });
      deleteHarness.run({ thread: threadId, turn: turnId });
      deleteInterrupt.run({ thread: threadId, turn: turnId });
    }

    if (body.case === "itemStarted" || body.case === "itemCompleted") {
      const item = body.value.item;

      if (!item?.itemId || item.content.case === "backgroundTask") return;
      // A started event never reopens a finished item (like the gateway's reducer).
      const done = body.case === "itemCompleted" && item.status !== ItemStatus.IN_PROGRESS ? 1 : 0;
      upsertItem.run({ thread: threadId, turn: turnId, item_id: item.itemId, item: toBinary(ItemSchema, item), done });
    }
  };

  const selectHarness = db.query<HarnessRow, { thread: string; turn: string }>(
    "SELECT harness, transcript, session_id, start_offset, provider_turn FROM turn_harness WHERE thread_id = $thread AND turn_id = $turn",
  );

  const selectItems = db.query<{ item: Uint8Array; done: number }, { thread: string; turn: string }>(
    "SELECT item, done FROM turn_items WHERE thread_id = $thread AND turn_id = $turn ORDER BY rowid",
  );

  const saveHarness = harnessWriter(db);

  // The RPC can be the last frame before a process restart. Record the admission before
  // releasing buffered notifications, without inventing a turnStarted event.
  const admit = db.transaction((thread: string, turn: string, harness?: TurnHarness) => {
    if (!insertStarted.run({ thread, turn }).changes) return;
    insertTurn.run({ thread, turn, invocation: serviceInvocation });

    if (harness) saveHarness(thread, turn, harness);
  });

  // appendText has no native turn or userMessage echo. Commit the receipt and complete
  // lifecycle together, including the case where a delegation started during the RPC.
  const voiceInput = db.transaction(
    (
      threadId: string,
      turnId: string,
      text: string,
      append: (threadId: string, event: ThreadEventInit) => ThreadEvent,
    ) => {
      const key = { thread: threadId, turn: turnId };

      if (selectInterrupt.get(key)?.n || !insertStarted.run(key).changes) return [];

      return voiceTurnEvents(turnId, text, !!active.get(threadId)).map((event) => append(threadId, event));
    },
  );

  return {
    trackTurn,
    voiceInput,
    ...projectSecrets,
    wasInterrupted: (threadId: string, turnId: string) =>
      attempt("wasInterrupted", () => (selectInterrupt.get({ thread: threadId, turn: turnId })?.n ?? 0) > 0),
    hasSettledTurn: (threadId: string) => attempt("hasSettledTurn", () => Boolean(settled.get(threadId))),
    hasStartedTurn: (threadId: string, turnId: string) =>
      attempt("hasStartedTurn", () => selectStarted.get({ thread: threadId, turn: turnId }) !== null),
    openTurns: Effect.fn("Journal.openTurns")(() =>
      attempt("openTurns", () =>
        selectTurns.all().map((r): OpenTurn => {
          const key = { thread: r.thread_id, turn: r.turn_id };
          const h = selectHarness.get(key);

          return {
            threadId: r.thread_id,
            turnId: r.turn_id,
            ...(r.service_invocation && { serviceInvocation: r.service_invocation }),
            ...(projectSecrets.isProjectSecretTurn(r.thread_id, r.turn_id) && { projectSecret: true }),
            ...(h && { harness: turnHarness(h) }),
            items: selectItems.all(key).map((i) => ({ item: fromBinary(ItemSchema, i.item), done: i.done === 1 })),
            interruptRequested: (selectInterrupt.get(key)?.n ?? 0) > 0,
          };
        }),
      ),
    ),
    noteInterrupt: Effect.fn("Journal.noteInterrupt")((threadId: string, turnId: string) =>
      attempt("noteInterrupt", () => {
        insertInterrupt.run({ thread: threadId, turn: turnId });
      }),
    ),
    admitTurn: (threadId: string, turnId: string, harness?: TurnHarness) =>
      attempt("admitTurn", () => admit(threadId, turnId, harness)),
    noteHarness: Effect.fn("Journal.noteHarness")((threadId: string, turnId: string, harness: TurnHarness) =>
      attempt("noteHarness", () => saveHarness(threadId, turnId, harness)),
    ),
  };
}
