import type { Client } from "@connectrpc/connect";
import { attachmentAudioType } from "@canopy/domain/attachment-preview";
import type { ui } from "@canopy/contracts";
import { MAX_ATTACHMENT_FILE_BYTES, attachmentRange } from "@canopy/domain";

export interface VideoRequest {
  serverId: string;
  requestId: string;
  method: string;
  range: string;
}

export type VideoWrite = (
  status: number,
  headers: Record<string, string>,
  data: Uint8Array,
  end: boolean,
) => Promise<void>;

export type VideoApi = Pick<Client<typeof ui.GatewayService>, "getAttachment">;

interface VideoMeta {
  mimeType: string;
  playbackType: string;
  totalSize: bigint;
}

const META_CACHE_LIMIT = 32;
const metaByApi = new WeakMap<VideoApi, Map<string, VideoMeta>>();

function getCachedMeta(api: VideoApi, attachmentId: string): VideoMeta | undefined {
  const map = metaByApi.get(api);
  const entry = map?.get(attachmentId);

  if (!map || !entry) return undefined;
  map.delete(attachmentId);
  map.set(attachmentId, entry);

  return entry;
}

function setCachedMeta(api: VideoApi, attachmentId: string, meta: VideoMeta) {
  let map = metaByApi.get(api);

  if (!map) {
    map = new Map();
    metaByApi.set(api, map);
  }

  map.delete(attachmentId);
  map.set(attachmentId, meta);

  if (map.size > META_CACHE_LIMIT) {
    const oldest = map.keys().next().value;

    if (oldest !== undefined) map.delete(oldest);
  }
}

/** Every seek uses owner-scoped reads over the existing pinned, routed client, including linked computers. */
export async function readVideoRequest(
  api: VideoApi,
  attachmentId: string,
  request: VideoRequest,
  write: VideoWrite,
  signal: AbortSignal,
) {
  let meta = getCachedMeta(api, attachmentId);

  if (!meta) {
    const fetched = await api.getAttachment({ attachmentId, metadataOnly: true }, { signal });
    const fetchedSize = Number(fetched.totalSize);

    const playbackType = /^video\/(mp4|webm|quicktime)$/.test(fetched.mimeType)
      ? fetched.mimeType
      : attachmentAudioType({ name: fetched.attachment?.name ?? "", mimeType: fetched.mimeType });

    if (
      !playbackType ||
      !Number.isSafeInteger(fetchedSize) ||
      fetchedSize < 1 ||
      fetchedSize > MAX_ATTACHMENT_FILE_BYTES ||
      fetched.data.length
    )
      throw new Error("Update the computer to play this file, or save the file to open it in another app.");
    meta = { playbackType, mimeType: fetched.mimeType, totalSize: fetched.totalSize };
    setCachedMeta(api, attachmentId, meta);
  }

  const size = Number(meta.totalSize);
  const header = request.method === "GET" ? request.range : "";
  const range = header ? attachmentRange(header, size) : { start: 0, end: size - 1 };

  const headers = {
    "Content-Type": meta.playbackType,
    "Content-Disposition": "inline",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": range ? String(range.end - range.start + 1) : "0",
  };

  if (!range) {
    await write(416, { ...headers, "Content-Range": `bytes */${size}`, "Content-Length": "0" }, new Uint8Array(), true);

    return;
  }

  await write(
    header ? 206 : 200,
    header ? { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : headers,
    new Uint8Array(),
    request.method === "HEAD",
  );

  if (request.method === "HEAD") return;

  for (let offset = range.start; offset <= range.end;) {
    signal.throwIfAborted();
    const limit = Math.min(256 * 1024, range.end - offset + 1);
    const response = await api.getAttachment({ attachmentId, offset: BigInt(offset), limit }, { signal });

    if (
      response.offset !== BigInt(offset) ||
      response.totalSize !== meta.totalSize ||
      response.data.length !== limit ||
      response.mimeType !== meta.mimeType
    )
      throw new Error("Could not load the file. Check the connection, then retry.");
    offset += response.data.length;
    await write(0, {}, response.data, offset > range.end);
  }
}
