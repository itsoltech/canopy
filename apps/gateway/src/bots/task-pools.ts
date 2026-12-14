import { isDeepStrictEqual } from "node:util";
import { fromJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { Invalid } from "../store/errors.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { isJsonArray } from "./json.ts";
import { botMemoryAccess } from "./memory.ts";
import type { BotTurn, StoredCall, ToolSpec } from "./types.ts";

/** Owner messages in Canopy and scheduled routines created from those messages only.
 * A messenger or exchange grant alone cannot launch or discover temporary workers.
 */
function allowedOrigin(sql: SqlClient.SqlClient, owner: string, turn: BotTurn) {
  return Effect.gen(function* () {
    if (!isSqlite(sql)) return false;
    const access = yield* botMemoryAccess(sql, owner, turn);

    if (!access.ownerAccess) return false;

    if (access.ownerInput) return true;

    if (!turn.routine_id || access.trigger) return false;

    const rows = yield* sql`SELECT 1 FROM bot_turns run
      JOIN bot_routines r ON r.id=run.routine_id AND r.bot_id=run.bot_id
      JOIN bot_tool_calls c ON c.id=r.id AND c.tool->>'source'='platform' AND c.tool->>'name'='create_routine'
      JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=run.bot_id
      JOIN bot_messages m ON m.turn_id=t.id AND ${ownerBotInput(sql, true)}
      WHERE run.id=${turn.id} AND run.bot_id=${turn.bot_id} AND run.conversation_id IS NULL
        AND r.kind='routine' AND r.deleted_at IS NULL AND (run.client_request_id LIKE 'routine:'||r.id||':%'
          OR EXISTS (SELECT 1 FROM bot_approvals a JOIN bot_turns source ON source.id=a.turn_id
            WHERE a.id=run.resume_approval_id AND a.bot_id=run.bot_id AND a.status='approved' AND a.parked
            AND source.routine_id=r.id AND source.client_request_id LIKE 'routine:'||r.id||':%'))`;

    return rows.length > 0;
  });
}

/** Run under the bot lock during both admission and commit. */
export function checkBotPoolCall(
  sql: SqlClient.SqlClient,
  owner: string,
  turn: BotTurn,
  call: StoredCall,
  saved: StoredCall,
) {
  return Effect.gen(function* () {
    if (
      !isDeepStrictEqual(saved.arguments, call.arguments) ||
      !isDeepStrictEqual(saved.tool.poolGrant, call.tool.poolGrant)
    )
      return yield* Effect.fail(new Invalid("The pool request changed. Submit a new request."));

    if (!(yield* allowedOrigin(sql, owner, turn)))
      return yield* Effect.fail(
        new Invalid("A temporary worker requires a private owner request or its scheduled routine."),
      );
  });
}

export function botPoolOrigin(owner: string, turn: BotTurn) {
  return SqlClient.SqlClient.use((sql) => allowedOrigin(sql, owner, turn));
}

/** Read the owner's live policy under the bot lock. Keep repository coordinates out of the call. */
function poolState(sql: SqlClient.SqlClient, botId: string, args: JsonObject) {
  return Effect.gen(function* () {
    const poolId = args["pool_id"];
    const project = args["project_id"];

    if (!isSqlite(sql) || !Predicate.isString(poolId) || !Predicate.isString(project)) return;

    const [row] = yield* sql<{ policy: string; revision: string | null; branch: string | null }>`
      SELECT p.policy,g.revision,g.branch FROM bots b
      JOIN worker_pool_policies p ON p.owner_user_id=b.owner_user_id AND p.pool_id=${poolId}
      LEFT JOIN worker_pool_git g ON g.owner_user_id=b.owner_user_id AND g.project_id=${project} AND g.url<>''
      WHERE b.id=${botId}`;

    if (!row) return;

    const policy = yield* Effect.try({
      try: () => fromJsonString(ui.WorkerPoolPolicySchema, row.policy),
      catch: () => new Invalid("The pool policy is unavailable. Choose a pool again."),
    });

    if (policy.poolId !== poolId || !policy.enabled) return;
    const grant = policy.automation;
    const branch = args["git_branch"] === undefined ? row.branch : args["git_branch"];

    const binding = grant && {
      id: grant.grantId,
      ...(grant.source === "ssh" &&
        row.revision &&
        Predicate.isString(branch) && {
          gitRevision: row.revision,
          branch,
        }),
    };

    return { grant, binding };
  });
}

/** Only the initial INSERT persists this snapshot. Retries and parked cards keep the original descriptor. */
export function planBotPoolTool(sql: SqlClient.SqlClient, turn: BotTurn, tool: ToolSpec, args: JsonObject) {
  if (tool.source !== "platform" || tool.name !== "start_thread" || args["pool_id"] === undefined)
    return Effect.succeed(tool);

  return poolState(sql, turn.bot_id, args).pipe(
    Effect.map((state) => ({
      ...tool,
      ...(state?.binding && { poolGrant: state.binding }),
    })),
  );
}

/** An automatic pool grant does not authorize sharing files from the conversation. */
export function poolApprovalMode(mode: string, args: JsonObject) {
  const files = args["attachment_ids"];

  return mode === "automatic" && files !== undefined && (!isJsonArray(files) || files.length) ? "legacy" : mode;
}

export function botPoolApproval(sql: SqlClient.SqlClient, turn: BotTurn, saved: StoredCall) {
  return Effect.gen(function* () {
    const state = yield* poolState(sql, turn.bot_id, saved.arguments);
    const changed = () => Effect.fail(new Invalid("The pool or project settings changed. Choose a pool again."));

    if (!state || !isDeepStrictEqual(state.binding, saved.tool.poolGrant)) return yield* changed();

    const { grant, binding } = state;

    if (!grant) {
      if (saved.arguments["git_branch"] !== undefined) return yield* changed();

      return "legacy" as const;
    }

    if (
      !grant.grantId ||
      (!grant.allBots && !grant.botIds.includes(turn.bot_id)) ||
      (grant.botApproval !== "ask" && grant.botApproval !== "automatic")
    )
      return yield* changed();

    if (grant.source === "ssh") {
      if (!binding?.branch || !grant.branches.includes(binding.branch)) return yield* changed();
    } else if (grant.source !== "copy" || saved.arguments["git_branch"] !== undefined) return yield* changed();

    return poolApprovalMode(grant.botApproval, saved.arguments);
  });
}
