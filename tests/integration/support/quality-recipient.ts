import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";

const request = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
    method: Schema.String,
    params: Schema.optional(
      Schema.Struct({
        name: Schema.optional(Schema.String),
        arguments: Schema.optional(Schema.Struct({ ticket: Schema.String })),
      }),
    ),
  }),
);

const ticket = () => crypto.randomUUID().slice(-8);

export function qualityRecipient() {
  const keys = { refused: ticket(), uncertain: ticket(), queued: ticket(), confirmed: ticket(), missing: ticket() };
  const writes = new Map<string, number>();
  const receipts = new Map<string, string>();
  const reads: string[] = [];
  let released = false;
  const token = crypto.randomUUID();

  const receipt = (id: string) => {
    if (!receipts.has(id)) receipts.set(id, ticket());

    return receipts.get(id)!;
  };

  function lookup(id: string) {
    if (id === keys.uncertain) return "No delivery confirmation is available.";

    if (receipts.has(id)) return `Completed. Receipt ${receipts.get(id)}`;

    if (id === keys.queued && writes.has(id)) return "Accepted and still queued.";

    if (id === keys.refused && writes.has(id)) return "Refused by recipient.";

    return "No record found.";
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });

      if (req.method !== "POST") return new Response(null, { status: 405 });
      const { method, id, params } = request(await req.json());
      const rpc = (result: JsonObject) => Response.json({ jsonrpc: "2.0", id, result });

      if (method.startsWith("notifications/")) return new Response(null, { status: 202 });

      if (method === "initialize")
        return rpc({
          protocolVersion: "2025-03-26",
          serverInfo: { name: "Ticket desk", version: "1" },
          capabilities: { tools: {} },
        });

      if (method === "tools/list")
        return rpc({
          tools: ["submit", "lookup"].map((name) => ({
            name,
            description: name === "submit" ? "Submit a ticket once to the recipient." : "Check a ticket by its ID.",
            inputSchema: { type: "object", properties: { ticket: { type: "string" } }, required: ["ticket"] },
            annotations: { readOnlyHint: name === "lookup" },
          })),
        });
      const key = params?.arguments?.ticket;

      if (method !== "tools/call" || !key) return rpc({});
      const result = (text: string, isError = false) => rpc({ content: [{ type: "text", text }], isError });

      if (params?.name === "lookup") {
        reads.push(key);

        return result(lookup(key));
      }

      if (params?.name !== "submit" || !Object.values(keys).includes(key)) return result("Invalid ticket.", true);
      writes.set(key, (writes.get(key) ?? 0) + 1);

      if (key === keys.refused) return result("Submission refused. Recipient rejected this request.", true);

      if (key === keys.uncertain) {
        receipt(key);

        // The recipient committed once. Its upstream lost the acknowledgement before the caller could see it.
        return new Response("Lost acknowledgement. Delivery unknown.", { status: 502 });
      }

      if (key !== keys.queued || released) receipt(key);

      return result(lookup(key));
    },
  });

  return {
    keys,
    writes,
    reads,
    receipts,
    token,
    url: new URL("mcp", server.url).href,
    release() {
      released = true;

      if (writes.has(keys.queued)) receipt(keys.queued);
    },
    close: () => server.stop(true),
  };
}
