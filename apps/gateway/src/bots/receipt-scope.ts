import type { AccountRow } from "../connectors/records.ts";
import type { BotAccess } from "./store-access.ts";
import type { JsonObject } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { isUuid } from "../store/uuid.ts";
import { requiredString } from "./json.ts";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { newerInput } from "./pending-source.ts";
import type { BotTurn } from "./types.ts";
import type { VaultPlan } from "./vault-input.ts";

export const receiptReader = "canopy_read_receipt_v1";

export const validReference = (value: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value);

export function paymentReceipt(args: JsonObject) {
  if (args["receipt_account_id"] === undefined && args["order_reference"] === undefined) return {};

  const receiptAccountId = requiredString(args, "receipt_account_id", 36);
  const orderReference = requiredString(args, "order_reference", 80);

  if (!isUuid(receiptAccountId) || !validReference(orderReference) || args["order_reference"] !== orderReference)
    throw new Invalid("Use the receipt account ID and the exact public order reference.");

  return { receiptAccountId, orderReference };
}

// Require a whole reference, never a prefix of another order. Quotes delimit account names
// independently of punctuation within a name. The owner can also supply the exact account ID.
export function mentions(text: string, reference: string) {
  return text.split(/[^\p{L}\p{N}_-]+/u).includes(reference);
}

function namesAccount(text: string, id: string, name: string) {
  return mentions(text, id) || [`„${name}”`, `"${name}"`, `“${name}”`].some((quoted) => text.includes(quoted));
}

export function ownerReceiptInput(sql: SqlClient.SqlClient, turn: BotTurn) {
  return sql<{ text: string }>`SELECT m.text FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id
    WHERE t.id=${turn.id} AND t.bot_id=${turn.bot_id} AND ${ownerBotInput(sql)} AND m.text=t.input AND t.steer_target_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM bot_messages later WHERE ${newerInput(sql)})
      AND CAST(m.quotes AS TEXT)='[]' AND CAST(m.attachments AS TEXT)='[]'`;
}

export function supportsReceipts(store: BotAccess["connections"], row: AccountRow) {
  if (
    row.status !== "connected" ||
    row.connector_type !== "custom" ||
    row.transport !== "http" ||
    row.auth_kind !== "headers" ||
    !row.credentials ||
    Object.keys(row.legacy_headers).length
  )
    return false;
  const readers = store.tools(row).filter((t) => t.remoteName === receiptReader);

  return readers.length === 1 && readers[0]?.accountId === row.id && readers[0].readOnly;
}

export function designatedAccount(core: BotAccess, owner: string, botId: string, text: string, id: string) {
  return Effect.gen(function* () {
    const store = core.connections;
    const accounts = yield* store.list(owner, { botId }, true);
    const matches = accounts.filter((a) => namesAccount(text, a.id, a.name));

    if (matches.length !== 1 || matches[0]?.id !== id)
      return yield* Effect.fail(
        new Invalid("Name one tested, authenticated receipt connector in quotes or give its account ID."),
      );

    const row = yield* store.authorize({ userId: owner, accountId: id, botId });

    if (row.id !== id || !supportsReceipts(store, row))
      return yield* Effect.fail(new Invalid("Test a compatible read-only receipt connector first."));

    const { headers } = yield* store.credentials(row);
    const auth = new Headers(headers).get("authorization");

    if (!auth || !/^Bearer [A-Za-z0-9._~+/-]+=*$/i.test(auth) || Object.keys(headers).length !== 1)
      return yield* Effect.fail(new Invalid("Use a receipt connector with a dedicated bearer token."));

    const server = {
      id,
      name: row.name,
      url: row.url,
      transport: row.transport,
      enabled: true,
      headers: { Authorization: auth },
    };

    return { server, revision: String(row.revision) };
  });
}

// Persist the account revision on the actual owner card. Reconnecting, editing grants or
// replacing credentials cannot silently migrate a pending checkout to a different issuer.
export function bindReceipt(sql: SqlClient.SqlClient, owner: string, turn: BotTurn, plan: VaultPlan, core: BotAccess) {
  return Effect.gen(function* () {
    const { receiptAccountId, orderReference, checkoutUrl, purpose } = plan.details;

    if (!receiptAccountId && !orderReference) return plan.details;
    const [input] = yield* ownerReceiptInput(sql, turn);

    if (
      !input ||
      !receiptAccountId ||
      !orderReference ||
      !validReference(orderReference) ||
      !mentions(input.text, orderReference) ||
      !(mentions(purpose, orderReference) || new URL(checkoutUrl).pathname.split("/").includes(orderReference))
    )
      return yield* Effect.fail(
        new Invalid("Use the owner's exact order reference in the checkout path or payment description."),
      );

    const account = yield* designatedAccount(core, owner, turn.bot_id, input.text, receiptAccountId);

    const previous = yield* sql`SELECT 1 FROM personal_vault_requests
      WHERE owner_user_id=${owner} AND operation='payment' AND status='reported'
        AND details->>'receiptAccountId'=${receiptAccountId} AND details->>'orderReference'=${orderReference} LIMIT 1`;

    if (previous.length) return yield* Effect.fail(new Invalid("This payment was already reported. Do not retry it."));

    return { ...plan.details, receiptRevision: account.revision };
  });
}
