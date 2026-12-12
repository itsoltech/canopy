import { create } from "@bufbuild/protobuf";
import { MentionKind, ui, type BlobChunk, type FetchBlob, type Mention } from "@canopy/contracts";
import { Effect } from "effect";
import { type WorkerConnection } from "../worker-link/index.ts";
import { attachmentPath, attachmentsNote, formatSize, orderAttachments, withAttachmentsNote } from "@canopy/domain";
import { AttachmentRejected, prepareAttachment } from "../attachments/prepare.ts";
import { AttachmentStore, toUiAttachment, type AttachmentRow, type StoredAttachment } from "../store/attachments.ts";
import { NotFound } from "../store/index.ts";
import { BLOB_CHUNK_BYTES, coreState, describeError, InvalidError, type TurnInputJson } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { ATTACHMENT_PREVIEW_BYTES, INLINE_AUDIO_TYPES } from "@canopy/domain/attachment-preview";
import { previewBuffers } from "./preview-buffers.ts";
import { acceptsPreview } from "../store/preview-policy.ts";
import { workerBotAttachment } from "../bots/attachment-bytes.ts";

/** What a badge of a placed file shows: the stored name and kind (image | file). */
export interface PlacedFile {
  readonly name: string;
  readonly kind: string;
}

/**
 * The turn input of a message with files: the platform note, then the message. Files the user placed in the text
 * (ATTACHMENT mentions) come first in their order there and the note numbers them for their markers
 * (docs/ui-api.md, "Załączniki w tekście"); without placed files the note is as it always was.
 */
export function attachmentsInput(
  attachments: readonly StoredAttachment[],
  message: string,
  mentions: readonly Mention[],
): TurnInputJson {
  const ordered = orderAttachments(attachments, mentions);

  const note = attachmentsNote(
    ordered,
    mentions.some((m) => m.kind === MentionKind.ATTACHMENT),
  );

  return { text: withAttachmentsNote(note, message), note, message, attachments: ordered };
}

function storedUpload(row: AttachmentRow, path: string): StoredAttachment {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    kind: row.kind,
    sizeBytes: Number(row.size_bytes),
    ...(row.width && { width: row.width }),
    ...(row.height && { height: row.height }),
    sha256: row.sha256,
    hasThumbnail: row.thumb_sha256 !== null,
    ...(row.duration_ms && { durationMs: Number(row.duration_ms) }),
    path,
  };
}

/** Resolve uploads owned by the sender alongside files retained from this queued turn's stored input. */
export async function coreMessageAttachments(
  hostContext: GatewayCore,
  attachmentIds: readonly string[],
  workerId: string,
  previous: readonly StoredAttachment[] = [],
): Promise<{
  files: ReadonlyMap<string, PlacedFile>;
  input(threadId: string, message: string, mentions?: readonly Mention[]): TurnInputJson;
}> {
  const limits = await hostContext.attachmentLimits;
  const ids = attachmentIds.map((id) => id.toLowerCase());

  if (ids.length > limits.maxFiles)
    throw new InvalidError(`up to ${limits.maxFiles} files can be attached to one message`);

  if (new Set(ids).size !== ids.length) throw new InvalidError("an attachment is listed twice");
  const kept = new Map(previous.map((a) => [a.id, a]));
  const added = ids.filter((id) => !kept.has(id));
  const uploads = await coreAttachments(hostContext, (s) => s.forMessage(hostContext[coreState].options.userId, added));
  const byId = new Map(uploads.map((row) => [row.id, row]));
  const files = ids.map((id) => kept.get(id) ?? byId.get(id)!);

  if (files.filter((file) => /^github-pr-\d+-[a-f0-9]{12}\.md$/.test(file.name)).length > 3)
    throw new InvalidError("up to 3 pull request contexts can be attached to one message");
  const total = files.reduce((sum, file) => sum + ("path" in file ? file.sizeBytes : Number(file.size_bytes)), 0);

  if (total > limits.maxMessageBytes)
    throw new InvalidError(
      `the attachments are ${formatSize(total)}; a message can carry up to ${formatSize(limits.maxMessageBytes)}`,
    );
  const destination = added.length ? await coreAttachments(hostContext, (s) => s.workerRoot(workerId)) : undefined;

  if (added.length && !destination?.root)
    throw new InvalidError(
      "this thread's worker cannot take attachments yet (it has not connected since it was updated)",
    );

  return {
    files: new Map(files.map((file) => [file.id, file])),
    input: (threadId, message, mentions = []) =>
      attachmentsInput(
        files.map((file) =>
          "path" in file
            ? file
            : storedUpload(file, attachmentPath(destination!.root, destination!.os, threadId, file.id, file.name)),
        ),
        message,
        mentions,
      ),
  };
}

/** A preview chunk from a worker; the last one stores the blob once its hash and size check out. */
export async function coreReceiveBlob(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  chunk: BlobChunk,
): Promise<void> {
  const journalId = connection.hello.journalId;

  if (
    !acceptsPreview(chunk.threadId, chunk.sha256, chunk.mimeType) ||
    (!chunk.last && !chunk.data.length) ||
    chunk.data.length > BLOB_CHUNK_BYTES
  )
    return;

  await previewBuffers.receive(connection, chunk, async (data) => {
    await coreAttachments(hostContext, (s) =>
      s.stagePreview({
        workerId: connection.workerId,
        journalId,
        threadId: chunk.threadId,
        sha256: chunk.sha256,
        data,
        mimeType: chunk.mimeType,
      }),
    );
  });
}

/** An attachment's bytes to the worker that runs its thread, in chunks (FetchBlob). */
export async function coreSendBlob(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  request: FetchBlob,
): Promise<void> {
  const reply = async (value: { offset?: bigint; data?: Uint8Array; last: boolean; error?: string }) => {
    try {
      return await connection.write({
        case: "blobChunk",
        value: { requestId: request.requestId, sha256: request.sha256, ...value },
      });
    } catch {
      return false; // link closed: the worker asks again with the redelivered StartTurn
    }
  };

  let data: Uint8Array;

  try {
    const { actions, options } = hostContext[coreState];

    data =
      request.botId || request.botToolCallId || request.attachmentId
        ? await actions.run(workerBotAttachment(options.userId, connection.workerId, request))
        : await coreAttachments(hostContext, (s) =>
            s.workerBlob(connection.workerId, request.threadId, request.sha256),
          );
  } catch (error) {
    await reply({
      last: true,
      error: error instanceof NotFound ? "attachment not found" : `attachment not readable: ${describeError(error)}`,
    });

    return;
  }

  for (let offset = 0; offset < data.length || offset === 0; offset += BLOB_CHUNK_BYTES) {
    const end = Math.min(offset + BLOB_CHUNK_BYTES, data.length);

    if (!(await reply({ offset: BigInt(offset), data: data.subarray(offset, end), last: end >= data.length }))) return;

    if (end >= data.length) break;
  }
}

export function coreAttachments<A, E>(
  hostContext: GatewayCore,
  use: (store: AttachmentStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return hostContext[coreState].actions.run(AttachmentStore.use(use));
}

export interface CoreAttachmentsMethods {
  uploadAttachment(name: string, data: Uint8Array): Promise<ui.Attachment>;
  getAttachment(
    attachmentId: string,
    thumbnail: boolean,
    preview?: boolean,
    read?: Pick<ui.GetAttachmentRequest, "offset" | "limit" | "metadataOnly">,
  ): Promise<ui.GetAttachmentResponse>;
  getThreadBlob(threadId: string, sha256: string): Promise<ui.GetThreadBlobResponse>;
}

export const coreAttachmentsMethods: CoreAttachmentsMethods = {
  /** An upload (docs/ui-api.md, "Załączniki"): typed by its content, images cleaned of metadata, owned by the user. */
  async uploadAttachment(this: GatewayCore, name: string, data: Uint8Array): Promise<ui.Attachment> {
    let prepared;

    try {
      prepared = await prepareAttachment(name, data, await this.attachmentLimits);
    } catch (error) {
      if (error instanceof AttachmentRejected) throw new InvalidError(error.message);
      throw error;
    }

    const row = await coreAttachments(this, (s) =>
      s.create({ ownerUserId: this[coreState].options.userId, ...prepared }),
    );

    return toUiAttachment(row);
  },

  async getAttachment(
    this: GatewayCore,
    attachmentId: string,
    thumbnail: boolean,
    preview = false,
    read?: Pick<ui.GetAttachmentRequest, "offset" | "limit" | "metadataOnly">,
  ): Promise<ui.GetAttachmentResponse> {
    const row = await coreAttachments(this, (s) => s.owned(this[coreState].options.userId, attachmentId));
    const sha = thumbnail ? row.thumb_sha256 : row.sha256;

    if (!sha) throw new InvalidError("this attachment has no thumbnail");
    const offset = Number(read?.offset ?? 0n);

    if (!Number.isSafeInteger(offset) || offset > 2_147_483_646 || (read?.limit ?? 0) > 1024 * 1024)
      throw new InvalidError("invalid attachment byte range");

    const blob = await coreAttachments(this, (s) =>
      s.blob(
        sha,
        read?.metadataOnly ? 0 : read?.limit || (preview && !thumbnail ? ATTACHMENT_PREVIEW_BYTES : undefined),
        offset,
      ),
    );

    return create(ui.GetAttachmentResponseSchema, {
      attachment: toUiAttachment(row),
      data: blob.data,
      // Deduplication may have kept a generic or video MIME from before audio recognition.
      mimeType: !thumbnail && INLINE_AUDIO_TYPES.has(row.mime_type) ? row.mime_type : blob.mimeType,
      truncated: preview && !thumbnail && BigInt(row.size_bytes) > BigInt(blob.data.length),
      totalSize: blob.totalSize,
      offset: BigInt(offset),
    });
  },

  async getThreadBlob(this: GatewayCore, threadId: string, sha256: string): Promise<ui.GetThreadBlobResponse> {
    const blob = await coreAttachments(this, (s) => s.threadBlob(this[coreState].options.userId, threadId, sha256));

    return create(ui.GetThreadBlobResponseSchema, { data: blob.data, mimeType: blob.mimeType });
  },
};
