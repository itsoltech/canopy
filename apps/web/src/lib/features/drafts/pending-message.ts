import { create, equals, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { WebComposerDraft } from "./state.svelte.ts";

export type PendingMessage = { message: ui.SendMessageRequest; target?: ui.SwitchThreadProviderRequest | undefined };

export function restorePending(entry: ui.LocalComposerDraft): PendingMessage | undefined {
  if (entry.pendingSwitch.length) {
    const target = fromBinary(ui.SwitchThreadProviderRequestSchema, entry.pendingSwitch);

    return target.message ? { target, message: target.message } : undefined;
  }

  if (entry.pendingSend.length) return { message: fromBinary(ui.SendMessageRequestSchema, entry.pendingSend) };
}

/** A switch has its own wire envelope. A plain send keeps the original storage format. */
export function persistPending(pending: PendingMessage | undefined) {
  if (pending?.target) return { pendingSwitch: toBinary(ui.SwitchThreadProviderRequestSchema, pending.target) };

  return pending ? { pendingSend: toBinary(ui.SendMessageRequestSchema, pending.message) } : {};
}

/** Rehydrating a composer can replace its draft or deserialize the pending envelope during delivery. */
export function confirmComposerSend(
  original: WebComposerDraft,
  active: WebComposerDraft,
  request: ui.SendMessageRequest,
  sentContent: ui.ComposerDraftContent | undefined,
) {
  if (active !== original && confirmDraft(active, request, sentContent)) original.retired = true;
  else confirmDraft(original, request, sentContent);
}

function confirmDraft(
  draft: WebComposerDraft,
  request: ui.SendMessageRequest,
  sentContent: ui.ComposerDraftContent | undefined,
) {
  const pending = draft.pendingSend;

  if (
    draft.retired ||
    draft.local.closed ||
    draft.pendingForm ||
    draft.quoteKey !== request.threadId ||
    draft.id !== request.draftId ||
    draft.requestId !== request.clientRequestId ||
    (pending && (pending.draftId !== request.draftId || pending.clientRequestId !== request.clientRequestId))
  )
    return false;

  const stored = draft.local.get(create(ui.ComposerDraftTargetSchema, { threadId: request.threadId }))?.draft;

  if (stored && (stored.id !== request.draftId || stored.content?.clientRequestId !== request.clientRequestId))
    return false;

  // The receipt consumes the sent identity. Later edits need a new identity before they can be saved.
  if (sentContent && equals(ui.ComposerDraftContentSchema, draft.content(), sentContent)) draft.clear();
  else {
    draft.pending = undefined;
    draft.fork();
  }

  return true;
}
