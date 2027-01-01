import { browserReportTurn } from "./browser-report.ts";
import { connectorReadScope } from "./connector-continuation.ts";
import type { ContinuationTurn } from "./pending-source.ts";
import { vaultDecision, vaultSessionTurn } from "./vault-continuation.ts";
import { operationRecovery } from "./store-operations.ts";
import { markOwnerContext } from "../messengers/run-context-grant.ts";
import { uuidSet, rowLock, jsonObjectFunction, databaseNow } from "./storage.ts";
import { Provider, type RunBotTurn } from "@canopy/contracts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { activeChannelTurn, lockChannelAccount } from "../messengers/conversation-access.ts";
import { botSourceFileAvailable } from "../messengers/store-inbound-files.ts";
import {
  botConversationAccessKey,
  ownerContextKey,
  lockBotConversationAccess,
  OWNER_CONTEXT_PREFIX,
} from "./conversation-access-key.ts";
import { sharedBotTurn } from "../messengers/shared-origin.ts";
import { trustedBotRun } from "../messengers/trusted-bot-run.ts";
import { sharedHistoryReferences } from "./shared-history.ts";
import { sharedHistoryCursor } from "./shared-history-cursor.ts";
import type { BotTurn } from "./types.ts";
import type { BotAccess } from "./store-access.ts";

type AdmissionTurn = Pick<BotTurn, "id" | "bot_id" | "handoff_configuration" | "conversation_id">;

const HISTORY_CHANGED = "BOT_HISTORY_CHANGED";

/** Releasing the lease sends the original user request back through normal context assembly. */
export function refreshBotHistory(sql: SqlClient.SqlClient, access: BotAccess, turn: BotTurn) {
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* access.fenced(turn);

      const removed = yield* sql`DELETE FROM bot_harness_turns WHERE turn_id=${turn.id} AND command_id IN (
        SELECT c.id FROM worker_commands c WHERE c.status='failed'
        AND c.delivered_epoch IS NULL AND c.result->>'errorCode'=${HISTORY_CHANGED}) RETURNING turn_id`;

      if (removed.length)
        yield* sql`UPDATE bot_turns SET lease_until=${databaseNow(sql)}, lease_token=NULL WHERE id=${turn.id}`;
    }),
  );
}

export class BotHistoryChanged extends Error {
  static readonly code = HISTORY_CHANGED;
}

function currentFiles(sql: SqlClient.SqlClient, turn: AdmissionTurn, input: RunBotTurn) {
  if (!turn.conversation_id || !input.attachments.length) return Effect.succeed(true);

  return sql`SELECT 1 FROM attachments a JOIN bot_turns t ON t.id=a.bot_turn_id AND t.bot_id=a.bot_id
    WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id}
      AND a.id IN (${uuidSet(
        sql,
        input.attachments.map((file) => file.attachmentId),
      )}) AND NOT ${botSourceFileAvailable(sql)} LIMIT 1`.pipe(Effect.map((rows) => rows.length === 0));
}

/** A change of profile or worker during context assembly must not redirect a live call. */
function currentVoice(sql: SqlClient.SqlClient, input: RunBotTurn) {
  if (input.provider !== Provider.CODEX || input.conversationId || input.room) return Effect.succeed(false);

  return sql`SELECT 1 FROM bot_turns t JOIN bots b ON b.id=t.bot_id JOIN bot_harness_turns h ON h.turn_id=t.id
    WHERE t.id=${input.turnId} AND t.client_request_id='voice:' || t.id AND t.conversation_id IS NULL
      AND t.status='running' AND t.lease_until>${databaseNow(sql)} AND b.provider='codex'
      AND b.provider_instance=${input.profileId} AND b.configuration->>'workerId'=CAST(h.worker_id AS TEXT)`.pipe(
    Effect.map((rows) => rows.length > 0),
  );
}

/** Called under a transaction before marking the first attempt and again at the actual link handoff.
 * A declined first attempt can rebuild. An attempted command has an unknown outcome and cannot be replayed as new. */
export function admitBotCommand(sql: SqlClient.SqlClient, commandId: string, input: RunBotTurn, handoff: boolean) {
  return Effect.gen(function* () {
    const [turn] = yield* sql<
      AdmissionTurn & ContinuationTurn & { owner: string; worker_id: string }
    >`SELECT t.id,t.bot_id,t.hops,t.client_request_id,t.input,t.handoff_configuration,t.conversation_id,b.owner_user_id AS owner,h.worker_id FROM bot_harness_turns h
      JOIN bot_turns t ON t.id=h.turn_id AND t.bot_id=h.bot_id JOIN bots b ON b.id=t.bot_id
      WHERE h.command_id=${commandId}`;

    if (!turn || turn.id !== input.turnId.toLowerCase() || turn.bot_id !== input.botId.toLowerCase()) return false;

    const cursor =
      input.sharedSession?.parentCursor ??
      (turn.handoff_configuration && input.configurationKey.startsWith("history:")
        ? input.configurationKey.slice("history:".length)
        : undefined);

    const ownerContext = input.configurationKey.startsWith(OWNER_CONTEXT_PREFIX);
    const checksAccess = Boolean(input.sharedSession || ownerContext);

    if (handoff && checksAccess) yield* lockBotConversationAccess(sql, turn.owner, turn.bot_id);

    if (handoff && (cursor || ownerContext)) {
      // Updates to subscriptions, account credentials and channel messages serialize through the account.
      yield* sql`SELECT a.id FROM messenger_accounts a WHERE EXISTS (SELECT 1 FROM bot_channel_routes r
        WHERE r.bot_id=${turn.bot_id} AND r.account_id=a.id) ORDER BY a.id ${rowLock(sql, sql`FOR SHARE OF a`)}`;
    } else if (handoff && turn.conversation_id) yield* lockChannelAccount(sql, turn.conversation_id);

    const eligible = input.sharedSession?.browserReport
      ? sql`${!input.tools.length && !input.conversationId && !ownerContext} AND ${browserReportTurn(sql)}`
      : sql`(${sharedBotTurn(sql)} OR ${vaultSessionTurn(sql)})`;

    // The owner can change instructions while a claimed turn waits for its worker.
    const login = input.sharedSession?.loginContinuation;
    const vault = turn.hops === 1 ? yield* vaultDecision(sql, turn.owner, turn) : undefined;

    const current =
      vault !== null &&
      (turn.hops !== 1 || (yield* connectorReadScope(sql, turn, turn.owner)) !== "") &&
      (!login ||
        (ownerContext &&
          !input.conversationId &&
          vault?.operation === "login" &&
          vault.status === "granted" &&
          vault.worker === turn.worker_id &&
          vault.id === login.grantId));

    const valid = !current
      ? false
      : input.sharedSession
        ? (yield* sql`SELECT 1 FROM bot_turns t WHERE t.id=${turn.id} AND ${eligible}`).length > 0
        : !turn.conversation_id || (yield* activeChannelTurn(sql, turn.id));

    const accessKey = checksAccess ? yield* botConversationAccessKey(sql, turn.owner, turn.bot_id) : "";
    const ownerKey = ownerContext ? ownerContextKey(accessKey) : "";

    const receipts =
      valid && input.configurationKey.includes("/operations/")
        ? yield* operationRecovery(sql, turn.owner, turn, login ? "login" : "history")
        : undefined;

    const operationKey = receipts?.key ?? "";

    if (
      valid &&
      (!login || JSON.stringify(login.operationFingerprints) === JSON.stringify(receipts?.fingerprints ?? [])) &&
      (!input.voiceSessionId || (ownerContext && (yield* currentVoice(sql, input)))) &&
      (!ownerContext || input.configurationKey.startsWith(ownerKey)) &&
      (!input.sharedSession ||
        input.configurationKey === (ownerContext ? ownerKey + turn.id : `${turn.id}/${accessKey}`) + operationKey) &&
      (!checksAccess || (yield* currentFiles(sql, turn, input))) &&
      (!cursor || sharedHistoryCursor(yield* sharedHistoryReferences(sql, turn), turn.id).parentCursor === cursor) &&
      (!ownerContext ||
        (yield* sql`SELECT 1 FROM bot_turns t WHERE t.id=${turn.id}
        AND t.bot_id=${turn.bot_id} AND ${trustedBotRun(sql, undefined, handoff)}`).length > 0)
    ) {
      if (handoff && ownerContext) yield* markOwnerContext(sql, turn.id);

      return true;
    }

    yield* sql`UPDATE worker_commands SET status='failed', completed_at=${databaseNow(sql)}, payload=${new Uint8Array()},
      payload_pruned_at=${databaseNow(sql)}, result=${jsonObjectFunction(sql)}('errorCode',
        CASE WHEN ${valid} AND status='pending' AND delivered_epoch IS NULL THEN CAST(${HISTORY_CHANGED} AS TEXT)
          ELSE 'TURN_NOT_RUNNING' END)
      WHERE id=${commandId} AND status IN ('pending','delivered')`;

    return false;
  });
}
