import { postLength, postLimits } from "./post-content.ts";
import { editDiscordText } from "./discord-text.ts";
import { MessengerError } from "./messenger-error.ts";
import { messengerLabel, type MessengerProvider, type MessengerTransport } from "./provider.ts";
import { editSlackMessage } from "./slack.ts";
import { editTelegramText } from "./telegram-text.ts";
import type { MessengerCredentials } from "./types.ts";

export interface DirectMessageEdit {
  channelId: string;
  messageId: string;
  text: string;
}

const editors = { slack: editSlackMessage, telegram: editTelegramText, discord: editDiscordText };

/** Issue one authorized edit. Only a receipt for that exact message confirms the write. */
export async function editDirectMessage(
  provider: MessengerProvider,
  credentials: MessengerCredentials,
  message: DirectMessageEdit,
  signal: AbortSignal,
  transport?: MessengerTransport,
): Promise<void> {
  const edit = editors[provider];
  const label = messengerLabel(provider);

  if (!message.text.trim() || postLength(provider, message.text) > postLimits[provider])
    throw new MessengerError("configuration", "message_size_limit", undefined, label);

  if (signal.aborted) throw new MessengerError("retryable", "aborted", undefined, label);

  try {
    await edit(credentials, message, signal, transport);
  } catch (error) {
    if (error instanceof MessengerError) throw error;

    // Aborting a request after dispatch cannot rule out a successful edit.
    throw new MessengerError("unknown_write", "transport_error", undefined, label);
  }
}
