import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

export type WebhookChange = MessageInitShape<typeof ui.ManageWebhooksRequestSchema> & {
  action: "create" | "update" | "rotate" | "delete" | "test";
};

/** The URL and credentials go only in the POST body. Never cache a response containing a generated secret. */
export async function manageWebhooks(
  gatewayScope: string,
  request: WebhookChange | { action: "list" } | { action: "logs"; webhookId: string },
  signal: AbortSignal,
) {
  const endpoint = `/api/webhooks?gateway=${encodeURIComponent(gatewayScope)}`;
  const body = encode(ui.ManageWebhooksRequestSchema, create(ui.ManageWebhooksRequestSchema, request));
  const result = await requestJson("POST", endpoint, body, 25_000, signal);
  signal.throwIfAborted();

  return decode(ui.ManageWebhooksResponseSchema, result);
}
