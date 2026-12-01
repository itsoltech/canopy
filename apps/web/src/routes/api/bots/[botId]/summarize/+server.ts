import { json } from "@sveltejs/kit";
import { bots } from "@canopy/contracts";
import { botSummaryTimeoutMs } from "@canopy/domain/bot-chat";
import { readMessage } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ params, request }) => {
  const body = await readMessage(request, bots.SummarizeBotConversationRequestSchema);

  const result = await call((api) =>
    api.summarizeBotConversation(
      { ...body, botId: params.botId },
      { signal: request.signal, timeoutMs: botSummaryTimeoutMs },
    ),
  );

  return json(encode(bots.SummarizeBotConversationResponseSchema, result));
};
