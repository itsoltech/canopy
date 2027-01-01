import { ui } from "@canopy/contracts";
import { draftOf, toWire } from "#lib/features/quotes/quote.ts";
import { sendMessage } from "./api.ts";
import { permissionKey } from "./labels.ts";

/** Retry the immutable envelope that was saved before delivery, including its expected session. */
export function sendComposerMessage(
  request: ui.SendMessageRequest,
  target: ui.SwitchThreadProviderRequest | undefined,
  signal: AbortSignal,
  onWaiting?: () => void,
) {
  return sendMessage(
    request.threadId,
    request.text,
    request.clientRequestId,
    {
      playfulMode: request.playfulMode,
      replySuggestionItemId: request.replySuggestionItemId,
      model: request.model,
      effort: request.effort,
      serviceTier: request.serviceTier,
      permissionMode: request.permissionMode ? permissionKey(request.permissionMode) : undefined,
      ...(target && {
        providerSwitch: {
          provider: target.provider,
          providerProfileId: target.providerProfileId,
          expectedProvider: target.expectedProvider,
          expectedProviderProfileId: target.expectedProviderProfileId,
          expectedProviderThreadId: target.expectedProviderThreadId,
          expectedProviderBindingId: target.expectedProviderBindingId,
          continueTurnId: target.continueTurnId,
        },
      }),
    },
    request.delivery === ui.MessageDelivery.STEER ? "steer" : "queue",
    request.attachmentIds,
    request.mentions,
    request.quotes.map((q) => toWire(draftOf(q))),
    onWaiting,
    { signal },
    request.draftId ? { draftId: request.draftId, draftRevision: request.draftRevision.toString() } : undefined,
  );
}
