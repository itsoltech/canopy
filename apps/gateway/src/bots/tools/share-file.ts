import type { AttachmentLimits } from "@canopy/domain";
import type { ToolContext } from "./shared.ts";
import { copyConversationFile } from "../store-files.ts";
import { isUuid } from "../../store/agent-bus-queries.ts";
import { Invalid } from "../../store/errors.ts";

export function copySharedBotFile(ctx: ToolContext, id: string, limits: AttachmentLimits) {
  if (!isUuid(id)) throw new Invalid("Choose a Canopy attachment ID from this conversation.");

  return ctx.host.actions.run(
    copyConversationFile(ctx.host.userId, ctx.turn, id, Math.min(limits.maxFileBytes, limits.maxMessageBytes)),
  );
}
