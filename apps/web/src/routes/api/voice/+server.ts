import { CodexVoiceEventSchema, ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { gateway } from "#lib/server/gateway.ts";
import { sseResponse } from "#lib/server/sse.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = async ({ request }) => {
  const input = await readMessage(request, ui.WatchCodexVoiceRequestSchema);

  return sseResponse(
    request,
    (signal) => gateway().watchCodexVoice(input, { signal, timeoutMs: 0 }),
    (event) => encode(CodexVoiceEventSchema, event),
  );
};
