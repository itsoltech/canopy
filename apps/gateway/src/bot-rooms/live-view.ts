import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { room, transaction } from "./access.ts";
import { roomJobActivities } from "./activity.ts";
import { activeWorkspaceDelegations } from "./thread-delegation-store.ts";

export function getBotRoomActivity(owner: string, request: ui.GetBotRoomActivityRequest) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const current = yield* room(sql, owner, request.roomId);
      const delegations = yield* activeWorkspaceDelegations(sql, current);
      const running = yield* roomJobActivities(sql, owner, current.id, delegations);

      return create(ui.GetBotRoomActivityResponseSchema, {
        epoch: current.epoch,
        lastSequence: BigInt(current.sequence),
        running: Object.fromEntries(running),
        workspaceThreadBots: Object.fromEntries([...delegations].map(([id, delegation]) => [id, delegation.botId])),
      });
    }),
  );
}
