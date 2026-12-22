import { base64Encode } from "@bufbuild/protobuf/wire";
import type { ui } from "@canopy/contracts";
import { num, parseObject, str } from "@canopy/domain/json";
import { modelFormat, modelResourcePath, MODEL_PREVIEW_BYTES } from "@canopy/domain/thread-files";
import { attachmentRanges, type FileApi, workspaceRanges } from "../files/file-ranges";

type WorkspaceModel = { threadId: string; path: string; file?: ui.ThreadFile; draft?: string };

export type ModelSource = WorkspaceModel | { attachment: ui.Attachment };

const BRIDGE_BYTES = 128 * 1024;

type Range = { size: number; bytes: Uint8Array };

async function* modelRanges(api: FileApi, source: WorkspaceModel, name: string, signal: AbortSignal) {
  const { threadId, path, file, draft } = source;
  const exact = file?.relativePath ? "./" + file.relativePath.replaceAll("\\", "/") : path;
  const resource = name ? modelResourcePath(exact, name) : undefined;

  if (name && !resource) throw new Error("Invalid model resource");
  const target = resource ?? path;

  if (!name && file && draft !== undefined) {
    const bytes = new TextEncoder().encode(draft);
    yield { size: bytes.length, bytes };

    return;
  }

  for await (const part of workspaceRanges(api, threadId, target, signal, name ? undefined : file)) {
    if (!name && modelFormat(part.path) !== modelFormat(path)) throw new Error("Model changed");
    yield part;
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
          ? attachmentRanges(api, source.attachment, signal, BRIDGE_BYTES)
          : modelRanges(api, source, name, signal);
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
