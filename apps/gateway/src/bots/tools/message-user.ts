import type { ToolContext } from "./shared.ts";
import { insertOwnerMessage, ownerMessageSource } from "../store-owner-messages.ts";
import { Invalid } from "../../store/errors.ts";
import { forwardingIds } from "../forwarding.ts";

/** The Canopy message, its independent file references and the tool result commit together. */
export function messageBotOwner(ctx: ToolContext) {
  return ctx.action(async () => {
    const ids = forwardingIds(ctx.args);
    const text = ctx.optional("text").trim();

    if (!text && !ids.length) throw new Invalid("Provide text or choose a file from list_attachments.");
    const { turn, call } = ctx;
    const actions = ctx.host.actions;
    const label = await actions.run(ownerMessageSource(ctx.host.userId, turn, ids.length > 0));
    const files = ids.length ? await ctx.host.conversationFiles(turn, ids) : [];
    await actions.run(insertOwnerMessage(turn, call.id, text, files, label));

    return { delivered: true };
  });
}
