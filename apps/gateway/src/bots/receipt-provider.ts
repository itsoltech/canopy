import { Option, Schema } from "effect";
import { redactConnector } from "../connectors/oauth.ts";
import { listMcpTools, withMcp } from "./mcp.ts";
import { receiptReader, validReference } from "./receipt-scope.ts";
import type { McpConnection } from "./types.ts";

export type ReceiptQuery =
  | { kind: "booking"; reference: string }
  | { kind: "payment"; reference: string; merchant: string; checkoutUrl: string; amount: string; currency: string };

const record = {
  reference: Schema.String,
  receipt_id: Schema.String,
  status: Schema.String,
};

const envelope = Schema.Struct({
  nonce: Schema.String,
  receipts: Schema.Array(
    Schema.Union([
      Schema.Struct({ ...record, kind: Schema.Literal("booking") }),
      Schema.Struct({
        ...record,
        kind: Schema.Literal("payment"),
        merchant: Schema.String,
        checkout_url: Schema.String,
        amount: Schema.String,
        currency: Schema.String,
      }),
    ]),
  ),
});

const decode = Schema.decodeUnknownOption(envelope, { onExcessProperty: "error" });

export type Outcome = "pending" | "conflicting" | "duplicate" | "unavailable" | "self_reported" | "not_found";

export function unverified(status: Outcome) {
  return { verified: false, status };
}

function classify(query: ReceiptQuery, nonce: string, result: typeof envelope.Type | undefined, server: McpConnection) {
  if (!result || result.nonce !== nonce) return unverified("unavailable");
  const rows = result.receipts;

  for (const row of rows) {
    if (
      row.kind !== query.kind ||
      row.reference !== query.reference ||
      (query.kind === "payment" &&
        row.kind === "payment" &&
        (row.merchant !== query.merchant ||
          row.checkout_url !== query.checkoutUrl ||
          row.amount !== query.amount ||
          row.currency !== query.currency))
    )
      return unverified("conflicting");

    if (
      !validReference(row.receipt_id) ||
      redactConnector(row.receipt_id, { headers: server.headers }) !== row.receipt_id
    )
      return unverified("unavailable");
  }

  const item = rows[0];

  if (!item) return unverified(query.kind === "payment" ? "self_reported" : "not_found");

  if (rows.some((row) => row.status !== item.status)) return unverified("conflicting");

  if (rows.length !== 1) return unverified("duplicate");

  if (item.status === "pending") return unverified("pending");

  if (item.status !== (query.kind === "payment" ? "paid" : "confirmed")) return unverified("conflicting");

  return { verified: true, status: "verified", provider_status: item.status, receipt_id: item.receipt_id };
}

// Only the order reference crosses this boundary. In particular the service cannot simply
// echo a proposed amount or merchant. Never parse textual content as evidence.
export async function readReceipt(server: McpConnection, query: ReceiptQuery, current: () => Promise<void>) {
  const limit = new AbortController();
  const signal = AbortSignal.any([limit.signal, AbortSignal.timeout(20_000)]);

  return withMcp(
    server,
    signal,
    async (client) => {
      const tools = (await listMcpTools(client, server, signal)).filter((t) => t.remoteName === receiptReader);

      if (tools.length !== 1 || !tools[0]?.readOnly || tools[0].dangerous) return unverified("unavailable");

      await current();
      signal.throwIfAborted();
      const nonce = crypto.randomUUID();

      const result = await client.callTool(
        {
          name: receiptReader,
          arguments: { kind: query.kind, reference: query.reference, nonce },
        },
        undefined,
        { signal, timeout: 15_000 },
      );

      if (result.isError || !result.structuredContent) return unverified("unavailable");

      return classify(query, nonce, Option.getOrUndefined(decode(result.structuredContent)), server);
    },
    "tools/call",
    () => limit.abort(),
  ).catch(() => unverified("unavailable"));
}
