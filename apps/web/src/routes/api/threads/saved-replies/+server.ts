import { json } from "@sveltejs/kit";
import { ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { callDomains } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ request }) => {
  const list = await callDomains(({ threads }) => threads.listSavedReplies({}, { signal: request.signal }));

  return json(encode(ui.ListSavedRepliesResponseSchema, list), { headers: { "cache-control": "no-store" } });
};

export const PUT: RequestHandler = async ({ request }) => {
  const action = await readMessage(request, ui.SetSavedReplyRequestSchema);
  const result = await callDomains(({ threads }) => threads.setSavedReply(action));

  return json(encode(ui.SetSavedReplyResponseSchema, result));
};
