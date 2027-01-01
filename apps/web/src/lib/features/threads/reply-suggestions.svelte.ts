import { create } from "@bufbuild/protobuf";
import { suggestedReplyMessage } from "@canopy/client-state/composer-choices";
import { ui } from "@canopy/contracts";
import type { PendingMessage } from "#lib/features/drafts/pending-message.ts";
import { playful } from "#lib/features/playful/mode.ts";
import { HttpError } from "#lib/shared/http.ts";
import { sendComposerMessage } from "./send-composer-message.ts";
import type { ComposerSelection } from "./thread-directory.ts";

class ReplyChoice {
  selected = $state("");
  status = $state<"idle" | "sending" | "sent" | "error">("idle");
  failure = $state("");
  retryable = $state(false);
  pending?: PendingMessage;
}

/** Retained with the thread, so virtual rows and navigation cannot unlock a selected group. */
export class ReplySuggestionsState {
  readonly #choices = new Map<string, ReplyChoice>();
  sending = $state(false);

  choice(itemId: string) {
    let choice = this.#choices.get(itemId);

    if (!choice) {
      choice = new ReplyChoice();
      this.#choices.set(itemId, choice);
    }

    return choice;
  }

  async send(
    threadId: string,
    itemId: string,
    text: string,
    selection: ComposerSelection,
    received: (response: ui.SendMessageResponse) => void,
  ) {
    const choice = this.choice(itemId);

    if (this.sending || choice.status === "sent" || (choice.selected && choice.selected !== text)) return;

    if (!choice.pending) {
      const message = suggestedReplyMessage(
        { threadId, itemId, text, clientRequestId: crypto.randomUUID(), playfulMode: playful.enabled },
        selection.override,
      );

      choice.pending = {
        message,
        target: selection.target && create(ui.SwitchThreadProviderRequestSchema, { ...selection.target, message }),
      };
    }

    this.sending = true;
    choice.selected = text;
    choice.status = "sending";
    choice.failure = "";

    try {
      const response = await sendComposerMessage(
        choice.pending.message,
        choice.pending.target,
        AbortSignal.timeout(45_000),
      );

      choice.status = "sent";
      received(response);
    } catch (error) {
      choice.status = "error";
      choice.retryable = !(error instanceof HttpError) || ![400, 403, 404, 409].includes(error.status);
      choice.failure =
        error instanceof HttpError ? error.message : "Could not send this reply. Retry or write a message.";
    } finally {
      this.sending = false;
    }
  }
}
