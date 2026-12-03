import { canonicalTime } from "../sql-values.ts";
import { toBinary } from "@bufbuild/protobuf";
import { CommandSchema, type Command, type CommandResult } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { deliveredCheckoutCommand, lockBranchAdmission } from "./archived-branch.ts";
import { Invalid } from "./errors.ts";
import { databaseNow, isSqlite, rowLock, textSet, uuidSet } from "./storage-sql.ts";

const placement = Schema.Struct({
  owner: Schema.String,
  paths: Schema.Array(Schema.String),
  workspace: Schema.optional(Schema.Struct({ id: Schema.String, worktreeId: Schema.String, rootPath: Schema.String })),
});

type Placement = typeof placement.Type;

export const checkoutBusy = "A Git operation is in progress in this checkout. Wait for it to finish.";

const active = (sql: SqlClient.SqlClient) =>
  sql`c.kind IN ('switchThreadBranch','pullThreadOrigin') AND ${deliveredCheckoutCommand(sql)}`;

export function checkoutReserved(sql: SqlClient.SqlClient, worker: Statement.Fragment, path: Statement.Fragment) {
  return sql`EXISTS (SELECT 1 FROM worker_commands c WHERE c.worker_id=${worker} AND ${active(sql)} AND
    ${isSqlite(sql) ? sql`EXISTS (SELECT 1 FROM json_each(c.result,'$.paths') WHERE value=${path})` : sql`(c.result->'paths') ? ${path}`})`;
}

export function checkCheckoutAvailable(sql: SqlClient.SqlClient, worker: string, path: string) {
  return Effect.gen(function* () {
    const busy = yield* sql`SELECT 1 WHERE ${checkoutReserved(sql, sql`${worker}`, sql`${path}`)}`;

    if (busy.length) return yield* Effect.fail(new Invalid(checkoutBusy));
  });
}

/** The unique checkout key covers even a composer checkout without any threads. Only the claiming request sends
 * the live command. The outbox uses its immutable deadline and command id to reconcile a lost reply. */
export function reserveCheckoutCommand(
  worker: string,
  command: Command,
  root: string,
  scope: Placement,
  lockedThreads: readonly string[],
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const kind = command.kind;

    if (kind.case !== "switchThreadBranch" && kind.case !== "pullThreadOrigin")
      return yield* Effect.fail(new Invalid("Invalid checkout command"));

    if (!(yield* lockBranchAdmission(sql, worker))) return yield* Effect.fail(new Invalid(checkoutBusy));

    // A new member could have committed after the first snapshot but before this exclusive admission lock.
    const joined = yield* sql`SELECT id FROM threads WHERE worker_id=${worker} AND cwd IN (${textSet(sql, scope.paths)})
      AND id NOT IN (${uuidSet(sql, lockedThreads)}) LIMIT 1`;

    if (joined.length) return yield* Effect.fail(new Invalid(checkoutBusy));
    // Removal takes the same worktree row locks after locking its threads. Recheck after a competing commit.
    yield* sql`SELECT id FROM worktrees WHERE worker_id=${worker}
      AND path IN (${textSet(sql, scope.paths)}) AND removed_at IS NULL ORDER BY id ${rowLock(sql)}`;

    const branch = kind.case === "switchThreadBranch" ? kind.value.branch : "";
    // Remote names may themselves contain slashes. Every possible local suffix protects a matching cleanup ref.
    const destinations = branch ? [branch] : [];

    if (kind.case === "switchThreadBranch" && kind.value.remote) {
      for (let slash = branch.indexOf("/"); slash >= 0; slash = branch.indexOf("/", slash + 1))
        destinations.push(branch.slice(slash + 1));
    }

    const blocked = yield* sql`SELECT id FROM worktrees WHERE worker_id=${worker} AND removal_token IS NOT NULL
      AND ((removed_at IS NULL AND path IN (${textSet(sql, scope.paths)}))
      OR ((branch_cleanup_authorized OR branch_cleanup_source IS NOT NULL) AND branch IN (${textSet(sql, destinations)}))) LIMIT 1`;

    if (blocked.length) return yield* Effect.fail(new Invalid("Worktree cleanup is in progress."));

    const key = "checkout/" + worker + "/" + new Bun.CryptoHasher("sha256").update(root).digest("hex");

    const rows =
      yield* sql`INSERT INTO worker_commands(id,worker_id,client_request_id,kind,payload,status,result,expires_at)
      VALUES(${command.commandId},${worker},${key},${kind.case},${toBinary(CommandSchema, command)},'delivered',
        ${JSON.stringify({ ...scope, destinations })},${canonicalTime(new Date(Number(kind.value.expiresAtMs)))})
      ON CONFLICT(client_request_id) DO NOTHING RETURNING id`;

    if (!rows.length) return yield* Effect.fail(new Invalid(checkoutBusy));
  });
}

/** Completing the matching command, updating HEAD and recording notices commit or roll back together. */
export function finishCheckoutCommand(owner: string, worker: string, result: CommandResult) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{
      scope: string;
    }>`SELECT CAST(result AS TEXT) AS scope FROM worker_commands AS c WHERE id=${result.commandId}
      AND worker_id=${worker} AND ${active(sql)} AND result->>'owner'=${owner}`;

    if (!rows[0]) return;
    const scope = Schema.decodeUnknownSync(Schema.fromJsonString(placement))(rows[0].scope);

    const members = yield* sql<{
      id: string;
    }>`SELECT id FROM threads WHERE owner_user_id=${owner} AND worker_id=${worker}
      AND cwd IN (${textSet(sql, scope.paths)}) AND deleted_at IS NULL ORDER BY id ${rowLock(sql)}`;

    const claimed = yield* sql`UPDATE worker_commands AS c SET status=${result.ok ? "completed" : "failed"},
      completed_at=${databaseNow(sql)},payload=${new Uint8Array()},payload_pruned_at=${databaseNow(sql)},
      result=${JSON.stringify({ ok: result.ok, errorCode: result.errorCode })},client_request_id=NULL WHERE id=${result.commandId}
      AND worker_id=${worker} AND ${active(sql)} AND result->>'owner'=${owner} RETURNING id`;

    if (!claimed.length) return;

    return { ...scope, ids: members.map((thread) => thread.id) };
  });
}
