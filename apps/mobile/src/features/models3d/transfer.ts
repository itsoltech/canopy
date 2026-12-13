import { base64Encode } from "@bufbuild/protobuf/wire";
import type { Client } from "@connectrpc/connect";
import { FileResolution, type ui } from "@canopy/contracts";
import { num, parseObject, str } from "@canopy/domain/json";
import {
  isExactThreadFilePath,
  modelFormat,
  modelResourcePath,
  MODEL_PREVIEW_BYTES,
  THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
} from "@canopy/domain/thread-files";

type FileApi = Pick<Client<typeof ui.GatewayService>, "getAttachment" | "readThreadFile">;

type WorkspaceModel = { threadId: string; path: string; file?: ui.ThreadFile; draft?: string };

export type ModelSource = WorkspaceModel | { attachment: ui.Attachment };

const BRIDGE_BYTES = 128 * 1024;

type Range = { size: number; bytes: Uint8Array };

async function* workspaceRanges(api: FileApi, source: WorkspaceModel, name: string, signal: AbortSignal) {
  const { threadId, path, file, draft } = source;
  const exact = file?.relativePath ? "./" + file.relativePath.replaceAll("\\", "/") : path;
  const resource = name ? modelResourcePath(exact, name) : undefined;

  if (name && !resource) throw new Error("Invalid model resource");
  const target = resource ?? path;

  if (!name && file && (draft !== undefined || (!file.truncated && file.content.length === Number(file.size)))) {
    const bytes = draft !== undefined ? new TextEncoder().encode(draft) : file.content;
    yield { size: bytes.length, bytes };

    return;
  }

  let offset = 0;
  let revision = "";
  let resolved = "";
  let size = name || !file ? undefined : file.size;

  do {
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

      if (
        !name &&
        (modelFormat(resolved) !== modelFormat(path) || (file?.modelRevision && revision !== file.modelRevision))
      )
        throw new Error("Model changed");
    }

    if (
      !resolved ||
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
      throw new Error("File changed during transfer");
    yield { size: Number(size), bytes: part.content };
    offset += part.content.length;
  } while (offset < Number(size));
}

async function* attachmentRanges(api: FileApi, file: ui.Attachment, signal: AbortSignal) {
  const size = Number(file.sizeBytes);

  for (let start = 0; start < size; start += BRIDGE_BYTES) {
    const offset = BigInt(start);
    const limit = Math.min(BRIDGE_BYTES, size - start);
    const result = await api.getAttachment({ attachmentId: file.id, offset, limit }, { signal, timeoutMs: 40_000 });

    if (
      result.totalSize !== file.sizeBytes ||
      result.offset !== offset ||
      result.data.length !== limit ||
      result.mimeType !== file.mimeType
    )
      throw new Error("Attachment changed");
    yield { size, bytes: result.data };
  }
}

/** The WebView never chooses a thread, attachment or main file. Limit reads across the entire document. */
export function transfer(api: FileApi, source: ModelSource, signal: AbortSignal, send: (reply: string) => void) {
  let available = MODEL_PREVIEW_BYTES;
  let pending = false;
  let last = 0;
  let current: AsyncGenerator<Range> | undefined;
  let remaining = 0;
  let range: Range | undefined;

  return async (raw: string) => {
    if (pending || signal.aborted || raw.length > 25_000) return;
    const message = parseObject(raw);
    const id = num(message["id"]);
    const action = str(message["action"]);

    if (action === "read" && !current && id === last + 1) {
      last = id;
      const name = str(message["name"]);

      if (id > 49 || (id === 1) !== (name === "") || (name && "attachment" in source) || available <= 0) {
        send(JSON.stringify({ action: "failed", id }));

        return;
      }

      current =
        "attachment" in source
          ? attachmentRanges(api, source.attachment, signal)
          : workspaceRanges(api, source, name, signal);
    } else if (action !== "next" || id !== last || !current) return;

    pending = true;

    try {
      if (!range) {
        const result = await current.next();

        if (signal.aborted) return;

        if (result.done) throw new Error("Incomplete model");
        range = result.value;

        if (!remaining) {
          if (range.size < 1 || range.size > available) throw new Error("Model too large");
          available -= range.size;
          remaining = range.size;
        }
      }

      const bytes = range.bytes.subarray(0, BRIDGE_BYTES);
      const size = range.size;
      remaining -= bytes.length;
      range = bytes.length < range.bytes.length ? { size, bytes: range.bytes.subarray(bytes.length) } : undefined;

      if (!remaining) current = undefined;
      send(JSON.stringify({ action: "chunk", id, size, data: base64Encode(bytes) }));
    } catch {
      current = range = undefined;
      remaining = 0;

      if (!signal.aborted) send(JSON.stringify({ action: "failed", id }));
    } finally {
      pending = false;
    }
  };
}
