import { gateway } from "#lib/server/gateway.ts";
import { botEvent, botEvents } from "#lib/server/bot-previews.ts";
import { sseResponse } from "#lib/server/sse.ts";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ params, request, url }) => {
  return sseResponse(
    request,
    async function* (signal) {
      const api = gateway();
      await api.getBot({ botId: params.botId }, { signal });

      const conversations = api.watchBotConversation(
        {
          botId: params.botId,
          pageSize: 50,
          omitRoutineActivity: url.searchParams.get("routineHistory") === "1",
          incremental: url.searchParams.get("incremental") === "1",
          cursor: url.searchParams.get("cursor") ?? "",
        },
        { signal, timeoutMs: 0 },
      );

      yield* botEvents(api, conversations, signal);
    },
    botEvent,
    (update) => ("conversation" in update ? "" : "preview"),
  );
};
