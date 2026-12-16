import { create } from "@bufbuild/protobuf";
import { AgentPreviewEventSchema, ui } from "@canopy/contracts";
import { readMessage } from "#lib/server/body.ts";
import { gateway } from "#lib/server/gateway.ts";
import { sseResponse } from "#lib/server/sse.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

/** The gateway derives the session from this owned thread; disconnecting cancels the ephemeral preview. */
export const POST: RequestHandler = async ({ params, request }) => {
  const body = await readMessage(request, ui.WatchAgentPreviewRequestSchema);
  const input = create(ui.WatchAgentPreviewRequestSchema, { ...body, threadId: params.threadId });

  const response = sseResponse(
    request,
    (signal) => gateway().watchAgentPreview(input, { signal, timeoutMs: 0 }),
    (event) => encode(AgentPreviewEventSchema, event),
    undefined,
    // One 2 MiB frame expands to 2.67 MiB in JSON. Allow its following metadata to queue before paint/ACK.
    3 * 1024 * 1024,
  );

  if (input.browserHandoffId) response.headers.set("cache-control", "private, no-store, no-transform");

  return response;
};
