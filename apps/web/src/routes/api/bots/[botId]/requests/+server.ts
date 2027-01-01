import { bots } from "@canopy/contracts";
import { error, json } from "@sveltejs/kit";
import { callDomains } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ params, request }) => {
  const { bot, pendingApprovals } = await callDomains(({ bots }) =>
    bots.getBot({ botId: params.botId, includePendingApprovals: true }, { signal: request.signal }),
  );

  if (!bot || bot.archived || bot.id !== params.botId) error(404, "This bot is unavailable. Check your bots.");

  if (!pendingApprovals) error(426, "Open the bot chat to review its requests.");

  const approvals = pendingApprovals.approvals.filter(
    (card) => card.botId === bot.id && card.status === "pending" && !card.threadId && !card.requestId,
  );

  return json(encode(bots.PendingBotApprovalsSchema, { ...pendingApprovals, approvals }), {
    headers: { "cache-control": "private, no-store" },
  });
};
