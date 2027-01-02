import { Schema } from "effect";
import { read, tool, write } from "./tools-definition.ts";
import { byWebhook, createInput, updateInput } from "./webhooks/inputs.ts";

// These operations are local to the authenticated OAuth grant. They expose no additional UI RPCs.
export const webhookTools = [
  tool(
    "create_webhook",
    "Send selected thread events to a trusted public HTTPS receiver. Notifications include the assistant's final answer (up to 32 KiB), working directory and pending questions or approvals. Defaults to HMAC-SHA256 with a generated secret returned once. Choose bearer for a static sender key or none for unsigned requests.",
    undefined,
    createInput,
    (args, _api, signal, access) => access.service.create(access, args, signal),
    write,
  ),
  tool(
    "list_webhooks",
    "List this authorization's subscriptions with their URL origins and latest delivery receipts. Secrets and private URL paths are omitted.",
    undefined,
    Schema.Record(Schema.String, Schema.Never),
    (_args, _api, _signal, access) => access.service.list(access),
    read,
  ),
  tool(
    "update_webhook",
    "Change a webhook owned by this authorization. Events and filters replace the corresponding values. Use an empty filters object to clear filters. Disabling or changing the destination, filters, events, secret or expiry cancels queued deliveries.",
    undefined,
    updateInput,
    (args, _api, signal, access) => access.service.update(access, args, signal),
    { destructiveHint: true },
  ),
  tool(
    "delete_webhook",
    "Delete a webhook, its queued deliveries and retained receipts for this authorization.",
    undefined,
    byWebhook,
    ({ webhookId }, _api, _signal, access) => access.service.delete(access, webhookId),
    { destructiveHint: true },
  ),
  tool(
    "test_webhook",
    "Send one webhook.test POST using the configured authentication without thread content. Returns HTTP status and latency in milliseconds. Does not consume oneShot.",
    undefined,
    byWebhook,
    ({ webhookId }, _api, signal, access) => access.service.test(access, webhookId, signal),
    write,
  ),
];
