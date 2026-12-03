import type { ToolContext } from "../bots/tools/shared.ts";
import { insertOwnerMessage, ownerMessageSource } from "../bots/store-owner-messages.ts";
import { Invalid } from "../store/errors.ts";
import { conversationFiles, forwardingIds } from "./bot-files.ts";
import { coreState } from "./core-context.ts";

/** The Canopy message, its independent file references and the tool result commit together. */
export function messageBotOwner(ctx: ToolContext) {
  return ctx.action(async () => {
    const ids = forwardingIds(ctx.args);
    const text = ctx.optional("text").trim();

    if (!text && !ids.length) throw new Invalid("Provide text or choose a file from list_attachments.");
    const { turn, call } = ctx;
    const actions = ctx.core[coreState].actions;
    const label = await actions.run(ownerMessageSource(ctx.options.userId, turn, ids.length > 0));
    const files = ids.length ? await conversationFiles(ctx.core, turn, ids) : [];
    await actions.run(insertOwnerMessage(turn, call.id, text, files, label));

    return { delivered: true };
  });
}
