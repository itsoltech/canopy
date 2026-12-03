import type { Database } from "bun:sqlite";
import { Provider, type ThreadTransferSession } from "@canopy/contracts";
import type { Effect } from "effect";
import type { JournalError } from "./journal.ts";

/** Partial adoptions fence admissions. Only a fully staged family can confirm its new generation. */
export function transferBindings(
  db: Database,
  attempt: <A>(op: string, fn: () => A) => Effect.Effect<A, JournalError>,
) {
  const insert = db.query(`INSERT INTO prepared_thread_providers
    (thread_id,operation_id,provider,profile_id,session_id,resumed,source_seq,confirmed,source_binding,current_session,transfer_cwd)
    VALUES(?,?,?,?,?,1,0,-1,'',?,?)`);

  const requireAvailable = (threadId: string) => {
    if (db.query("SELECT 1 FROM storage_cleanup WHERE thread_id=?").get(threadId))
      throw new Error("A thread in this move was permanently purged.");
  };

  const existing = db.query("SELECT 1 FROM prepared_thread_providers WHERE thread_id=? LIMIT 1");

  const busy = db.query(
    "SELECT 1 FROM prepared_thread_providers WHERE thread_id=? AND transfer_cwd<>'' AND confirmed<1 LIMIT 1",
  );

  // A previous visit's native files remain on this worker. Only turns completed on the new visit prove native reuse.
  db.exec(`CREATE TRIGGER IF NOT EXISTS confirm_transferred_provider AFTER UPDATE OF confirmed ON prepared_thread_providers
    WHEN new.transfer_cwd<>'' AND new.confirmed=1 AND old.confirmed=0 BEGIN
      DELETE FROM native_session_ends WHERE thread_id=new.thread_id;
      DELETE FROM grok_session_profiles WHERE thread_id=new.thread_id;
      INSERT OR REPLACE INTO claude_native_homes SELECT new.thread_id,new.session_id,new.transfer_home
        WHERE new.provider=${Provider.CLAUDE} AND new.transfer_home<>'';
      INSERT OR REPLACE INTO claude_session_history SELECT new.thread_id,new.session_id,1 WHERE new.provider=${Provider.CLAUDE};
    END`);

  db.exec(`CREATE TRIGGER IF NOT EXISTS clear_transferred_provider_state AFTER UPDATE OF confirmed ON prepared_thread_providers
    WHEN new.transfer_cwd<>'' AND new.confirmed=1 AND old.confirmed=0 BEGIN
      DELETE FROM provider_state WHERE thread_id=new.thread_id AND clear_on_transfer=1;
    END`);

  return {
    stageTransferBindings: (token: string, cwd: string, sessions: readonly ThreadTransferSession[]) =>
      attempt("stageTransferBindings", () => {
        db.transaction(() => {
          for (const session of sessions) {
            requireAvailable(session.threadId);

            if (!session.providerBindingId && !existing.get(session.threadId)) continue;

            if (!cwd || session.providerBindingId !== token || busy.get(session.threadId))
              throw new Error("The incoming session does not match the target transfer binding.");
            const provider = session.provider === "claude" ? Provider.CLAUDE : Provider.CODEX;
            insert.run(
              session.threadId,
              token,
              provider,
              session.profileId || "native",
              session.providerThreadId,
              session.providerThreadId,
              cwd,
            );
          }
        })();
      }),
    verifyTransferBindings: (token: string, adopted: readonly { thread: string; session: string; home: string }[]) =>
      attempt("verifyTransferBindings", () => {
        const verify = db.query(
          "UPDATE prepared_thread_providers SET transfer_home=?,confirmed=0 WHERE operation_id=? AND thread_id=? AND session_id=? AND transfer_cwd<>'' AND confirmed=-1",
        );

        db.transaction(() => {
          for (const record of adopted) {
            requireAvailable(record.thread);
            verify.run(record.home, token, record.thread, record.session);
          }

          if (db.query("SELECT 1 FROM prepared_thread_providers WHERE operation_id=? AND confirmed=-1").get(token))
            throw new Error("Some target sessions have not been adopted.");
        })();
      }),
    committedTransferBinding: (token: string) =>
      attempt("committedTransferBinding", () =>
        Boolean(
          db
            .query(
              "SELECT 1 FROM prepared_thread_providers WHERE operation_id=? AND transfer_cwd<>'' AND confirmed=1 LIMIT 1",
            )
            .get(token),
        ),
      ),
    cancelTransferBindings: (token: string) =>
      attempt("cancelTransferBindings", () => {
        db.query("DELETE FROM prepared_thread_providers WHERE operation_id=? AND transfer_cwd<>'' AND confirmed<1").run(
          token,
        );
      }),
  };
}
