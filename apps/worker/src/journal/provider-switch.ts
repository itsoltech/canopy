import type { Database } from "bun:sqlite";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { transferBindings } from "./transfer-bindings.ts";
import { writeCommandReceipt } from "./commands.ts";
import type { ThreadEvent, ThreadRewindResultSchema, ThreadSpec } from "@canopy/contracts";
import type { Effect } from "effect";
import type { JournalError } from "./journal.ts";

type Attempt = <A>(op: string, fn: () => A) => Effect.Effect<A, JournalError>;

export function providerSwitchJournal(db: Database, attempt: Attempt) {
  installProviderBindings(db);

  const prepared = db.query<
    { session_id: string; resumed: number; source_seq: number; provider: number; profile_id: string },
    [string, string]
  >(
    "SELECT session_id,resumed,source_seq,provider,profile_id FROM prepared_thread_providers WHERE thread_id=? AND operation_id=?",
  );

  const latest = db.query<
    { provider: number; profile_id: string; operation_id: string; current_session: string },
    [string]
  >(
    "SELECT provider,profile_id,operation_id,current_session FROM prepared_thread_providers WHERE thread_id=? AND confirmed=1 ORDER BY rowid DESC LIMIT 1",
  );

  const first = db.query<{ source_binding: string }, [string]>(
    "SELECT source_binding FROM prepared_thread_providers WHERE thread_id=? ORDER BY rowid LIMIT 1",
  );

  const originalMatches = (threadId: string, generation: string) => {
    const row = first.get(threadId);

    return (row?.source_binding ?? "") === generation;
  };

  const pendingTransfer = db.query(
    "SELECT 1 FROM prepared_thread_providers WHERE thread_id=? AND transfer_cwd<>'' AND confirmed<1",
  );

  const cursor = db.query<{ last_seq: number }, [string]>("SELECT last_seq FROM thread_seq WHERE thread_id=?");
  const pending = db.query("SELECT 1 FROM events WHERE thread_id=? AND journal_seq<=? LIMIT 1");
  const put = db.query("INSERT INTO prepared_thread_providers VALUES (?,?,?,?,?,?,?,0,?,?,'','')");

  return {
    ...nativeCheckpoints(db, attempt),
    ...transferBindings(db, attempt),
    providerSwitchResult: (spec: ThreadSpec, operationId: string) =>
      attempt("providerSwitchResult", () => {
        const row = prepared.get(spec.threadId, operationId);

        if (row && (row.provider !== spec.provider || row.profile_id !== (spec.providerProfileId || "native")))
          throw new Error("This provider preparation ID belongs to another target.");

        return (
          row && {
            providerThreadId: row.session_id,
            resumed: Boolean(row.resumed),
            sourceJournalSeq: BigInt(row.source_seq),
          }
        );
      }),
    providerMatches: (spec: ThreadSpec) =>
      attempt("providerMatches", () => {
        db.query(`UPDATE prepared_thread_providers SET confirmed=1 WHERE confirmed=0 AND operation_id=? AND provider=? AND profile_id=? AND session_id=? AND (transfer_cwd='' OR transfer_cwd=?) AND rowid=(
        SELECT max(rowid) FROM prepared_thread_providers WHERE thread_id=?)`).run(
          spec.providerBindingId,
          spec.provider,
          spec.providerProfileId || "native",
          spec.providerThreadId,
          spec.cwd,
          spec.threadId,
        );

        if (pendingTransfer.get(spec.threadId)) return false;
        const row = latest.get(spec.threadId);

        return !row
          ? originalMatches(spec.threadId, spec.providerBindingId)
          : row.operation_id === spec.providerBindingId &&
              row.provider === spec.provider &&
              row.current_session === spec.providerThreadId &&
              row.profile_id === (spec.providerProfileId || "native");
      }),
    generationMatches: (threadId: string, generation: string, cwd: string) =>
      attempt("generationMatches", () => {
        db.query(`UPDATE prepared_thread_providers SET confirmed=1 WHERE confirmed=0 AND operation_id=? AND (transfer_cwd='' OR transfer_cwd=?) AND rowid=(
          SELECT max(rowid) FROM prepared_thread_providers WHERE thread_id=?)`).run(generation, cwd, threadId);

        if (pendingTransfer.get(threadId)) return false;
        const row = latest.get(threadId);

        return row ? row.operation_id === generation : originalMatches(threadId, generation);
      }),
    rememberRewindBinding: (
      spec: ThreadSpec,
      sourceBinding: string,
      rewind: MessageInitShape<typeof ThreadRewindResultSchema>,
    ) =>
      attempt("rememberRewindBinding", () => {
        db.transaction(() => {
          put.run(
            spec.threadId,
            spec.providerBindingId,
            spec.provider,
            spec.providerProfileId || "native",
            rewind.providerThreadId ?? "",
            0,
            0,
            sourceBinding,
            rewind.providerThreadId ?? "",
          );
          writeCommandReceipt(db, { commandId: spec.providerBindingId, ok: true, rewind });
        })();
      }),
    sourceJournalSeq: (threadId: string) =>
      attempt("sourceJournalSeq", () => BigInt(cursor.get(threadId)?.last_seq ?? 0)),
    sourceAcknowledged: (threadId: string, seq: bigint) =>
      attempt("sourceAcknowledged", () => !pending.get(threadId, seq)),
    rememberPreparedProvider: (
      spec: ThreadSpec,
      operationId: string,
      sessionId: string,
      resumed: boolean,
      sourceSeq: bigint,
      sourceBinding = "",
    ) =>
      attempt("rememberPreparedProvider", () => {
        put.run(
          spec.threadId,
          operationId,
          spec.provider,
          spec.providerProfileId || "native",
          sessionId,
          Number(resumed),
          sourceSeq,
          sourceBinding,
          sessionId,
        );
      }),
  };
}

function nativeCheckpoints(db: Database, attempt: Attempt) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS grok_session_profiles(thread_id TEXT,profile_id TEXT,session_id TEXT,checkpoint TEXT NOT NULL,PRIMARY KEY(thread_id,profile_id,session_id))",
  );

  return {
    lastNativeTurn: (threadId: string, harness: string, id: string) =>
      attempt(
        "lastNativeTurn",
        () =>
          db
            .query<{ turn_ref: string }, [string, string, string]>(
              "SELECT turn_ref FROM native_session_ends WHERE thread_id=? AND harness=? AND session_id=?",
            )
            .get(threadId, harness, id)?.turn_ref,
      ),
    rememberGrokSession: (spec: ThreadSpec, id: string, checkpoint: string) =>
      attempt("rememberGrokSession", () => {
        db.query("INSERT OR REPLACE INTO grok_session_profiles VALUES (?,?,?,?)").run(
          spec.threadId,
          spec.providerProfileId || "native",
          id,
          checkpoint,
        );
      }),
    grokSessionCheckpoint: (threadId: string, profileId: string, id: string) =>
      attempt(
        "grokSessionCheckpoint",
        () =>
          db
            .query<{ checkpoint: string }, [string, string, string]>(
              "SELECT checkpoint FROM grok_session_profiles WHERE thread_id=? AND profile_id=? AND session_id=?",
            )
            .get(threadId, profileId || "native", id)?.checkpoint,
      ),
  };
}

/** Cold empty-session replacement and post-secret rotation retain the generation and its immutable receipt. */
export function recordSessionReplacement(db: Database, threadId: string, body: ThreadEvent["body"]) {
  if (body.case !== "threadReady" || !body.value.replacesProviderThreadId) return;
  const { providerThreadId: current, replacesProviderThreadId: previous } = body.value;

  db.query(`UPDATE prepared_thread_providers SET current_session=? WHERE current_session=? AND rowid=(
    SELECT max(rowid) FROM prepared_thread_providers WHERE thread_id=? AND confirmed=1)`).run(
    current,
    previous,
    threadId,
  );
}

function installProviderBindings(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS prepared_thread_providers(
    thread_id TEXT NOT NULL, operation_id TEXT NOT NULL, provider INTEGER NOT NULL,
    profile_id TEXT NOT NULL, session_id TEXT NOT NULL, resumed INTEGER NOT NULL, source_seq INTEGER NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0,
    source_binding TEXT NOT NULL, current_session TEXT NOT NULL, transfer_cwd TEXT NOT NULL DEFAULT '', transfer_home TEXT NOT NULL DEFAULT '', PRIMARY KEY(thread_id,operation_id))`);

  db.exec(`CREATE TRIGGER IF NOT EXISTS confirm_prepared_thread_provider AFTER UPDATE OF confirmed ON prepared_thread_providers
    WHEN new.confirmed=1 AND old.confirmed=0 BEGIN DELETE FROM retry_requests WHERE thread_id=new.thread_id; END`);
}
