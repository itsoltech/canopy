import { ui } from "@canopy/contracts";
import { bffTarget } from "@canopy/domain/bff-target";
import { error, json } from "@sveltejs/kit";
import { Schema } from "effect";
import { readBody } from "#lib/server/body.ts";
import { callDomains, clientPreferencesScope } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const id = Schema.String.check(Schema.isUUID());
const ids = Schema.mutable(Schema.Array(id));
const provider = Schema.Literals(["codex", "claude", "grok", "antigravity", "acp", "openai", "anthropic"]);

const event = Schema.Literals([
  "turn.completed",
  "turn.failed",
  "turn.interrupted",
  "interaction.created",
  "thread.archived",
]);

const events = Schema.mutable(Schema.Array(event));

const filters = Schema.Struct({
  projectIds: Schema.optionalKey(ids),
  threadIds: Schema.optionalKey(ids),
  onlyMainThreads: Schema.optionalKey(Schema.Boolean),
  createdByMcp: Schema.optionalKey(Schema.Boolean),
  providers: Schema.optionalKey(Schema.mutable(Schema.Array(provider))),
});

const settings = {
  enabled: Schema.optionalKey(Schema.Boolean),
  filters: Schema.optionalKey(filters),
  authType: Schema.optionalKey(Schema.Literals(["hmac_sha256", "bearer", "none"])),
  secret: Schema.optionalKey(Schema.NonEmptyString),
  signatureHeader: Schema.optionalKey(Schema.NonEmptyString),
  oneShot: Schema.optionalKey(Schema.Boolean),
  expiresAt: Schema.optionalKey(Schema.String),
};

const Body = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({ action: Schema.Literals(["delete", "test", "logs", "rotate"]), webhookId: id }),
  Schema.Struct({
    action: Schema.Literal("create"),
    name: Schema.NonEmptyString,
    url: Schema.NonEmptyString,
    events: events.check(Schema.isMinLength(1)),
    ...settings,
  }),
  Schema.Struct({
    action: Schema.Literal("update"),
    webhookId: id,
    name: Schema.optionalKey(Schema.NonEmptyString),
    url: Schema.optionalKey(Schema.NonEmptyString),
    events: Schema.optionalKey(events),
    ...settings,
  }),
]);

export const POST: RequestHandler = async ({ request, url, setHeaders }) => {
  setHeaders({ "cache-control": "private, no-store" });
  const target = bffTarget();

  // Schema errors may contain the receiver URL or secret.
  const body = await readBody(
    request,
    Body,
    "Canopy couldn’t read the request. Check the webhook settings and try again.",
  );

  if (target !== bffTarget() || url.searchParams.get("gateway") !== clientPreferencesScope())
    error(409, "The gateway changed. Reopen Webhooks and try again.");

  const result = await callDomains(({ connectors }) => connectors.manageWebhooks(body, { signal: request.signal }));

  return json(encode(ui.ManageWebhooksResponseSchema, result));
};
