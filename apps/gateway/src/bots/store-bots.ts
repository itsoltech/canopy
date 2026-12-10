import { botTime, jsonRows, botRows, approvalRows, messageRows, databaseNow } from "./storage.ts";
import { requireOwnerBotTurn } from "../messengers/owner-turn.ts";
import { create, fromJson } from "@bufbuild/protobuf";
import { bots, Provider } from "@canopy/contracts";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { lockModuleAdmission, lockModuleChanges } from "../store/module-access.ts";
import { unpinBot } from "../store/settings.ts";
import type { ConfigJournal } from "../store/hooks.ts";
import { Invalid } from "../store/store.ts";
import { harnessOf, providerOf, type InstanceRow } from "../store/instance-config.ts";
import type { BotRow, BotTurn, StoredCall } from "./types.ts";
import {
  botSelect,
  botConfiguration,
  approvalView,
  botView,
  messageView,
  chatPreview,
  unreadBehindPreview,
  needsUnreadPreview,
  uuid,
  type ApprovalRow,
  type MessageRow,
} from "./store-views.ts";
import type { BotCore } from "./store-queue.ts";
import { botThreadApprovals } from "./thread-approvals.ts";
import { retireBotResources } from "./retire-resources.ts";
import { proposedBot } from "./creation.ts";

function listBots(sql: SqlClient.SqlClient, user: string, includeArchived: boolean) {
  return Effect.gen(function* () {
    const rows = yield* sql<BotRow>`SELECT ${botSelect(sql)} FROM bots b WHERE b.owner_user_id=${user}
          AND b.deleted_at IS NULL AND (${includeArchived} OR b.archived_at IS NULL) ORDER BY b.created_at, b.id`.pipe(
      botRows(sql),
    );

    const latest =
      yield* sql<MessageRow>`SELECT latest.*,CAST(latest.seq AS TEXT) AS message_seq,turn.status AS turn_status
        FROM bots b JOIN bot_messages latest ON latest.seq=(
          SELECT m.seq FROM bot_messages m JOIN bot_turns t ON t.id=m.turn_id
          WHERE m.bot_id=b.id AND ${chatPreview(sql)} ORDER BY m.seq DESC LIMIT 1)
        JOIN bot_turns turn ON turn.id=latest.turn_id
        WHERE b.owner_user_id=${user} AND b.deleted_at IS NULL AND (${includeArchived} OR b.archived_at IS NULL)`.pipe(
        messageRows(sql),
      );

    // Notifications: the newest card waiting for the owner, without its fields or proposal.
    const pending =
      yield* sql<ApprovalRow>`SELECT * FROM (SELECT row_number() OVER(PARTITION BY a.bot_id ORDER BY a.created_at DESC, a.id DESC) AS rank,a.id, a.bot_id, a.turn_id, a.kind, substr(a.prompt,1,2000) AS prompt, a.status, '' AS answer,
          a.created_at, a.expires_at, t.routine_title, rk.kind AS routine_kind, a.parked, NULL AS proposed_bot
        FROM bot_approvals a JOIN bots b ON b.id = a.bot_id JOIN bot_turns t ON t.id = a.turn_id
        LEFT JOIN bot_routines rk ON rk.id = t.routine_id
        WHERE b.owner_user_id = ${user} AND b.deleted_at IS NULL AND a.status = 'pending' ) cards WHERE rank=1`.pipe(
        approvalRows(sql),
      );

    const byBot = new Map(latest.map((m) => [m.bot_id, messageView(m)]));
    const behind = latest.filter(needsUnreadPreview).map((m) => m.bot_id);
    const unread = behind.length ? yield* unreadBehindPreview(sql, user, behind) : [];
    const byUnread = new Map(unread.map((m) => [m.bot_id, messageView(m)]));
    const waiting = new Map(pending.map((a) => [a.bot_id, approvalView(a)]));

    for (const card of yield* botThreadApprovals(sql).threadApprovals(user, "", true))
      if (card.status === "pending" && !waiting.has(card.botId)) waiting.set(card.botId, card);

    return rows.map((r) =>
      create(bots.BotSchema, {
        ...botView(r),
        lastMessage: byBot.get(r.id),
        lastUnreadMessage: byUnread.get(r.id),
        pendingApproval: waiting.get(r.id),
      }),
    );
  });
}

/** Bots: handoffs, models, lifecycle and creation by another bot. */
export function botMethods(sql: SqlClient.SqlClient, journal: ConfigJournal, core: BotCore) {
  const { owned, active, stopTurns, fenced, catalogs, save, creationHop } = core;

  return {
    finishHandoff: (turn: BotTurn, model: string, note: string, reason = "") =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* fenced(turn);
          yield* sql`INSERT INTO bot_handoff_notes(turn_id, bot_id, model, note, fallback_reason) VALUES (${turn.id}, ${turn.bot_id}, ${model}, ${note.slice(0, 32000)}, ${reason}) ON CONFLICT(turn_id) DO NOTHING`;
          yield* sql`UPDATE bot_turns SET status = 'completed', finished_at = ${databaseNow(sql)}, lease_token = NULL, lease_until = NULL WHERE id = ${turn.id}`;
          yield* sql`UPDATE bots SET status_line = '', revision = revision + 1 WHERE id = ${turn.bot_id}`;
        }),
      ),
    instanceLabel: (config: bots.BotConfiguration) =>
      sql<{
        label: string;
      }>`SELECT label FROM provider_instances WHERE harness = ${harnessOf(config.provider)} AND id = ${config.providerInstance}`.pipe(
        Effect.flatMap((rows) =>
          rows[0]
            ? Effect.succeed(rows[0].label || config.providerInstance)
            : Effect.fail(new Invalid("Bot provider instance is unavailable")),
        ),
      ),
    harnessModels: (user: string, provider: Provider, instanceId: string, workerId = "") =>
      Effect.gen(function* () {
        const instance = (yield* sql<Pick<InstanceRow, "custom_models">>`SELECT custom_models FROM provider_instances
            WHERE harness = ${harnessOf(provider)} AND id = ${instanceId}
              AND (created_by=${user} OR created_by IS NULL)`.pipe(jsonRows(sql, "custom_models")))[0];

        if (!instance) return yield* Effect.fail(new Invalid("choose an existing provider instance"));

        const profiles = yield* catalogs(
          user,
          create(bots.BotConfigurationSchema, { provider, providerInstance: instanceId, workerId }),
        );

        const models = profiles
          .flatMap((p) => p.models)
          .filter((m) => !m.hidden)
          .map((m) => ({
            id: m.id,
            name: m.displayName || m.id,
            default: m.isDefault,
            efforts: m.efforts,
            default_effort: m.defaultEffort,
          }));

        for (const id of instance.custom_models)
          if (!models.some((m) => m.id === id))
            models.push({ id, name: id, default: false, efforts: [], default_effort: "" });

        return [...new Map(models.map((m) => [m.id, m])).values()];
      }),
    archive: (user: string, id: string, archived: boolean) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockModuleAdmission(sql, user);

          if (archived) yield* journal.lock(sql, user);
          yield* owned(user, id, true);

          const row =
            (yield* sql<BotRow>`UPDATE bots SET archived_at = ${botTime(sql, archived ? new Date() : null)}, status_line = '', revision = revision + 1, updated_at = ${databaseNow(sql)} WHERE id = ${id} RETURNING *, CAST(revision AS TEXT) AS revision, CAST(last_read_seq AS TEXT) AS last_read_seq`.pipe(
              botRows(sql),
            ))[0]!;

          const workers = archived ? yield* stopTurns(user, id, "Bot archived") : [];
          const settings = archived ? yield* unpinBot(sql, journal, user, id) : undefined;

          return { bot: botView(row), workers, settings };
        }),
      ),
    createFromBot: (user: string, turn: BotTurn, call: StoredCall) =>
      Effect.gen(function* () {
        yield* creationHop(turn.hops);
        const creator = yield* active(user, turn.bot_id, true);
        const own = botConfiguration(creator);

        const card =
          (yield* sql<ApprovalRow>`SELECT * FROM bot_approvals WHERE id = ${call.id} AND bot_id = ${turn.bot_id} AND turn_id = ${turn.id}`.pipe(
            approvalRows(sql),
          ))[0];

        let proposal: bots.BotConfiguration | undefined;

        if (card) {
          if (card.status === "approved" && !card.allowed_by_rule && card.proposed_bot)
            proposal = fromJson(bots.BotConfigurationSchema, card.proposed_bot);
        } else if (own.approvalPolicy === "full_access") {
          proposal = yield* Effect.try({
            try: () => proposedBot(call.arguments, own),
            catch: (error) => (error instanceof Invalid ? error : new Invalid("invalid bot configuration")),
          });
        }

        if (!proposal)
          return yield* Effect.fail(new Invalid("creating a bot requires user approval of its configuration"));
        const saved = yield* save(user, proposal, { requestId: call.id });
        yield* sql`UPDATE bots SET created_by_bot_id = ${creator.id}, created_by_bot_name = ${own.name} WHERE id = ${saved.id}`;

        return { id: saved.id, name: saved.configuration!.name };
      }),
    list: (user: string, includeArchived = false) => listBots(sql, user, includeArchived),
    remove: (user: string, id: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          // Slack ingest locks the account before its conversations and never locks the bot.
          // Serialize admission before acquiring the rows needed to retire those conversations.
          yield* lockModuleChanges(sql, user);
          yield* journal.lock(sql, user);
          const bot = yield* owned(user, id, true);

          if (bot.moved_to) return yield* Effect.fail(new Invalid("this bot is moving to another computer"));
          yield* sql`UPDATE bots SET deleted_at = ${databaseNow(sql)}, status_line = '', revision = revision + 1,
            updated_at = ${databaseNow(sql)} WHERE id = ${id}`;
          const workers = yield* stopTurns(user, id, "Bot deleted");
          const settings = yield* unpinBot(sql, journal, user, id);
          yield* retireBotResources(sql, user, id);

          return { workers, settings };
        }),
      ),
  };
}

/** A bot editing its own configuration (update_self). */
export function botSelfUpdate(sql: SqlClient.SqlClient, core: BotCore) {
  const { owned, save } = core;

  return {
    updateSelf: (user: string, turn: BotTurn, call: StoredCall) =>
      Effect.gen(function* () {
        const args = call.arguments;

        const fields = {
          name: "name",
          shape: "shape",
          color: "color",
          instructions: "instructions",
          model: "model",
          effort: "effort",
          provider_instance: "providerInstance",
          approval_policy: "approvalPolicy",
        } as const;

        const allowed = [...Object.keys(fields), "provider", "append_instructions"];
        const given = new Map<string, string>();

        for (const [key, value] of Object.entries(args))
          if (allowed.includes(key) && Predicate.isString(value)) given.set(key, value);

        if (!given.size || given.size !== Object.keys(args).length)
          return yield* Effect.fail(new Invalid("update_self accepts only your own supported setting fields"));

        if (Object.hasOwn(args, "instructions") && Object.hasOwn(args, "append_instructions"))
          return yield* Effect.fail(new Invalid("use instructions or append_instructions, not both"));

        const requestedPolicy = given.get("approval_policy");

        if (requestedPolicy !== undefined && !["safe", "always", "full_auto"].includes(requestedPolicy))
          return yield* Effect.fail(new Invalid("approval_policy must be safe, always or full_auto"));

        const row = yield* owned(user, turn.bot_id, true);
        const before = botConfiguration(row);

        if (
          ["model", "effort", "provider", "provider_instance", "approval_policy"].some((k) => Object.hasOwn(args, k))
        ) {
          const [card] = yield* sql<{
            approved: boolean | number;
          }>`SELECT status = 'approved' AND allowed_by_rule IS NULL AS approved FROM bot_approvals
            WHERE id = ${call.id} AND bot_id = ${turn.bot_id} AND turn_id = ${turn.id}`;

          const allowed = card ? Boolean(card.approved) : before.approvalPolicy === "full_access";

          if (!allowed)
            return yield* Effect.fail(new Invalid("changing model, effort or approval policy requires user approval"));
        }

        if (given.has("name") || given.has("instructions") || given.has("append_instructions"))
          yield* requireOwnerBotTurn(sql, user, turn);

        const next = create(bots.BotConfigurationSchema, { ...before });

        for (const [arg, field] of Object.entries(fields)) {
          const value = given.get(arg);

          if (value !== undefined) next[field] = value;
        }

        const provider = given.get("provider");
        const appended = given.get("append_instructions");

        if (provider !== undefined) {
          if (!["claude", "codex", "grok"].includes(provider))
            return yield* Effect.fail(new Invalid("unknown provider"));
          next.provider = providerOf(provider);
        }

        if (appended !== undefined) next.instructions = [before.instructions, appended].filter(Boolean).join("\n");
        const saved = (yield* save(user, next, { id: turn.bot_id })).configuration!;

        const labels = [
          ["name", "name"],
          ["shape", "shape"],
          ["color", "colour"],
          ["instructions", "instructions"],
          ["model", "model"],
          ["effort", "reasoning effort"],
          ["providerInstance", "provider instance"],
          ["approvalPolicy", "approval policy"],
          ["provider", "provider"],
        ] as const satisfies readonly (readonly [keyof bots.BotConfiguration, string])[];

        const changes = labels.flatMap(([field, label]) => {
          const previous = String(before[field] ?? "");
          const after = String(saved[field] ?? "");

          return previous === after ? [] : [{ field: label, before: previous, after }];
        });

        const text = changes
          .map((c) =>
            c.field === "name"
              ? `${before.name} changed its name to ${c.after}`
              : `${saved.name} updated its ${c.field}`,
          )
          .join(". ");

        if (changes.length)
          yield* sql`INSERT INTO bot_messages(id, bot_id, turn_id, message_key, sender_id, recipient_id, kind, text)
        VALUES (${uuid()}, ${turn.bot_id}, ${turn.id}, ${`self:${call.id}`}, 'self', 'user', 'event', ${text})
        ON CONFLICT(turn_id, message_key) DO NOTHING`;

        return { updated: true, changes };
      }),
  };
}
