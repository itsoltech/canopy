import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const body = await readMessage(request, ui.PreviewPoolWorkspaceRequestSchema);
  const result = await call((api) => api.previewPoolWorkspace(body, { signal: request.signal, timeoutMs: 125_000 }));

  return json(encode(ui.PoolWorkspacePreviewSchema, result), { headers: { "cache-control": "no-store" } });
};
