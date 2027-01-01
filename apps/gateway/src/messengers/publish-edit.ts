import type { ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import { editDirectMessage } from "./direct-message-edit.ts";
import { MessengerError } from "./messenger-error.ts";
import { messengerLabel, type MessengerTransport } from "./provider.ts";
import { commitEdit, finishEdit, reserveEdit, type PreparedPostEdit } from "./store-posts.ts";
import type { MessengerCredentials } from "./types.ts";

interface EditRequest {
  runtime: Pick<ManagedRuntime.ManagedRuntime<SqlClient.SqlClient, never>, "runPromise">;
  credentials: MessengerCredentials;
  signal: AbortSignal;
  transport?: MessengerTransport | undefined;
  callId: string;
  post: PreparedPostEdit;
  admit: (send: () => Promise<void>) => Promise<void>;
}

export async function publishEdit({ runtime, credentials, signal, transport, callId, post, admit }: EditRequest) {
  const { provider, message, edit } = post;
  const label = messengerLabel(provider);
  const uncertain = { error: `${label} delivery could not be confirmed. Check the message before continuing.` };
  await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => reserveEdit(sql, post, callId)),
  );

  let dispatched = false;

  try {
    await admit(() => {
      dispatched = true;

      return editDirectMessage(provider, credentials, message, signal, transport);
    });
  } catch (error) {
    // Releasing an ambiguous edit could allow a later patch to undo it.
    if (dispatched && (!(error instanceof MessengerError) || error.kind === "unknown_write")) return uncertain;
    await runDatabase(
      runtime,
      SqlClient.SqlClient.use((sql) => finishEdit(sql, post, callId, false)),
    );

    if (!dispatched) throw error;

    return { error: `${label} declined the edit. Check the message and the bot’s access.` };
  }

  const saved = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) => commitEdit(sql, post, callId)),
  ).catch(() => false);

  if (!saved) return uncertain;

  return {
    confirmation: `Edited the ${label} message.`,
    channel_id: message.channelId,
    message_id: message.messageId,
    version: edit.expected_version + 1,
  };
}
