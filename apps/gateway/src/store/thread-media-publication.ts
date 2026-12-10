import { withSqlTransaction } from "./transaction.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { CallSource } from "./agent-bus-types.ts";
import { commitThreadMedia, type ThreadMediaRequest } from "./image-gallery.ts";
import { readImageMessage, imageMessageItem, writeMediaItem, type ImageMessageSource } from "./image-message.ts";
import {
  lockImageSource,
  type ImagePublication,
  reserveImages,
  releaseImages,
  type ImageLease,
} from "./image-publications.ts";
import type { PreparedAttachment } from "./prepared-attachment.ts";

export function imageReplyMessage(source: CallSource, itemId: string) {
  return SqlClient.SqlClient.use((sql) => readImageMessage(sql, source, itemId));
}

export function recordImageReplyFailure(
  input: ImagePublication,
  source: CallSource,
  manifest: ImageMessageSource,
  error: string,
) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      yield* lockImageSource(sql, input);
      const updated = yield* imageMessageItem(sql, source, manifest, [], error);

      return yield* writeMediaItem(sql, source, updated);
    }),
  );
}

export function reserveThreadMedia(input: ImagePublication) {
  return SqlClient.SqlClient.use((sql) => reserveImages(sql, input));
}

export function releaseThreadMedia(callId: string, token: string) {
  return SqlClient.SqlClient.use((sql) => releaseImages(sql, callId, token));
}

export function saveThreadMedia(
  input: ImagePublication,
  lease: ImageLease,
  request: ThreadMediaRequest,
  files: readonly PreparedAttachment[],
  chargedBytes: number,
) {
  return SqlClient.SqlClient.use((sql) => commitThreadMedia(sql, input, lease, request, files, chargedBytes));
}
