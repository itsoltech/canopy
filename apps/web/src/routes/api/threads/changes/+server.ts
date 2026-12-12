import { error, json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call, clientPreferencesScope } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/** A read. Keep the requested start time out of URLs and the response out of caches. */
export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.GetThreadChangesRequestSchema);
  const scope = request.headers.get("x-canopy-scope");

  const checkScope = () => {
    if (!scope || scope !== clientPreferencesScope()) error(409, "The gateway changed. Reopen thread changes.");
  };

  checkScope();
  const report = await call((api) => api.getThreadChanges(body, { signal: request.signal }));
  checkScope();

  return json(encode(ui.GetThreadChangesResponseSchema, report), { headers: { "cache-control": "no-store" } });
};
