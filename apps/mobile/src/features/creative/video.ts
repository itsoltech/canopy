import { FileResolution } from "@canopy/contracts";
import { attachmentRange, videoType } from "@canopy/domain";
import { creativeResourcePath, type CreativePreview } from "@canopy/domain/creative-preview";
import { THREAD_FILE_DOWNLOAD_CHUNK_BYTES } from "@canopy/domain/thread-files";
import type { VideoRequest, VideoWrite } from "../attachments/video-read";
import { FileChanged, type FileApi } from "../files/file-ranges";

const HEADER_BYTES = 4096;

// Both native socket writers accept at most 256 KiB per write.
const WRITE_BYTES = 256 * 1024;

interface VideoFile {
  resolved: string;
  size: number;
  revision: string;
}

/** One pinned workspace file per player. Decoder requests can seek concurrently. */
export async function creativeVideoReader(
  api: Pick<FileApi, "readThreadFile">,
  threadId: string,
  manifest: string,
  preview: CreativePreview,
  signal: AbortSignal,
) {
  const path = creativeResourcePath(manifest, preview.revision, "video");

  async function load(offset: number, maxBytes: number, lifetime: AbortSignal, pinned?: VideoFile) {
    lifetime.throwIfAborted();
    // The gateway requires an empty revision at byte zero. Check the reply against
    // the original probe even when the player starts over from the beginning.
    const expectedRevision = offset && pinned ? pinned.revision : "";

    const part = await api.readThreadFile(
      { threadId, path, downloadRange: { offset: BigInt(offset), expectedRevision, maxBytes } },
      { signal: lifetime, timeoutMs: 40_000 },
    );

    lifetime.throwIfAborted();
    const size = Number(part.size);
    const chunk = part.downloadChunk;
    const full = Math.min(THREAD_FILE_DOWNLOAD_CHUNK_BYTES, size - offset);

    if (
      !part.path ||
      !Number.isSafeInteger(size) ||
      size <= offset ||
      part.resolution !== FileResolution.FOUND ||
      part.truncated ||
      part.searchIncomplete ||
      chunk?.offset !== BigInt(offset) ||
      chunk.gzipOriginalBytes ||
      !/^[a-f0-9]{64}$/.test(chunk.revision) ||
      (pinned && (part.path !== pinned.resolved || size !== pinned.size || chunk.revision !== pinned.revision)) ||
      (part.content.length !== Math.min(maxBytes, full) && part.content.length !== full)
    )
      throw new FileChanged();

    return { resolved: part.path, size, revision: chunk.revision, bytes: part.content.subarray(0, maxBytes) };
  }

  const file = await load(0, HEADER_BYTES, signal);
  const { size } = file;
  const mimeType = videoType(file.bytes, size);

  if (!mimeType) throw new Error("Canopy could not open the video. Generate the preview again.");

  return async (request: VideoRequest, write: VideoWrite, lifetime: AbortSignal): Promise<void> => {
    lifetime.throwIfAborted();
    const header = request.method === "GET" ? request.range : "";
    const range = header ? attachmentRange(header, size) : { start: 0, end: size - 1 };

    const headers = {
      "Content-Type": mimeType,
      "Content-Disposition": "inline",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Length": range ? String(range.end - range.start + 1) : "0",
    };

    if (!range) return write(416, { ...headers, "Content-Range": `bytes */${size}` }, new Uint8Array(), true);

    if (request.method === "HEAD") return write(200, headers, new Uint8Array(), true);

    const responseHeaders = header
      ? { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}` }
      : headers;

    const status = header ? 206 : 200;

    // Backpressure comes from the socket. A failed write on seek stops further RPCs.
    let offset = range.start;

    while (offset <= range.end) {
      const limit = Math.min(THREAD_FILE_DOWNLOAD_CHUNK_BYTES, range.end - offset + 1);
      const { bytes } = await load(offset, limit, lifetime, file);

      for (let i = 0; i < bytes.length; i += WRITE_BYTES) {
        lifetime.throwIfAborted();
        const data = bytes.subarray(i, i + WRITE_BYTES);
        const first = offset === range.start;
        offset += data.length;
        await write(first ? status : 0, first ? responseHeaders : {}, data, offset > range.end);
      }
    }
  };
}
