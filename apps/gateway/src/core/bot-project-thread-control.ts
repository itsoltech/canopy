import type { BotTurn } from "../bots/types.ts";
import { projectThreadInBotScope } from "../bots/store-project-access.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";

/** Local send-only authority. Execution holds the fenced bot lease across this check and admission. */
export async function canSendToProjectThread(core: GatewayCore, turn: BotTurn, threadId: string) {
  if (!isUuid(threadId)) return false;
  const { actions, options } = core[coreState];

  return actions.run(projectThreadInBotScope(options.userId, turn.bot_id, threadId));
}
