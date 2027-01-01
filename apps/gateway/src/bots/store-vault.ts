import { audit, vaultActivity } from "./vault-history.ts";
import type { JsonObject } from "@canopy/domain/json";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import { botActivityEvent } from "../messengers/bot-activity.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { botConfiguration } from "./configuration.ts";
import { isSqlite, jsonRows } from "./storage.ts";
import type { BotAccess } from "./store-access.ts";
import type { BotTurn } from "./types.ts";
import { vaultCurrent, resumeVaultRequest, vaultReadScope } from "./vault-continuation.ts";
import { authorizedBrowser, loginMetadata, type BrowserAction } from "./vault-browser.ts";
import {
  profileValues,
  loginValues,
  entries,
  grants,
  analyticsValues,
  saveEntry,
  vaultKey,
  type VaultDb,
} from "./vault-entries.ts";
import { vaultDetails, type VaultPlan } from "./vault-input.ts";
import { bindReceipt } from "./receipt-scope.ts";
import { readPlausibleStats } from "./vault-stats.ts";

type Query = Pick<bots.GetPersonalVaultRequest, "botId" | "requestId"> & { activityCursor?: string };

type Update = bots.UpdatePersonalVaultRequest;

function requestView(sql: VaultDb, owner: string, { botId, requestId }: Query) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      id: string;
      origin: string;
      operation: string;
      fields: string[];
      details: string;
      status: string;
      revoked: number;
    }>`
      SELECT r.id,r.origin,r.operation,r.fields,r.details,r.status,NOT EXISTS (
        SELECT 1 FROM personal_vault_grants g WHERE g.id=r.id AND g.owner_user_id=r.owner_user_id AND g.bot_id=r.bot_id
      ) AS revoked FROM personal_vault_requests r WHERE r.id=${requestId} AND r.owner_user_id=${owner} AND r.bot_id=${botId}`.pipe(
      jsonRows(sql, "fields"),
    );

    if (!row) return yield* Effect.fail(new NotFound("Vault request not found."));
    let status = row.status;

    if (status === "pending" && !(yield* vaultCurrent(sql, owner, botId, requestId))) status = "expired";

    if (status === "granted" && row.revoked) status = "revoked";
    const details = Schema.decodeSync(Schema.fromJsonString(vaultDetails))(row.details);

    return create(bots.VaultRequestSchema, {
      id: row.id,
      botId,
      origin: row.origin,
      operation: row.operation,
      fields: row.fields,
      status,
      ...details,
    });
  });
}

function view(sql: VaultDb, owner: string, input: Query) {
  return Effect.gen(function* () {
    const current = yield* grants(sql, owner);

    return create(bots.PersonalVaultSchema, {
      entries: yield* entries(sql, owner),
      ...(yield* vaultActivity(sql, owner, input.activityCursor)),
      grants: current.map((g) => ({
        id: g.id,
        botId: g.bot_id,
        botName: g.bot_name,
        entryId: g.entry_id,
        fields: g.fields,
        operation: g.operation,
        browserWorkerId: g.browser_worker_id,
      })),
      ...(input.requestId && { request: yield* requestView(sql, owner, input) }),
    });
  });
}

function attach(sql: VaultDb, owner: string, entryId: string, request: bots.VaultRequest) {
  return Effect.gen(function* () {
    const entry = (yield* entries(sql, owner)).find((e) => e.id === entryId);

    if (
      !entry ||
      entry.kind !== request.operation ||
      entry.origin !== request.origin ||
      !request.fields.every((f) => entry.fields.includes(f))
    )
      return yield* Effect.fail(new Invalid("Choose an entry with the requested fields for this site."));

    const rows = yield* sql`INSERT INTO personal_vault_grants(id,owner_user_id,bot_id,entry_id,operation,fields)
      VALUES(${request.id},${owner},${request.botId},${entryId},${request.operation},${JSON.stringify(request.fields)})
      ON CONFLICT DO NOTHING RETURNING id`;

    if (!rows.length) return yield* Effect.fail(new Invalid("This access already exists. Refresh the vault."));
  });
}

function decide(sql: VaultDb, key: Buffer, owner: string, input: Update, worker: string) {
  return Effect.gen(function* () {
    const request = yield* requestView(sql, owner, input);

    if (request.status !== "pending") return yield* Effect.fail(new Invalid("This request is no longer pending."));
    const payment = request.operation === "payment";
    const profile = input.action === "grant_profile" || input.action === "save_profile_grant";

    if (profile && (!["billing", "shipping"].includes(request.operation) || !isUuid(worker)))
      return yield* Effect.fail(new Invalid("Select a local bot worker for this form."));
    const login = input.action === "grant_login" || input.action === "save_login_grant";

    if (login && (request.operation !== "login" || !isUuid(worker)))
      return yield* Effect.fail(new Invalid("Select a local bot worker for this login."));

    const save =
      input.action === "save_profile_grant" || input.action === "save_grant" || input.action === "save_login_grant";

    let status: string;

    if (input.action === "decline") status = "declined";
    else if (payment && input.action === "report_paid") status = "reported";
    else if (!payment && (profile || login || input.action === "grant" || save)) {
      if (save && Object.keys(input.values).length !== request.fields.length)
        return yield* Effect.fail(new Invalid("Save only the requested fields."));
      const id = save ? yield* saveEntry(sql, key, owner, input) : input.entryId;
      yield* attach(sql, owner, id, request);
      status = "granted";
    } else return yield* Effect.fail(new Invalid("Choose an available action on this request."));

    const rows = yield* sql`UPDATE personal_vault_requests SET status=${status}
      ${login || profile ? sql`, details=json_set(details,'$.browserWorkerId',${worker})` : sql``}
      WHERE id=${request.id} AND bot_id=${input.botId} AND owner_user_id=${owner} AND status='pending' ${login || profile ? sql`AND details->>'requestedWorkerId'=${worker}` : sql``} RETURNING id`;

    if (!rows.length) return yield* Effect.fail(new Invalid("This request is no longer pending."));
    yield* audit(sql, owner, status, request.id, input.botId);
    yield* resumeVaultRequest(sql, owner, input.botId, request.id);
  });
}

function manage(sql: VaultDb, key: Buffer, owner: string, input: Update, worker: string) {
  return Effect.gen(function* () {
    if (input.requestId) return yield* decide(sql, key, owner, input, worker);

    if (input.action === "save") {
      const id = yield* saveEntry(sql, key, owner, input);
      yield* audit(sql, owner, "save", id, input.botId);

      return;
    }

    if (input.action === "revoke") {
      const [removed] = yield* sql<{ id: string; bot_id: string }>`DELETE FROM personal_vault_grants
        WHERE id=${input.grantId} AND owner_user_id=${owner} RETURNING id,bot_id`;

      if (!removed) return yield* Effect.fail(new NotFound("Vault access not found."));
      yield* audit(sql, owner, "revoke", removed.id, removed.bot_id);

      return;
    }

    if (input.action !== "delete") return yield* Effect.fail(new Invalid("Choose a vault action."));

    const [removed] = yield* sql<{
      id: string;
      origin: string;
      kind: string;
      fields: string;
    }>`DELETE FROM personal_vault_entries
      WHERE id=${input.entryId} AND owner_user_id=${owner} RETURNING id,origin,kind,fields`;

    if (!removed) return yield* Effect.fail(new NotFound("Vault entry not found."));
    yield* audit(sql, owner, "delete", removed.id, input.botId, undefined, removed);
  });
}

function propose(sql: VaultDb, core: BotAccess, owner: string, turn: BotTurn, plan: VaultPlan) {
  const { origin, operation, fields } = plan;

  return Effect.gen(function* () {
    if (operation !== "payment") {
      const current = yield* grants(sql, owner, turn.bot_id);

      const matching = current.filter(
        (g) => g.operation === operation && origin === g.origin && fields.every((f) => g.fields.includes(f)),
      );

      if (matching.length) return { status: "granted", grant_ids: matching.map((g) => g.id), performed: false };
    }

    const details =
      operation === "payment"
        ? yield* bindReceipt(sql, owner, turn, plan, core)
        : ["login", "shipping", "billing"].includes(operation)
          ? { ...plan.details, requestedWorkerId: botConfiguration(yield* core.active(owner, turn.bot_id)).workerId }
          : plan.details;

    const existing = yield* sql<{ id: string; status: string }>`SELECT id,status FROM personal_vault_requests
      WHERE owner_user_id=${owner} AND bot_id=${turn.bot_id} AND turn_id=${turn.id}
        AND operation=${operation} AND origin=${origin} AND fields=${JSON.stringify(fields)} AND details=${JSON.stringify(details)}`;

    if (existing[0])
      return { id: existing[0].id, status: existing[0].status === "pending" ? "awaiting_owner" : existing[0].status };
    const id = Bun.randomUUIDv7();

    if (operation === "payment") {
      yield* sql`UPDATE personal_vault_requests SET status='expired' WHERE owner_user_id=${owner}
        AND bot_id=${turn.bot_id} AND turn_id=${turn.id} AND operation='payment' AND status='pending'`;
    }

    yield* sql`INSERT INTO personal_vault_requests(id,owner_user_id,bot_id,turn_id,origin,operation,fields,details,status)
      VALUES(${id},${owner},${turn.bot_id},${turn.id},${origin},${operation},${JSON.stringify(fields)},${JSON.stringify(details)},'pending')`;
    const title = operation === "payment" ? "Review payment" : "Review vault access";
    yield* botActivityEvent(sql, turn.bot_id, turn.id, "vault:" + id, `${title} for ${origin} in Canopy.`);
    yield* core.changed(turn.bot_id);

    return { id, status: "awaiting_owner", performed: false };
  });
}

export function personalVault(sql: VaultDb, core: BotAccess, root: Buffer) {
  const key = vaultKey(root);

  function check(owner: string, input: Query) {
    return Effect.gen(function* () {
      if (!isSqlite(sql) || !isUuid(input.botId) || (input.requestId && !isUuid(input.requestId)))
        return yield* Effect.fail(new Invalid("Open the vault in a local bot conversation."));
      yield* core.requireEnabled(owner);

      return botConfiguration(yield* core.active(owner, input.botId)).workerId;
    });
  }

  return {
    getPersonalVault: (owner: string, input: Query) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* check(owner, input);

          return yield* view(sql, owner, input);
        }),
      ),
    updatePersonalVault: (owner: string, input: Update) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const worker = yield* check(owner, input);
          yield* manage(sql, key, owner, input, worker);
          yield* core.changed(input.botId);

          return yield* view(sql, owner, input);
        }),
      ),
    checkVaultBrowser: (action: BrowserAction, name: string, input: JsonObject) =>
      authorizedBrowser(sql, action, name, input),
    vaultLogin: (action: BrowserAction, origin: string, name: string, input: JsonObject) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const row = yield* authorizedBrowser(sql, action, name, input);

          if (row.origin !== origin) return yield* Effect.fail(new Invalid("Check the vault site."));
          const fill = name === "agent_browser_vault_fill";
          const read = fill ? profileValues : loginValues;
          const data = yield* read(sql, key, action.owner, row.bot, row.grantId, origin);

          const kind = fill
            ? "browser_fill"
            : name === "agent_browser_vault_restore"
              ? "browser_restore"
              : "browser_login";

          yield* audit(sql, action.owner, kind, row.grantId, row.bot, action.turn);

          return data;
        }),
      ),
    proposeVault: (owner: string, turn: BotTurn, plan: VaultPlan) => propose(sql, core, owner, turn, plan),
    botVaultGrants: (owner: string, turn: BotTurn) =>
      Effect.gen(function* () {
        const live = yield* core.fenced(turn, owner);
        const scope = yield* vaultReadScope(sql, owner, live);
        const current = yield* grants(sql, owner, turn.bot_id, scope);

        return {
          grants: yield* Effect.forEach(current, (g) =>
            Effect.gen(function* () {
              const login = g.browser_worker_id ? yield* loginMetadata(sql, owner, turn.bot_id, g.id) : {};

              return { id: g.id, origin: g.origin, operation: g.operation, fields: g.fields, ...login };
            }),
          ),
        };
      }),
    siteStats: (owner: string, turn: BotTurn, grantId: string, period: string) =>
      Effect.gen(function* () {
        const authorize = sql.withTransaction(
          Effect.gen(function* () {
            const live = yield* core.fenced(turn, owner);
            const scope = yield* vaultReadScope(sql, owner, live);

            if (scope !== undefined && scope !== grantId)
              return yield* Effect.fail(new Invalid("This decision does not give access to that site."));

            const bot = yield* core.active(owner, turn.bot_id);

            if (botConfiguration(bot).webAccess === false)
              return yield* Effect.fail(new Invalid("Web access is off for this bot."));

            return yield* analyticsValues(sql, key, owner, turn.bot_id, grantId);
          }),
        );

        const values = yield* authorize;

        const result = yield* Effect.tryPromise({
          try: (signal) => readPlausibleStats(values, period, signal),
          catch: () => new Invalid("Couldn't read Plausible statistics. Check the site and API key in the vault."),
        });

        yield* authorize;
        yield* audit(sql, owner, "read_site_stats", grantId, turn.bot_id, turn.id);

        return result;
      }),
  };
}
