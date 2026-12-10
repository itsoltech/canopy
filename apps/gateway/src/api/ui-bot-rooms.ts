import { type HandlerContext } from "@connectrpc/connect";
import { type Effect } from "effect";
import {
  listBotRooms,
  getBotRoom,
  createBotRoom,
  updateBotRoom,
  postBotRoomMessage,
  controlBotRoom,
} from "../bot-rooms/index.ts";
import { getBotRoomActivity } from "../bot-rooms/live-view.ts";
import { previewBotRoomMaterial } from "../bot-rooms/material-preview.ts";
import { getBotFinishPolicy, updateBotFinishPolicy, listBotFinishFindings } from "../bot-rooms/owner-finish.ts";
import type { CoreServices, GatewayCore } from "../core/core.ts";
import { coreState } from "../core/core-context.ts";
import { requireActor } from "./actor.ts";
import { guard } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-services.ts";

export function botRoomHandlers(core: GatewayCore) {
  const actions = core[coreState].actions;

  function handle<R, A, E>(operation: (owner: string, request: R) => Effect.Effect<A, E, CoreServices>) {
    return (request: R, context: HandlerContext) =>
      guard(() => actions.run(operation(requireActor(context).userId, request)));
  }

  function roomMutation<R, A, E>(operation: (owner: string, request: R) => Effect.Effect<A, E, CoreServices>) {
    const run = handle(operation);

    return async (request: R, context: HandlerContext) => {
      const room = await run(request, context);
      // The room tick checks cancellations as well as newly queued work, after the transaction commits.
      core.bots.dispatchInput();

      return room;
    };
  }

  return {
    listBotRooms: handle(listBotRooms),
    getBotRoom: handle(getBotRoom),
    getBotRoomActivity: handle(getBotRoomActivity),
    createBotRoom: handle(createBotRoom),
    updateBotRoom: roomMutation(updateBotRoom),
    postBotRoomMessage: roomMutation(postBotRoomMessage),
    controlBotRoom: roomMutation(controlBotRoom),
    previewBotRoomMaterial: handle(previewBotRoomMaterial),
    getBotFinishPolicy: handle(getBotFinishPolicy),
    updateBotFinishPolicy: handle(updateBotFinishPolicy),
    listBotFinishFindings: handle(listBotFinishFindings),
  } satisfies Partial<UiHandlers>;
}
