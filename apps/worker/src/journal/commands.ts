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
    thread_id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, goal_id TEXT NOT NULL, command_ids TEXT)`);

  const columns = db.query<{ name: string }, []>("PRAGMA table_info(native_goal_resets)").all();

  if (!columns.some((column) => column.name === "command_ids"))
    db.exec("ALTER TABLE native_goal_resets ADD COLUMN command_ids TEXT");

  return {
    goalResetCommand: (threadId: string, bindingId: string, goalId: string, commandId: string) =>
      attempt("goalResetCommand", () =>
        db
          .query<{ seen: number | null }, [string, string, string, string]>(
            `SELECT CASE WHEN command_ids IS NOT NULL THEN EXISTS (SELECT 1 FROM json_each(command_ids) WHERE value=?) END AS seen
             FROM native_goal_resets WHERE thread_id=? AND binding_id=? AND goal_id=?`,
          )
          .get(commandId, threadId, bindingId, goalId),
      ),
    prepareGoalReset: (threadId: string, bindingId: string, goalId: string, commandId: string) =>
      attempt("prepareGoalReset", () => {
        db.query(
          `INSERT INTO native_goal_resets (thread_id,binding_id,goal_id,command_ids) VALUES(?,?,?,json_array(?))
           ON CONFLICT(thread_id) DO UPDATE SET binding_id=excluded.binding_id,goal_id=excluded.goal_id,
             command_ids=CASE WHEN binding_id=excluded.binding_id AND goal_id=excluded.goal_id
               THEN json_insert(coalesce(command_ids,'[]'),'$[#]',json_extract(excluded.command_ids,'$[0]')) ELSE excluded.command_ids END`,
        ).run(threadId, bindingId, goalId, commandId);
      }),
    // A crash after this insert leaves an unknown outcome. Replays return the receipt without starting the provider.
    claimFinishGeneration: (commandId: string) =>
      attempt("claimFinishGeneration", () => {
        const marker = create(CommandResultSchema, { commandId, errorCode: "FINISH_CHECK_INTERRUPTED" });

        return (
          db
            .query(
              "INSERT INTO processed_commands(command_id,result,processed_at) VALUES (?,?,?) ON CONFLICT DO NOTHING",
            )
            .run(commandId, toBinary(CommandResultSchema, marker), Date.now()).changes === 1
        );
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
