import { error, json } from "@sveltejs/kit";
import type { Client } from "@connectrpc/connect";
import { FileResolution, type ui } from "@canopy/contracts";
import { attachmentRange, videoType } from "@canopy/domain";
import {
  isExactThreadFilePath,
  modelFormat,
  THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
  validExactThreadFilePath,
} from "@canopy/domain/thread-files";
import { MODEL_PREVIEW_BYTES } from "#lib/shared/model-preview.ts";
import { fileDisposition } from "./files.ts";

type FileApi = Pick<Client<typeof ui.GatewayService>, "readThreadFile">;

type Target = { threadId: string; path: string; itemId: string };

type Mode = "download" | "check" | "video" | "model";

const TIMEOUT_MS = 35_000;
const DOWNLOAD_WINDOW = 4;

// Four reads share bandwidth and each has a 30 s worker deadline. Leave room for jitter.
const SLOW_RANGE_MS = 5_000;

// Across this BFF, only reads ahead of demand share this budget. A reader never waits for a slot.
const MAX_PREFETCHED_RANGES = 12;
let prefetchedRanges = 0;

// The container sniffer inspects at most the 4 KiB WebM header or the MP4/MOV file type box header.
const VIDEO_HEADER_BYTES = 4096;
const CHANGED = "The file changed during the transfer. Open it again.";
export const FILE_TRANSFER_UPDATE = "Update Canopy on the computer that holds this file, then retry.";

function downloadName(path: string): string {
  const name = path
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/[\p{Cc}\p{Bidi_Control}<>:"|?*]/gu, "_")
    .trim()
    .replace(/[. ]+$/, "");

  if (!name) return "download";

  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[. ]|$)/i.test(name) ? "_" + name : name;
}

function validChunk(
  file: ui.ThreadFile,
  first: Pick<ui.ThreadFile, "path" | "size" | "downloadChunk">,
  offset: number,
  limit: number,
): boolean {
  // Workers predating max_bytes always return up to one full chunk, even for a two-byte range.
  const fullChunk = Math.min(Number(first.size) - offset, THREAD_FILE_DOWNLOAD_CHUNK_BYTES);

  const raw = file.downloadChunk?.gzipOriginalBytes;

  if (Boolean(raw) !== Boolean(first.downloadChunk?.gzipOriginalBytes)) return false;

  if (raw) {
    const bytes = file.content;

    if (
      raw !== fullChunk ||
      bytes.length < 18 ||
      bytes.length > fullChunk + 1024 ||
      bytes[0] !== 0x1f ||
      bytes[1] !== 0x8b ||
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.length - 4, true) !== raw
    )
      return false;
  }

  return (
    file.resolution === FileResolution.FOUND &&
    !file.truncated &&
    file.path === first.path &&
    file.size === first.size &&
    file.downloadChunk?.offset === BigInt(offset) &&
    file.downloadChunk.revision === first.downloadChunk?.revision &&
    (Boolean(raw) || file.content.length === Math.min(limit, fullChunk) || file.content.length === fullChunk)
  );
}

function fileBody(
  first: ui.ThreadFile,
  { start, end }: { start: number; end: number },
  request: Request,
  allowPrefetch: boolean,
  read: (offset: number, maxBytes: number, signal: AbortSignal) => Promise<Uint8Array>,
) {
  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal]);
  const raw = first.downloadChunk?.gzipOriginalBytes;
  let initial: Uint8Array | undefined = raw ? first.content : first.content.subarray(start, end + 1);
  let next = start + (raw || initial.length);
  const pending: Promise<Uint8Array | void>[] = [];
  let prefetchEnabled = allowPrefetch;

  async function readNext() {
    const offset = next;
    const maxBytes = Math.min(THREAD_FILE_DOWNLOAD_CHUNK_BYTES, end - offset + 1);
    next += maxBytes;

    try {
      const started = performance.now();
      const bytes = await read(offset, maxBytes, signal);

      if (performance.now() - started >= SLOW_RANGE_MS) prefetchEnabled = false;

      return bytes;
    } catch (cause) {
      // Observe every failure immediately, even when an earlier range or the reader is stalled.
      return abort.abort(cause);
    }
  }

  // Completed ranges still occupy a slot until consumed. Only a downstream pull can refill the window.
  function prefetch() {
    while (next <= end && pending.length < DOWNLOAD_WINDOW && prefetchedRanges < MAX_PREFETCHED_RANGES) {
      const range = readNext();

      if (signal.aborted) return;
      pending.push(range);
      prefetchedRanges++;
    }
  }

  function discard() {
    initial = undefined;
    prefetchedRanges -= pending.length;
    pending.length = 0;
  }

  let detach: () => void;

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const fail = () => {
          discard();
          controller.error(signal.reason);
        };

        detach = () => signal.removeEventListener("abort", fail);

        if (signal.aborted) fail();
        else signal.addEventListener("abort", fail, { once: true });
      },
      async pull(controller) {
        // A video seek may start beyond the initial probe. Previews and busy downloads read on demand.
        const bytes = initial?.length ? initial : await (pending[0] ?? readNext());
        initial = undefined;

        if (!bytes || signal.aborted) return;

        if (pending.length) {
          void pending.shift();
          prefetchedRanges--;
        }

        controller.enqueue(bytes);

        if (!pending.length && next > end) {
          detach();
          controller.close();
        } else if (prefetchEnabled && !signal.aborted) prefetch();
      },
      cancel() {
        detach();
        discard();
        abort.abort();
      },
    },
    { highWaterMark: 0 },
  );
}

export async function threadFileStream(
  api: FileApi,
  target: Target,
  request: Request,
  mode: Mode,
  query = new URL(request.url).searchParams,
): Promise<Response> {
  const video = mode === "video";
  const pinned = video ? query.get("revision") : null;
  const creative = query.get("creative") === "1" || pinned !== null;

  // Only ./ keeps the worker's no-symlink workspace check on every range.
  if (creative && !validExactThreadFilePath(target.path)) error(400, "Open a Creative preview in this workspace.");

  // A media element cannot send If-Match. Its URL must carry the strong ETag from HEAD.
  if (creative && video && request.method !== "HEAD" && !pinned) error(412, CHANGED);

  const limit = mode === "check" ? 1 : video ? VIDEO_HEADER_BYTES : THREAD_FILE_DOWNLOAD_CHUNK_BYTES;
  const format = mode === "model" ? modelFormat(target.path) : undefined;

  if (mode === "model" && !format) error(415, "Choose an STL, OBJ, 3MF, GLB, glTF or FBX file.");

  const acceptGzip = format === "stl" || format === "obj" || format === "gltf";
  const started = performance.now();

  const first = await api.readThreadFile(
    { ...target, downloadRange: { maxBytes: limit, acceptGzip } },
    { signal: request.signal, timeoutMs: TIMEOUT_MS },
  );

  const allowPrefetch = mode === "download" && performance.now() - started < SLOW_RANGE_MS;

  if (first.resolution === FileResolution.AMBIGUOUS || first.searchIncomplete)
    error(409, "Canopy could not choose one file. Use the full path.");

  if (first.resolution === FileResolution.NOT_FOUND || first.resolution === FileResolution.DELETED)
    error(404, "Canopy could not find this file. Check its path, then retry.");

  const revision = first.downloadChunk?.revision;

  if (!revision) error(426, FILE_TRANSFER_UPDATE);
  const size = Number(first.size);
  const gzip = Boolean(first.downloadChunk?.gzipOriginalBytes);

  const expected = request.headers.get("if-match");

  if ((format && expected && expected !== `"${revision}"`) || (pinned !== null && pinned !== revision))
    error(412, CHANGED);

  if (format && size > MODEL_PREVIEW_BYTES) error(413, "This model exceeds the preview limit. Open a smaller file.");

  if (
    !first.path ||
    (gzip && !acceptGzip) ||
    (format && modelFormat(first.path) !== format) ||
    !Number.isSafeInteger(size) ||
    !/^[a-f0-9]{64}$/.test(revision) ||
    !validChunk(first, first, 0, limit)
  )
    error(409, CHANGED);

  if (mode === "check") return json({});

  // A gzip member per source range. The preview worker decodes them without a second compression pass.
  const mimeType = video ? videoType(first.content, size) : gzip ? "application/gzip" : "application/octet-stream";

  if (!mimeType) error(415, "Canopy cannot play this file. Open it in another app.");

  const headers = new Headers({
    "content-type": mimeType,
    "content-disposition": fileDisposition(downloadName(first.path), video),
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "same-origin",
  });

  const etag = `"${revision}"`;

  if (video || creative) headers.set("x-accel-buffering", "no");

  if (video) {
    headers.set("accept-ranges", "bytes");
    headers.set("etag", etag);
  }

  const ifRange = request.headers.get("if-range");

  const rangeHeader =
    video && request.method === "GET" && (ifRange === null || ifRange === etag) ? request.headers.get("range") : null;

  const range = rangeHeader === null ? { start: 0, end: size - 1 } : attachmentRange(rangeHeader, size);

  if (!range) {
    headers.set("content-range", `bytes */${size}`);
    headers.set("content-length", "0");

    return new Response(null, { status: 416, headers });
  }

  const { start, end } = range;

  if (!gzip) headers.set("content-length", String(end - start + 1));

  if (rangeHeader !== null) headers.set("content-range", `bytes ${start}-${end}/${size}`);

  const resumePath = isExactThreadFilePath(target.path) ? target.path : first.path;
  const identity = { path: first.path, size: first.size, downloadChunk: first.downloadChunk };

  const body =
    size === 0 || request.method === "HEAD"
      ? null
      : fileBody(first, range, request, allowPrefetch, async (offset, maxBytes, signal) => {
          const chunk = await api.readThreadFile(
            {
              threadId: target.threadId,
              path: resumePath,
              downloadRange: { offset: BigInt(offset), expectedRevision: revision, maxBytes, acceptGzip: gzip },
            },
            { signal, timeoutMs: TIMEOUT_MS },
          );

          if (!validChunk(chunk, identity, offset, maxBytes)) throw new Error(CHANGED);

          return gzip ? chunk.content : chunk.content.subarray(0, maxBytes);
        });

  return new Response(body, { status: rangeHeader === null ? 200 : 206, headers });
}
