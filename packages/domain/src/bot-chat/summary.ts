/** A summary can span many model calls. Clients stop waiting when their chat unmounts. */
export const botSummaryTimeoutMs = 30 * 60 * 1000;

export const botSummaryCopy = {
  action: "Summarize conversation",
  title: "Start a new session?",
  confirm: "Start new session",
  description:
    "Your bot starts a new session with a summary of your private conversation. It permanently removes the messages it summarized.",
  working: "Summarizing conversation…",
  success: "New session started",
  superseded: "A newer summary is already in this conversation.",
  error: "Could not confirm the new session. Check the connection and retry.",
  unavailable: "Update Canopy on the bot’s gateway to summarize this conversation.",
};

/** Only these owner-facing failures may reach the chat. Network and provider internals stay out of it. */
export function botSummaryFailure(message: string): string {
  switch (message) {
    case "Wait for the bot to finish its current work":
    case "Part of this conversation still has unfinished work":
      return "The bot has unfinished work. Wait for it to finish or answer its pending requests.";
    case "There are no private messages to summarize":
    case "There are no messages to summarize.":
      return "There are no private messages to summarize. Send the bot a message first.";
    case "Connect a worker with this bot’s model to summarize the conversation.":
      return "The bot’s model is unavailable. Connect a worker that can run it.";
    case "The bot or its worker changed. Try summarizing again.":
      return "The bot or its worker changed during the summary.";
    case "The model could not finish the conversation summary. Try again.":
    case "The model returned an empty or oversized summary. Try again.":
    case "The conversation summary is empty or too long":
      return "The model could not finish the summary. Your conversation is still available.";
    case "Conversation reset expired":
      return "The summary request expired. Your conversation is still available.";
    case "Active bot not found":
      return "This bot is unavailable. Open an active bot to summarize its conversation.";
    default:
      return botSummaryCopy.error;
  }
}

export type BotSummaryState =
  | { kind: "confirm" }
  | { kind: "working" }
  | { kind: "error"; message: string }
  | { kind: "done"; summary: string };

// A lost response can mean the summary was already committed. Keep that request ID across navigation.
const pending = new Map<string, string>();

export class BotSummaryRequest {
  #running: AbortController | undefined;

  async run(
    scope: string,
    uuid: () => string,
    submit: (requestId: string, signal: AbortSignal) => Promise<string>,
    receive: (state: BotSummaryState) => void,
    failure: (cause: unknown) => string,
  ) {
    if (this.#running) return;
    const controller = new AbortController();
    this.#running = controller;
    const requestId = pending.get(scope) ?? uuid();
    pending.set(scope, requestId);
    receive({ kind: "working" });

    try {
      const summary = await submit(requestId, controller.signal);

      if (controller.signal.aborted) return;

      if (pending.get(scope) === requestId) pending.delete(scope);
      receive({ kind: "done", summary });
    } catch (cause) {
      if (!controller.signal.aborted) receive({ kind: "error", message: failure(cause) });
    } finally {
      this.#running = undefined;
    }
  }

  close() {
    this.#running?.abort();
  }
}
