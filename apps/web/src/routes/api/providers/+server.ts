import { error, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { bffTarget } from "@canopy/domain/bff-target";
import { call, clientPreferencesScope } from "#lib/server/gateway.ts";
import { providerGatewayHeader } from "#lib/features/providers/provider-calls.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/** Every global provider instance with its state per worker (secrets only as "set"). */
export const GET: RequestHandler = async ({ request }) => {
  const target = bffTarget();
  const gatewayScope = clientPreferencesScope();
  const expected = request.headers.get(providerGatewayHeader);

  if (expected !== null && expected !== gatewayScope) error(409, "The gateway changed. Reopen provider settings.");
  const instances = await call((api) => api.listProviderInstances({}));

  if (bffTarget() !== target) error(409, "The gateway changed. Reopen provider settings.");

  return json(Object.assign({ gatewayScope }, encode(ui.ListProviderInstancesResponseSchema, instances)));
};
