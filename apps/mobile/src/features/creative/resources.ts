import {
  creativeResourcePath,
  isCreativePath,
  parseCreativeLayer,
  parseCreativePreview,
  type CreativeLayer,
  type CreativePreview,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { TimelineView } from "@canopy/domain/timeline-view";
import { workspaceRanges, type FileApi } from "../files/file-ranges";
import { creativeVideoReader } from "./video";

type Reader = Pick<FileApi, "readThreadFile">;

const DECODE_BYTES = 64 * 1024;
const SLICE_MS = 6;

async function* resourceText(api: Reader, threadId: string, path: string, signal: AbortSignal) {
  // Keep the decoder across both RPCs and smaller JS slices. Either may split a UTF-8 character.
  const decoder = new TextDecoder("utf-8", { fatal: true });

  for await (const { bytes } of workspaceRanges(api, threadId, path, signal)) {
    for (let start = 0; start < bytes.length; start += DECODE_BYTES) {
      signal.throwIfAborted();
      yield decoder.decode(bytes.subarray(start, start + DECODE_BYTES), { stream: true });
    }
  }

  signal.throwIfAborted();
  yield decoder.decode();
}

export async function readPreview(
  api: Reader,
  threadId: string,
  view: TimelineView,
  signal: AbortSignal,
): Promise<CreativePreview> {
  signal.throwIfAborted();
  const { path, revision } = view;

  if (!validExactThreadFilePath(path) || !isCreativePath(path))
    throw new Error("Open a Creative preview in this workspace.");

  const target = revision === undefined ? path : creativeResourcePath(path, revision, "manifest");
  const parts: string[] = [];

  for await (const text of resourceText(api, threadId, target, signal)) parts.push(text);
  signal.throwIfAborted();
  const preview = parseCreativePreview(parts.join(""));

  if (revision !== undefined && preview.revision !== revision)
    throw new Error("The requested version does not match this preview. Reload the latest version.");

  return preview;
}

export async function readLayers(
  api: Reader,
  threadId: string,
  path: string,
  preview: CreativePreview,
  signal: AbortSignal,
  onbatch: (rows: readonly CreativeLayer[]) => void,
): Promise<void> {
  signal.throwIfAborted();

  if (preview.layers === "unavailable") return;
  const target = creativeResourcePath(path, preview.revision, "layers");
  const fragments: string[] = [];
  let batch: CreativeLayer[] = [];
  let deadline = performance.now() + SLICE_MS;

  function flush() {
    if (!batch.length) return;
    onbatch(batch);
    signal.throwIfAborted();
    batch = [];
  }

  for await (const text of resourceText(api, threadId, target, signal)) {
    let start = 0;

    while (start < text.length) {
      // Scan only new text. A single record may span several ranges.
      const end = text.indexOf("\n", start);

      if (end < 0) {
        fragments.push(text.slice(start));
        start = text.length;
      } else {
        const tail = text.slice(start, end);
        batch.push(parseCreativeLayer(fragments.length ? fragments.join("") + tail : tail));
        fragments.length = 0;
        start = end + 1;
      }

      if (performance.now() >= deadline) {
        flush();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        deadline = performance.now() + SLICE_MS;
      }
    }

    flush();
  }

  signal.throwIfAborted();

  if (fragments.length) batch.push(parseCreativeLayer(fragments.join("")));
  flush();
}

export async function openCreativeStream(
  api: Reader,
  threadId: string,
  path: string,
  preview: CreativePreview,
  signal: AbortSignal,
  onError: () => void,
) {
  const read = await creativeVideoReader(api, threadId, path, preview, signal);
  const { openMediaStream } = await import("../attachments/video-stream");
  signal.throwIfAborted();

  return openMediaStream(read, signal, onError);
}
