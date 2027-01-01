import { Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { ownerBotInput } from "../messengers/owner-input.ts";
import { vaultReceipt } from "../messengers/private-bot-run.ts";
import { Invalid } from "../store/errors.ts";
import { designatedAccount, mentions, ownerReceiptInput, receiptReader, validReference } from "./receipt-scope.ts";
import type { ReceiptQuery } from "./receipt-provider.ts";
import { isSqlite } from "./storage.ts";
import type { BotAccess } from "./store-access.ts";
import { authorizedStoredCall } from "./tool-origin.ts";
import type { BotTurn, StoredCall } from "./types.ts";
import { vaultDecision } from "./vault-continuation.ts";

type Client = SqlClient.SqlClient;

const unavailable = () => new Invalid("Use the original owner request and an authorized receipt connector.");

type Checkout = {
  account: string | null;
  revision: string | null;
  reference: string | null;
  merchant: string;
  amount: string;
  currency: string;
  checkoutUrl: string;
  original: string;
};

// A model-supplied request ID only selects a card. Resolve the real payment from the private
// input, the platform receipt for that card and the owner's recorded report.
function checkout(sql: Client, core: BotAccess, owner: string, turn: BotTurn, requestId: string) {
  return Effect.gen(function* () {
    const decision = yield* vaultDecision(sql, owner, turn);

    if (decision !== undefined && (decision?.id !== requestId || decision.status !== "reported"))
      return yield* Effect.fail(unavailable());

    const [order] = yield* sql<Checkout>`
      SELECT r.details->>'receiptAccountId' AS account,r.details->>'receiptRevision' AS revision,
        r.details->>'orderReference' AS reference,r.details->>'merchant' AS merchant,
        r.details->>'amount' AS amount,r.details->>'currency' AS currency,
        r.details->>'checkoutUrl' AS checkoutUrl,m.text AS original
      ${vaultReceipt(sql)} JOIN bot_messages m ON m.turn_id=t.id
      WHERE r.id=${requestId} AND r.bot_id=${turn.bot_id} AND r.owner_user_id=${owner}
        AND r.operation='payment' AND r.status='reported' AND t.status='completed'
        AND ${ownerBotInput(sql)} AND m.text=t.input
        AND c.arguments->>'receipt_account_id' IS r.details->>'receiptAccountId'
        AND c.arguments->>'order_reference' IS r.details->>'orderReference'
        AND c.arguments->>'merchant'=r.details->>'merchant' AND c.arguments->>'currency'=r.details->>'currency'
        AND c.arguments->>'amount'=r.details->>'amount'
        AND c.arguments->>'purpose'=r.details->>'purpose'
        AND (c.arguments->>'checkout_url'=r.details->>'checkoutUrl' OR (c.arguments->>'checkout_url'=r.origin AND r.details->>'checkoutUrl'=r.origin||'/'))
        AND EXISTS(SELECT 1 FROM audit_log l WHERE l.target_type='personal_vault' AND l.target_id=r.id
          AND l.actor_user_id=r.owner_user_id AND l.action='vault_reported' AND l.details->>'botId'=r.bot_id)`;

    if (!order) return yield* Effect.fail(unavailable());
    const input = decision ? order.original : (yield* ownerReceiptInput(sql, turn))[0]?.text;

    if (!input || !(mentions(input, requestId) || (order.reference && mentions(input, order.reference))))
      return yield* Effect.fail(unavailable());

    if (!order.account && !order.reference) return undefined;

    if (!order.account || !order.revision || !order.reference || !validReference(order.reference))
      return yield* Effect.fail(unavailable());

    const account = yield* designatedAccount(core, owner, turn.bot_id, order.original, order.account);

    if (account.revision !== order.revision) return yield* Effect.fail(unavailable());

    if (!decision && !mentions(input, requestId))
      yield* designatedAccount(core, owner, turn.bot_id, input, order.account);

    const query: ReceiptQuery = {
      kind: "payment",
      reference: order.reference,
      merchant: order.merchant,
      checkoutUrl: order.checkoutUrl,
      amount: order.amount,
      currency: order.currency,
    };

    return { account, query };
  });
}

const paymentArgs = Schema.decodeUnknownOption(Schema.Struct({ request_id: Schema.String.check(Schema.isUUID()) }), {
  onExcessProperty: "error",
});

const bookingArgs = Schema.decodeUnknownOption(
  Schema.Struct({ account_id: Schema.String.check(Schema.isUUID()), reference: Schema.String }),
  { onExcessProperty: "error" },
);

function resolveRequest(sql: Client, core: BotAccess, owner: string, live: BotTurn, call: StoredCall) {
  return Effect.gen(function* () {
    const saved = yield* authorizedStoredCall(sql, live, call);

    if (saved.tool.name === "verify_payment") {
      const args = Option.getOrUndefined(paymentArgs(saved.arguments));

      if (!args) return yield* Effect.fail(unavailable());

      return yield* checkout(sql, core, owner, live, args.request_id);
    }

    const args = Option.getOrUndefined(bookingArgs(saved.arguments));
    const [input] = yield* ownerReceiptInput(sql, live);

    if (
      !input ||
      saved.tool.name !== "verify_booking" ||
      !args ||
      !validReference(args.reference) ||
      !mentions(input.text, args.reference)
    )
      return yield* Effect.fail(unavailable());

    const { account_id: id, reference } = args;
    const account = yield* designatedAccount(core, owner, live.bot_id, input.text, id);
    const query: ReceiptQuery = { kind: "booking", reference };

    return { account, query };
  });
}

export function receiptPlan(
  sql: Client,
  core: BotAccess,
  owner: string,
  turn: BotTurn,
  call: StoredCall,
  outcome?: string,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      if (!isSqlite(sql)) return yield* Effect.fail(unavailable());
      const live = yield* core.fenced(turn, owner);
      const plan = yield* resolveRequest(sql, core, owner, live, call);

      if (!plan) return undefined;

      const { account, query } = plan;
      const source = { userId: owner, accountId: account.server.id, botId: turn.bot_id };

      if (outcome) yield* core.connections.audit(source, receiptReader, outcome);

      return { ...account, query };
    }),
  );
}
