import { json } from "@sveltejs/kit";
import { Schema } from "effect";
import { ui } from "@canopy/contracts";
import { EntityId, readBody } from "#lib/server/body.ts";
import { ModelSelection } from "#lib/server/model-selection.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const Body = Schema.Struct({
  turnId: EntityId,
  forkSelection: Schema.optionalKey(ModelSelection),
});

/** "Fork from here": a new main thread with this thread's history up to and including the ended turn (CreateThread.fork_at_turn_id). */
export const POST: RequestHandler = async ({ request, params }) => {
  const { turnId, forkSelection } = await readBody(request, Body);

  return json(
    encode(
      ui.CreateThreadResponseSchema,
      await call((api) => api.createThread({ forkThreadId: params.threadId, forkAtTurnId: turnId, forkSelection })),
    ),
  );
};
