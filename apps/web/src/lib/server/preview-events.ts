import { AgentPreviewEventSchema, type ui } from "@canopy/contracts";
import { gateway } from "./gateway.ts";
import { sseResponse } from "./sse.ts";
import { encode } from "#lib/shared/wire.ts";

export function previewEvents(request: Request, input: ui.WatchAgentPreviewRequest) {
  const response = sseResponse(
    request,
    (signal) => gateway().watchAgentPreview(input, { signal, timeoutMs: 0 }),
    (event) => encode(AgentPreviewEventSchema, event),
    undefined,
    // One 2 MiB frame expands to 2.67 MiB in JSON. Allow its following metadata to queue before paint/ACK.
    3 * 1024 * 1024,
  );

  if (input.botId || input.browserHandoffId) response.headers.set("cache-control", "private, no-store, no-transform");

  return response;
}
