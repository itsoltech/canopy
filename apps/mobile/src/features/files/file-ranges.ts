import type { Client } from "@connectrpc/connect";
import { FileResolution, type ui } from "@canopy/contracts";
import { isExactThreadFilePath, THREAD_FILE_DOWNLOAD_CHUNK_BYTES } from "@canopy/domain/thread-files";

export type FileApi = Pick<Client<typeof ui.GatewayService>, "getAttachment" | "readThreadFile">;

export class FileChanged extends Error {}

/** Resolve once. Exact workspace links must stay exact on every read, including on a linked computer. */
export async function* workspaceRanges(
  api: Pick<FileApi, "readThreadFile">,
  threadId: string,
  target: string,
  signal: AbortSignal,
  file?: ui.ThreadFile,
) {
  if (file && !file.truncated && file.content.length === Number(file.size)) {
    yield { size: file.content.length, bytes: file.content, path: file.path };

    return;
  }

  let offset = 0;
  let revision = "";
  let resolved = "";
  let size = file?.size;

  do {
    signal.throwIfAborted();

    const part = await api.readThreadFile(
      {
        threadId,
        path: offset && !isExactThreadFilePath(target) ? resolved : target,
        downloadRange: {
          offset: BigInt(offset),
          expectedRevision: revision,
          maxBytes: THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
        },
      },
      { signal, timeoutMs: 40_000 },
    );

    const chunk = part.downloadChunk;
    size ??= part.size;

    if (!offset) {
      resolved = part.path;
      revision = chunk?.revision ?? "";

      if (file && (resolved !== file.path || (file.modelRevision && revision !== file.modelRevision)))
        throw new FileChanged();
    }

    if (
      !resolved ||
      !Number.isSafeInteger(Number(size)) ||
      !/^[a-f0-9]{64}$/.test(revision) ||
      part.resolution !== FileResolution.FOUND ||
      part.truncated ||
      part.searchIncomplete ||
      resolved !== part.path ||
      part.size !== size ||
      chunk?.offset !== BigInt(offset) ||
      chunk.revision !== revision ||
      chunk.gzipOriginalBytes ||
      part.content.length !== Math.min(Number(size) - offset, THREAD_FILE_DOWNLOAD_CHUNK_BYTES)
    )
      throw new FileChanged();

    // A truncated preview has no hash. Check the bytes already shown before trusting its detected type.
    if (file && offset < file.content.length) {
      const length = Math.min(file.content.length - offset, part.content.length);

      for (let i = 0; i < length; i++) {
        if (file.content[offset + i] !== part.content[i]) throw new FileChanged();
      }
    }

    yield { size: Number(size), bytes: part.content, path: resolved };
    offset += part.content.length;
  } while (offset < Number(size));
}

export async function* attachmentRanges(
  api: Pick<FileApi, "getAttachment">,
  file: ui.Attachment,
  signal: AbortSignal,
  chunkSize = THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
) {
  const size = Number(file.sizeBytes);

  for (let start = 0; start < size; start += chunkSize) {
    signal.throwIfAborted();
    const offset = BigInt(start);
    const limit = Math.min(chunkSize, size - start);
    const result = await api.getAttachment({ attachmentId: file.id, offset, limit }, { signal, timeoutMs: 40_000 });

    if (
      result.totalSize !== file.sizeBytes ||
      result.offset !== offset ||
      result.data.length !== limit ||
      result.mimeType !== file.mimeType
    )
      throw new FileChanged();
    yield { size, bytes: result.data };
  }
}
