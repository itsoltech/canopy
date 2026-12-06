import type { ui } from "@canopy/contracts";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { sameRoomQuote } from "./room-message";

export async function postRoomMessage(
  bots: Pick<Client<typeof ui.BotService>, "getBotRoom" | "postBotRoomMessage">,
  request: ui.PostBotRoomMessageRequest,
  source: ui.BotRoomEntry | undefined,
  signal: AbortSignal,
) {
  const options = { signal, timeoutMs: 20_000 };

  // Older excerpts are published as text. Resolve their original source under current access before every attempt.
  if (source && source.epoch !== request.expectedEpoch) {
    const current = await bots.getBotRoom(
      {
        roomId: request.roomId,
        beforeSequence: source.sequence + 1n,
        limit: 1,
      },
      options,
    );

    if (current.room?.epoch !== request.expectedEpoch || !sameRoomQuote(source, current.entries[0]))
      throw new ConnectError(
        "This quote changed or is unavailable. Edit your message to review it.",
        Code.InvalidArgument,
      );
  }

  return bots.postBotRoomMessage(request, options);
}
