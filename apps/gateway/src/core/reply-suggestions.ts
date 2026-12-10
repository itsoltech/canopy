import { replySuggestionSource } from "../store/reply-suggestion-source.ts";
import { fromJson } from "@bufbuild/protobuf";
import { ItemSchema, ItemStatus, ui } from "@canopy/contracts";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";
import type { GatewayCore } from "./core.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { ReplySuggestionExpired } from "../store/errors.ts";

/** Called after replay, inside SendMessage's owner-scoped thread lock and admission transaction. */
export async function checkReplySuggestion(core: GatewayCore, request: ui.SendMessageRequest): Promise<void> {
  const itemId = request.replySuggestionItemId;

  if (itemId === undefined) return;

  if (!itemId || itemId.length > 200)
    throw new InvalidError("This reply is not available. Write a message to continue.");

  const rows = await core[coreState].actions.run(
    replySuggestionSource(request.threadId, itemId, core[coreState].options.userId),
  );

  const item = rows[0] && fromJson(ItemSchema, rows[0].content);

  if (
    !item ||
    item.status !== ItemStatus.COMPLETED ||
    item.content.case !== "agentMessage" ||
    (item.content.value.phase !== "final_answer" && item.content.value.phase !== "")
  )
    throw new ReplySuggestionExpired();

  if (!splitReplySuggestions(item.content.value.text).replies.includes(request.text))
    throw new InvalidError("This reply changed. Write a message to continue.");
}
