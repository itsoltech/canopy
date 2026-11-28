import type { Database } from "bun:sqlite";
import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandResultSchema } from "@canopy/contracts";
import { Effect } from "effect";
import type { JournalError } from "./journal.ts";

export function commandTracking(
  db: Database,
  attempt: <A>(operation: string, run: () => A) => Effect.Effect<A, JournalError>,
) {
  const select = db.query<{ result: Uint8Array }, { id: string }>(
    "SELECT result FROM processed_commands WHERE command_id = $id",
  );

  const purge = db.query("DELETE FROM processed_commands WHERE processed_at < $before");

  db.exec(`CREATE TABLE IF NOT EXISTS native_goal_resets (
    thread_id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, goal_id TEXT NOT NULL)`);

  return {
    goalResetPrepared: (threadId: string, bindingId: string, goalId: string) =>
      attempt("goalResetPrepared", () =>
        Boolean(
          db
            .query("SELECT 1 FROM native_goal_resets WHERE thread_id=? AND binding_id=? AND goal_id=?")
            .get(threadId, bindingId, goalId),
        ),
      ),
    prepareGoalReset: (threadId: string, bindingId: string, goalId: string) =>
      attempt("prepareGoalReset", () => {
        db.query("INSERT OR REPLACE INTO native_goal_resets VALUES(?,?,?)").run(threadId, bindingId, goalId);
      }),
    rememberCommand: Effect.fn("Journal.rememberCommand")((result: MessageInitShape<typeof CommandResultSchema>) =>
      attempt("rememberCommand", () => {
        writeCommandReceipt(db, result);
      }),
    ),
    commandResult: Effect.fn("Journal.commandResult")((commandId: string) =>
      attempt("commandResult", () => {
        const row = select.get({ id: commandId });

        return row ? fromBinary(CommandResultSchema, row.result) : undefined;
      }),
    ),
    purgeCommands: Effect.fn("Journal.purgeCommands")((maxAgeMs: number) =>
      attempt("purgeCommands", () => purge.run({ before: Date.now() - maxAgeMs }).changes),
    ),
  };
}

export function writeCommandReceipt(db: Database, result: MessageInitShape<typeof CommandResultSchema>) {
  const upsert = db.query(
    `INSERT INTO processed_commands (command_id, result, processed_at) VALUES ($id, $result, $at)
     ON CONFLICT (command_id) DO UPDATE SET result = excluded.result, processed_at = excluded.processed_at`,
  );

  const message = create(CommandResultSchema, result);
  upsert.run({ id: message.commandId, result: toBinary(CommandResultSchema, message), at: Date.now() });
}
