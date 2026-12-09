import { bots } from "@canopy/contracts";
import { mascotGenerationTimeoutMs } from "@canopy/domain/bot-mascot";
import { Code, ConnectError } from "@connectrpc/connect";
import { gateway } from "#lib/server/gateway.ts";
import { messageBody, messageReply, rpcRoute } from "#lib/server/rpc-route.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = rpcRoute({
  body: messageBody(bots.GenerateBotMascotRequestSchema),
  reply: messageReply(bots.GenerateBotMascotResponseSchema),
  noStore: true,
  call: async (domains, { body, request }) => {
    if (body.referenceImage !== undefined) {
      const info = await gateway().getClientCapabilities({}, { signal: request.signal });

      if (!info.botMascotReferenceImage)
        throw new ConnectError("Update the gateway to generate a shape from an image.", Code.FailedPrecondition);
    }

    return domains.bots.generateBotMascot(body, { signal: request.signal, timeoutMs: mascotGenerationTimeoutMs });
  },
});
