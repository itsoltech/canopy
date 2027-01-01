import { error } from "@sveltejs/kit";
import { bots } from "@canopy/contracts";
import { localBot } from "#lib/features/bots/vault/vault.ts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

function requireLocalBot(id: string) {
  if (!localBot(id)) error(400, "Open the bot on its own computer.");

  return id;
}

const reply = messageReply(bots.PersonalVaultSchema);

export const GET: RequestHandler = rpcRoute({
  reply,
  noStore: true,
  call: (domains, { params, url }, signal) =>
    domains.bots.getPersonalVault(
      {
        botId: requireLocalBot(params.botId),
        requestId: url.searchParams.get("requestId") ?? "",
        activityCursor: url.searchParams.get("activityCursor") ?? "",
      },
      { signal },
    ),
});

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.UpdatePersonalVaultRequestSchema),
  reply,
  noStore: true,
  call: (domains, { params, body }) =>
    domains.bots.updatePersonalVault({ ...body, botId: requireLocalBot(params.botId) }),
});
