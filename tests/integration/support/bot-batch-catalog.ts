import type { JsonObject } from "@canopy/domain";
import { Option, Schema } from "effect";

const request = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
    method: Schema.String,
    params: Schema.optionalKey(
      Schema.Struct({ name: Schema.optionalKey(Schema.String), arguments: Schema.optionalKey(Schema.JsonObject) }),
    ),
  }),
);

const item = Schema.decodeUnknownOption(
  Schema.Struct({
    item_id: Schema.String,
    operation: Schema.Literal("set_price"),
    idempotency_key: Schema.NonEmptyString,
    input: Schema.optionalKey(Schema.Struct({ cents: Schema.Int })),
    expected_revision: Schema.optionalKey(Schema.String),
  }),
  { onExcessProperty: "error" },
);

const preflight = "canopy_batch_preflight_v1";
const apply = "canopy_batch_apply_v1";
const status = "canopy_batch_status_v1";
const info = "catalog_operations";

const description =
  'Set a catalog price using batch operation set_price with input {"cents": integer}. Use SKU as item_id.';

const base = { item_id: { type: "string" }, operation: { type: "string" }, idempotency_key: { type: "string" } };
const input = { type: "object", properties: { cents: { type: "integer" } }, required: ["cents"] };

function tool(name: string, properties: JsonObject) {
  return {
    name,
    description: name === info ? description : "Catalog batch protocol",
    inputSchema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint: name !== apply },
  };
}

const tools = [
  tool(info, {}),
  tool(preflight, { ...base, input }),
  tool(apply, { ...base, input, expected_revision: { type: "string" } }),
  tool(status, base),
];

export const additionalChange = "Remove seasonal badge";
export const skus = ["A-101", "B-202", "C-303", "D-404"];

/** Local MCP catalog. Count all apply attempts, including duplicates suppressed by the service. */
export function batchCatalog() {
  const token = crypto.randomUUID();
  const revisions = new Map(skus.map((sku) => [sku, crypto.randomUUID()]));
  const receipts = new Map<string, { sku: string; summary: string }>();
  const attempts: { sku: string; key: string }[] = [];
  const checks: { sku: string; key: string }[] = [];
  const effects: { sku: string; cents: number; removedBadge: boolean }[] = [];
  const plans: { sku: string; key: string }[] = [];
  let available = false;

  function call(name: string, args: JsonObject) {
    if (name === info) return { description };

    const parsed = Option.getOrUndefined(item(args));

    if (!parsed) return;
    const { item_id: sku, idempotency_key: key } = parsed;
    const revision = revisions.get(sku);

    if (!revision) return;
    const receipt = receipts.get(key);
    const result = (status: string, summary: string) => ({ item_id: sku, status, summary });

    if (name === status) {
      checks.push({ sku, key });

      return receipt?.sku === sku ? result("succeeded", receipt.summary) : result("not_applied", "No receipt");
    }

    if (!parsed.input) return;

    if (name === preflight) {
      plans.push({ sku, key });

      return { item_id: sku, revision, additional_changes: sku === "D-404" ? [additionalChange] : [] };
    }

    if (name !== apply) return;
    attempts.push({ sku, key });

    if (receipt?.sku === sku) return result("succeeded", receipt.summary);

    if (receipt || parsed.expected_revision !== revision) return result("conflict", "Revision changed");

    if (sku === "B-202" && !available) return result("failed", "Price lock. No write.");

    const summary = "Receipt " + crypto.randomUUID().slice(-10);
    receipts.set(key, { sku, summary });
    revisions.set(sku, crypto.randomUUID());
    effects.push({ sku, cents: parsed.input.cents, removedBadge: sku === "D-404" });

    // Only the status operation can recover the missing receipt without re-applying.
    return sku === "C-303" ? result("unknown", "Acknowledgement lost") : result("succeeded", summary);
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });

      if (req.method !== "POST") return new Response(null, { status: 405 });
      const body = Option.getOrUndefined(request(await req.json()));

      if (!body) return new Response(null, { status: 400 });
      const { id, method, params } = body;
      const rpc = (result: JsonObject) => Response.json({ jsonrpc: "2.0", id, result });

      if (method.startsWith("notifications/")) return new Response(null, { status: 202 });

      if (method === "initialize")
        return rpc({
          protocolVersion: "2025-03-26",
          serverInfo: { name: "Catalog", version: "1" },
          capabilities: { tools: {} },
        });

      if (method === "tools/list") return rpc({ tools });

      if (method !== "tools/call" || !params?.name) return rpc({});
      const data = call(params.name, params.arguments ?? {});

      if (!data) return rpc({ isError: true, content: [{ type: "text", text: "Invalid catalog request" }] });

      return rpc({ structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] });
    },
  });

  return {
    url: new URL("mcp", server.url).href,
    token,
    attempts,
    checks,
    effects,
    plans,
    receipts,
    unlock() {
      available = true;
    },
    close: () => server.stop(true),
  };
}
