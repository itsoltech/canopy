import { sharedDelegatedThreadIds } from "../bots/store-delegation.ts";
import type { BotTurn } from "../bots/types.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** Match the actual creation call, including delegations made before messenger sources shared a conversation. */
export function sharedDelegatedThreads(core: GatewayCore, turn: BotTurn, threadId?: string) {
  const { actions, options } = core[coreState];

  return actions.run(sharedDelegatedThreadIds(options.userId, turn, threadId));
}
