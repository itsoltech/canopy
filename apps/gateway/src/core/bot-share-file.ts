import type { AttachmentLimits } from "@canopy/domain";
import type { ToolContext } from "../bots/tools/shared.ts";
import { copyConversationFile } from "../bots/store-files.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import { Invalid } from "../store/errors.ts";
import { coreState } from "./core-context.ts";

export function copySharedBotFile(ctx: ToolContext, id: string, limits: AttachmentLimits) {
  if (!isUuid(id)) throw new Invalid("Choose a Canopy attachment ID from this conversation.");

  return ctx.core[coreState].actions.run(
    copyConversationFile(ctx.options.userId, ctx.turn, id, Math.min(limits.maxFileBytes, limits.maxMessageBytes)),
  );
}
