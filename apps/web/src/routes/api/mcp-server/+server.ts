import { error, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain";
import { bffTarget } from "@canopy/domain/bff-target";
import { Schema } from "effect";
import { readBody } from "#lib/server/body.ts";
import { call, clientPreferencesScope } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const UpdateBody = Schema.Struct({
  enabled: Schema.Boolean,
  origin: Schema.String,
  port: Schema.Union([Schema.Literal(0), Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 }))]),
  exposure: Schema.optionalKey(Schema.Literals(["proxy", "tailscale"])),
  listenHost: Schema.optionalKey(Schema.String),
  tailscalePort: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65535 }))),
});

const AuthorizationBody = Schema.Struct({
  action: Schema.Literals(["approve", "reject", "revoke"]),
  id: Schema.NonEmptyString,
});

function reply(status: ui.ExternalMcpStatus) {
  const tailscale = status.tailscale && {
    ...status.tailscale,
    error: safeFailureDetail(status.tailscale.error),
    unavailable: safeFailureDetail(status.tailscale.unavailable),
  };

  return json(encode(ui.ExternalMcpStatusSchema, { ...status, error: safeFailureDetail(status.error), tailscale }), {
    headers: { "cache-control": "no-store" },
  });
}

function requireCurrentGateway(url: URL, target = bffTarget()) {
  if (target !== bffTarget() || url.searchParams.get("gateway") !== clientPreferencesScope())
    error(409, "The gateway changed. Reopen MCP server settings and try again.");
}

export const GET: RequestHandler = async ({ url }) => {
  requireCurrentGateway(url);

  return reply(await call((api) => api.getExternalMcp({})));
};

export const PUT: RequestHandler = async ({ request, url }) => {
  const target = bffTarget();
  const body = await readBody(request, UpdateBody, "Check the MCP server settings and try again.");
  requireCurrentGateway(url, target);

  return reply(await call((api) => api.updateExternalMcp(body)));
};

export const POST: RequestHandler = async ({ request, url }) => {
  const target = bffTarget();
  const body = await readBody(request, AuthorizationBody, "Refresh MCP server settings and choose an app or request.");
  requireCurrentGateway(url, target);

  return reply(await call((api) => api.manageExternalMcpAuthorization(body)));
};
