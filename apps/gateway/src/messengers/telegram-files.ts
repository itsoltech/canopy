import { safeFileName } from "@canopy/domain";
import { Option, Schema } from "effect";
import { readSlackBody as readLimitedBody } from "./slack-http.ts";
import { MAX_REPLY_BYTES, MAX_REPLY_FILES, type MessengerTransport } from "./provider.ts";
import {
  confirmedTelegramMessageId,
  telegramError,
  telegramReplyParameters,
  telegramRequest,
} from "./telegram-http.ts";
import type { MessengerCredentials, OutboundMessage } from "./types.ts";

/** Telegram shows these inline as photos; it accepts photos up to 10 MB. */
const photoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxPhotoBytes = 10 * 1024 ** 2;

/** A single file or a media group with one caption. Telegram requires documents to be grouped only with documents. */
export async function sendTelegramFiles(
  credentials: MessengerCredentials,
  message: OutboundMessage,
  signal: AbortSignal,
  transport: MessengerTransport | undefined,
  allowWithoutReply: boolean,
) {
  const files = message.files ?? [];

  if (
    !files.length ||
    files.length > MAX_REPLY_FILES ||
    files.reduce((sum, f) => sum + f.data.byteLength, 0) > MAX_REPLY_BYTES
  )
    throw telegramError("configuration", "file_size_limit");
  const photo = files.every((file) => photoTypes.has(file.mimeType) && file.data.byteLength <= maxPhotoBytes);
  const type = photo ? "photo" : "document";
  const album = files.length > 1;
  const form = new FormData();
  form.set("chat_id", message.channelId);

  if (message.threadId)
    form.set("reply_parameters", JSON.stringify(telegramReplyParameters(message.threadId, allowWithoutReply)));

  const media = files.map((file, i) => {
    const field = album ? `file${i}` : type;
    form.set(field, new File([new Uint8Array(file.data)], file.name, { type: file.mimeType }));

    return { type, media: `attach://${field}`, ...(i === 0 && message.text && { caption: message.text }) };
  });

  if (album) form.set("media", JSON.stringify(media));
  else if (message.text) form.set("caption", message.text);

  const sent = await telegramRequest(
    album ? "sendMediaGroup" : photo ? "sendPhoto" : "sendDocument",
    credentials.botToken,
    form,
    signal,
    transport,
    {
      write: true,
      timeoutMs: 120_000,
    },
  );

  if (!album) return confirmedTelegramMessageId(sent, message.channelId);

  if (!Array.isArray(sent) || sent.length !== files.length)
    throw telegramError("unknown_write", "invalid_send_response");

  const ids = sent.map((item) => confirmedTelegramMessageId(item, message.channelId));
  const first = ids[0];

  if (!first || new Set(ids).size !== files.length) throw telegramError("unknown_write", "invalid_send_response");

  return first;
}

const RemoteFile = Schema.Struct({ file_path: Schema.String, file_size: Schema.optional(Schema.Number) });

/** The Bot API serves files a bot receives up to 20 MB. */
const maxDownloadBytes = 20 * 1024 ** 2;

/** Downloads a file a participant sent. The token is part of the file URL, which is never logged. */
export async function downloadTelegramFile(
  credentials: MessengerCredentials,
  reference: string,
  maxBytes: number,
  signal: AbortSignal,
  transport: MessengerTransport | undefined,
) {
  const [fileId = "", encodedName] = reference.split("/");
  const limit = Math.min(maxBytes, maxDownloadBytes);

  const remote = Option.getOrUndefined(
    Schema.decodeUnknownOption(RemoteFile)(
      await telegramRequest("getFile", credentials.botToken, { file_id: fileId }, signal, transport),
    ),
  );

  if (!remote || (remote.file_size ?? 0) > limit || remote.file_path.includes(".."))
    throw telegramError("configuration", "file_too_large");
  let response: Response;

  try {
    response = await (transport?.fetch ?? fetch)(
      new URL(
        `./file/bot${credentials.botToken}/${remote.file_path}`,
        transport?.telegramApiBaseUrl ?? "https://api.telegram.org/",
      ),
      { redirect: "error", credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) },
    );
  } catch {
    throw telegramError("retryable", "file_unavailable");
  }

  if (!response.ok) {
    // The response has already been rejected; its body can already be closed.
    await response.body?.cancel().catch(() => {});

    throw telegramError("retryable", "file_unavailable");
  }

  const data = await readLimitedBody(response, limit);

  if (!data) throw telegramError("configuration", "file_too_large");
  const name = encodedName ? decodeURIComponent(encodedName) : (remote.file_path.split("/").at(-1) ?? fileId);

  return { name: safeFileName(name), data };
}
