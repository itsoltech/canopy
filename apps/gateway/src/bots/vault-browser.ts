import { createHash } from "node:crypto";
import { delegationStopped } from "../store/delegation-stop.ts";
import { isDeepStrictEqual } from "node:util";
import { Effect, Predicate } from "effect";
import type { JsonObject } from "@canopy/domain/json";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { botThreadConnection } from "../store/module-access.ts";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { browserReturnCall } from "./browser-handoff-receipt.ts";
import { privateThreadInputs, privateWatchSource } from "./private-thread-report.ts";
import { readBotProjectIds, projectInBotScope } from "./project-scope.ts";
import { isSqlite } from "./storage.ts";
import { vaultLoginScope } from "./vault-continuation.ts";
import type { BotTurn, StoredCall } from "./types.ts";
import type { VaultDb } from "./vault-entries.ts";

const denied = () => Effect.fail(new Invalid("Check the bot's vault login, worker and browser session."));

function currentLogin(sql: VaultDb) {
  return sql`FROM personal_vault_grants g JOIN personal_vault_entries e ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
 JOIN personal_vault_requests r ON r.id=g.id AND r.bot_id=g.bot_id AND r.owner_user_id=g.owner_user_id
 JOIN bots b ON b.id=g.bot_id AND b.owner_user_id=g.owner_user_id
 WHERE r.status='granted' AND g.operation IN ('login','billing','shipping') AND r.operation=g.operation AND e.kind=g.operation AND e.origin=r.origin
 AND g.fields=r.fields AND (g.operation<>'login' OR g.fields='["password","username"]')
 AND NOT EXISTS (SELECT value FROM json_each(g.fields) EXCEPT SELECT value FROM json_each(e.fields))
 AND r.details->>'browserWorkerId'=b.configuration->>'workerId'
 AND coalesce(b.configuration->>'webAccess',1)<>0
 AND b.deleted_at IS NULL AND b.archived_at IS NULL AND b.moved_to IS NULL`;
}

function session(sql: VaultDb) {
  return sql`FROM threads th JOIN bot_started_threads started ON started.thread_id=th.id
 JOIN bot_tool_calls original ON original.id=th.creation_request_id
 JOIN bot_turns creator ON creator.id=original.turn_id AND creator.bot_id=started.bot_id
 WHERE th.settings->>'browserOnly'=1 AND th.memory_audience='' AND th.archived_at IS NULL
 AND th.moved_to IS NULL AND th.deleted_at IS NULL AND th.rewind_pending_id IS NULL
 AND original.tool->>'name'='start_thread' AND original.tool->>'source'='platform'
 AND original.arguments->>'vault_grant_id'=th.settings->>'vaultGrantId'
 AND original.arguments->>'worker_id'=th.worker_id`;
}

export function loginMetadata(sql: VaultDb, owner: string, bot: string, id: string) {
  return Effect.gen(function* () {
    const [login] = yield* sql<{
      worker: string;
      operation: string;
    }>`SELECT g.operation,r.details->>'browserWorkerId' AS worker ${currentLogin(sql)}
 AND g.id=${id} AND g.owner_user_id=${owner} AND g.bot_id=${bot}`;

    if (!login?.worker) return {};
    const scope = yield* readBotProjectIds(sql, owner, bot);

    const rows = yield* sql<{ id: string; project_id: string | null }>`SELECT th.id,th.project_id ${session(sql)}
 AND started.bot_id=${bot} AND th.worker_id=${login.worker} AND th.owner_user_id=${owner}
 AND th.settings->>'vaultGrantId'=${id} ORDER BY th.created_at DESC`;

    const thread = rows.find((row) => projectInBotScope(scope, row.project_id ?? ""));

    return {
      ...(login.operation === "login" ? { browser_login: true } : { browser_profile: true }),
      worker_id: login.worker,
      ...(thread && { browser_thread_id: thread.id }),
    };
  });
}

export function checkVaultDelegation(sql: VaultDb, turn: BotTurn, call: StoredCall, saved: StoredCall, owner?: string) {
  return Effect.gen(function* () {
    if (call.tool.source !== "platform" || !["start_thread", "send_message"].includes(call.tool.name)) return;
    const start = call.tool.name === "start_thread";
    const args = call.arguments;
    let id = args["vault_grant_id"];
    const target = args["thread_id"];
    let worker = args["worker_id"];

    if (!start && isSqlite(sql) && Predicate.isString(target) && isUuid(target.trim())) {
      const [row] = yield* sql<{
        grant_id: string;
        worker_id: string;
        bot_id: string;
      }>`SELECT th.settings->>'vaultGrantId' AS grant_id,th.worker_id,s.bot_id FROM threads th LEFT JOIN bot_started_threads s ON s.thread_id=th.id WHERE th.id=${target.trim().toLowerCase()} AND th.settings->>'vaultGrantId' IS NOT NULL`;

      if (row) {
        if (row.bot_id !== turn.bot_id || (id !== undefined && id !== row.grant_id)) return yield* denied();
        id = row.grant_id;
        worker = row.worker_id;
      } else if (id !== undefined) return yield* denied();
    }

    const profile = args["vault_profile_id"];

    if (profile === undefined && id === undefined && saved.arguments["vault_grant_id"] === undefined) return;

    if (
      !owner ||
      !isSqlite(sql) ||
      !Predicate.isString(id) ||
      !isUuid(id) ||
      !Predicate.isString(worker) ||
      !isUuid(worker) ||
      !isDeepStrictEqual(args, saved.arguments) ||
      args["pool_id"] !== undefined ||
      args["parent_thread_id"] !== undefined ||
      (args["attachment_ids"] !== undefined &&
        (!Array.isArray(args["attachment_ids"]) || args["attachment_ids"].length)) ||
      (start && (args["required_agent_tool"] !== "browser" || args["provider"] !== "codex"))
    )
      return yield* denied();

    const direct =
      yield* sql`SELECT 1 FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND ${ownerBotInput(sql)}`;

    if (!direct.length && (!start || (yield* vaultLoginScope(sql, owner, turn))?.id !== id))
      return yield* Effect.fail(new Invalid("Vault login requires a private owner request."));

    const [grant] = yield* sql<{
      origin: string;
      operation: string;
    }>`SELECT e.origin,g.operation ${currentLogin(sql)} AND g.id=${id} AND g.bot_id=${turn.bot_id}
 AND g.owner_user_id=${owner} AND r.details->>'browserWorkerId'=${worker}`;

    if (!grant) return yield* denied();

    if (profile !== undefined) {
      if (!direct.length || grant.operation !== "login" || !Predicate.isString(profile) || !isUuid(profile))
        return yield* denied();

      const allowed =
        yield* sql`SELECT 1 ${currentLogin(sql)} AND g.id=${profile} AND g.bot_id=${turn.bot_id} AND g.owner_user_id=${owner}
         AND r.details->>'browserWorkerId'=${worker} AND e.origin=${grant.origin} AND g.operation IN ('billing','shipping')`;

      if (!allowed.length) return yield* denied();
    }
  });
}

export interface BrowserAction {
  owner: string;
  worker: string;
  thread: string;
  turn: string;
  id: string;
}

export function authorizedBrowser(sql: VaultDb, action: BrowserAction, name: string, input: JsonObject) {
  const { owner, worker, thread, turn, id } = action;
  const fill = name === "agent_browser_vault_fill";
  const signIn = name === "agent_browser_vault_sign_in";
  const restore = name === "agent_browser_vault_restore";
  const profile = input["profile"];

  return Effect.gen(function* () {
    if (fill && (!Predicate.isString(profile) || !isUuid(profile))) return yield* denied();
    const grantId = fill && Predicate.isString(profile) ? profile : id;

    const [row] = yield* sql<{
      loginHash: string | null;
      bot: string;
      origin: string;
      project: string | null;
    }>`SELECT th.settings->>'vaultLoginHash' AS loginHash,started.bot_id AS bot, th.project_id AS project,
 (SELECT e.origin ${currentLogin(sql)} AND g.id=${id} AND g.owner_user_id=th.owner_user_id AND g.bot_id=started.bot_id
 AND r.details->>'browserWorkerId'=th.worker_id
 ${signIn || restore || grantId !== id ? sql`AND g.operation='login'` : sql``}) AS origin ${session(sql)}
 AND th.owner_user_id=${owner} AND th.worker_id=${worker} AND th.id=${thread} AND th.settings->>'vaultGrantId'=${id}
 AND ${botThreadConnection(sql, owner)}
 AND EXISTS(SELECT 1 FROM turns u JOIN bot_thread_watches w ON w.target_thread_id=u.thread_id AND w.bot_id=started.bot_id
 AND w.call_id=coalesce(u.bot_call_id,${browserReturnCall(sql, sql`started.bot_id`, sql`u`)})
 JOIN bot_tool_calls c ON c.id=w.call_id JOIN bot_turns t ON t.id=c.turn_id AND t.bot_id=w.bot_id
 WHERE u.thread_id=th.id AND u.id=${turn} AND u.status='running' AND NOT ${delegationStopped(sql, sql`u.thread_id`, sql`u.id`)} AND u.rewind_id IS NULL
 AND (u.bot_call_id IS NULL OR (u.trigger='bot' AND w.target_turn_id=u.id))
 AND c.status='completed' AND c.tool->>'source'='platform' AND c.tool->>'name' IN ('start_thread','send_message')
 ${grantId !== id ? sql`AND c.arguments->>'vault_profile_id'=${grantId}` : sql``}
 AND ${privateWatchSource(sql)} AND ${privateThreadInputs(sql, sql`${thread}`, sql`${turn}`, sql`started.bot_id`)})`;

    if (!row?.origin || !projectInBotScope(yield* readBotProjectIds(sql, owner, row.bot), row.project ?? ""))
      return yield* denied();

    if ((signIn || restore) && input["login"] !== id) return yield* denied();

    if (fill) {
      const allowed =
        yield* sql`SELECT 1 ${currentLogin(sql)} AND g.id=${grantId} AND g.owner_user_id=${owner} AND g.bot_id=${row.bot}
        AND r.details->>'browserWorkerId'=${worker} AND e.origin=${row.origin} AND g.operation IN ('billing','shipping')`;

      if (!allowed.length) return yield* denied();
    }

    if (name === "agent_browser_open" || restore) {
      const value = input["url"];
      const url = Predicate.isString(value) ? URL.parse(value) : null;

      if (!url || url.origin !== row.origin || url.username || url.password || url.protocol !== "https:")
        return yield* denied();
      const hash = createHash("sha256").update(url.href).digest("hex");

      if (restore && (!row.loginHash || row.loginHash !== hash || url.search || url.hash)) return yield* denied();

      if (!restore && !row.loginHash)
        yield* sql`UPDATE threads SET settings=json_insert(settings,'$.vaultLoginHash',${hash})
         WHERE id=${thread} AND owner_user_id=${owner} AND settings->>'vaultGrantId'=${id}`;
    }

    return { ...row, grantId };
  });
}
