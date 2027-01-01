import { create } from "@bufbuild/protobuf";
import { MAX_PREVIEW_FPS } from "@canopy/domain/agent-tool-settings";
import { ui } from "@canopy/contracts";
import { error } from "@sveltejs/kit";
import { Schema } from "effect";
import { EntityId, readBody } from "#lib/server/body.ts";
import { previewEvents } from "#lib/server/preview-events.ts";
import type { RequestHandler } from "./$types";

// Only the gateway can select a computer and window for the current bot turn.
const watch = Schema.Struct({
  botId: EntityId,
  botTurnId: EntityId,
  maxFps: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_PREVIEW_FPS }))),
});

export const POST: RequestHandler = async ({ params, request }) => {
  const body = await readBody(request, watch);

  if (body.botId !== params.botId) error(400, "Choose the bot in this chat.");

  return previewEvents(request, create(ui.WatchAgentPreviewRequestSchema, body));
};
