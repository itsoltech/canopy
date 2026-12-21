import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { error } from "@sveltejs/kit";
import { readMessage } from "#lib/server/body.ts";
import { previewEvents } from "#lib/server/preview-events.ts";
import type { RequestHandler } from "./$types";

/** The gateway derives the session from this owned thread; disconnecting cancels the ephemeral preview. */
export const POST: RequestHandler = async ({ params, request }) => {
  const body = await readMessage(request, ui.WatchAgentPreviewRequestSchema);

  if (body.botId || body.botTurnId) error(400, "A thread preview cannot include a bot.");

  return previewEvents(request, create(ui.WatchAgentPreviewRequestSchema, { ...body, threadId: params.threadId }));
};
