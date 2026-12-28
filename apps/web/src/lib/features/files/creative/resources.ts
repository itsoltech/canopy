import {
  creativeResourcePath,
  isCreativePath,
  parseCreativeLayer,
  parseCreativePreview,
  type CreativeLayer,
  type CreativePreview,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import { HttpError } from "#lib/shared/http.ts";
import { bodyJson, isJsonObject, isString } from "#lib/shared/json.ts";

const unavailable = "Canopy could not load the preview. Check the connection, then retry.";

function transferFailed(signal: AbortSignal): never {
  signal.throwIfAborted();
  throw new Error(unavailable);
}

function resourceUrl(threadId: string, path: string, route: "video" | "download") {
  const query = new URLSearchParams({ path, creative: "1" });

  return `/api/threads/${encodeURIComponent(threadId)}/files/${route}?${query}`;
}

async function openResource(url: string, signal: AbortSignal, method: "HEAD" | "GET" = "GET") {
  signal.throwIfAborted();

  const response = await fetch(url, {
    method,
    signal,
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    headers: { accept: "application/json" },
  }).catch(() => transferFailed(signal));

  if (!response.ok) {
    const body = response.body && (await bodyJson(response).catch(() => null));
    signal.throwIfAborted();
    const message = isJsonObject(body) ? body["message"] : undefined;

    if (isString(message)) throw new HttpError(response.status, message);

    // HEAD errors have no body.
    if (response.status === 426)
      throw new HttpError(response.status, "Update Canopy on the computer that holds this file, then retry.");

    if (method === "HEAD" && (response.status === 404 || response.status === 415))
      throw new HttpError(response.status, "Canopy could not open the video. Generate the preview again.");
    throw new HttpError(response.status, unavailable);
  }

  signal.throwIfAborted();

  return response;
}

export async function readCreativePreview(target: WorkspaceFileTarget, signal: AbortSignal): Promise<CreativePreview> {
  if (!validExactThreadFilePath(target.path) || !isCreativePath(target.path))
    throw new Error("Open a Creative preview in this workspace.");

  const response = await openResource(resourceUrl(target.threadId, target.path, "download"), signal);
  const text = await response.text().catch(() => transferFailed(signal));
  signal.throwIfAborted();

  return parseCreativePreview(text);
}

export async function creativeVideoUrl(
  target: WorkspaceFileTarget,
  preview: CreativePreview,
  signal: AbortSignal,
): Promise<string> {
  const path = creativeResourcePath(target.path, preview.revision, "video");
  const url = resourceUrl(target.threadId, path, "video");
  const head = await openResource(url, signal, "HEAD");
  const revision = /^"([a-f0-9]{64})"$/.exec(head.headers.get("etag") ?? "")?.[1];

  if (!revision) throw new Error("Canopy could not verify the video. Reload the preview.");

  return `${url}&revision=${revision}`;
}

// Keep decoding incremental even if the browser supplies a large read in one piece.
const DECODE_BYTES = 64 * 1024;
const BATCH_SIZE = 512;
const SLICE_MS = 6;

async function* layerText(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();

      if (done) break;

      for (let i = 0; i < value.length; i += DECODE_BYTES)
        yield decoder.decode(value.subarray(i, i + DECODE_BYTES), { stream: true });
    }

    yield decoder.decode();
  } catch {
    transferFailed(signal);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function readCreativeLayers(
  target: WorkspaceFileTarget,
  preview: CreativePreview,
  signal: AbortSignal,
  onbatch: (batch: readonly CreativeLayer[]) => void,
): Promise<void> {
  signal.throwIfAborted();

  if (preview.layers === "unavailable") return;
  const path = creativeResourcePath(target.path, preview.revision, "layers");
  const response = await openResource(resourceUrl(target.threadId, path, "download"), signal);

  if (!response.body) throw new Error(unavailable);
  let batch: CreativeLayer[] = [];
  let deadline = performance.now() + SLICE_MS;
  const fragments: string[] = [];

  function flush() {
    if (!batch.length) return;
    onbatch(batch);
    signal.throwIfAborted();
    batch = [];
  }

  for await (const text of layerText(response.body, signal)) {
    let start = 0;

    while (start < text.length) {
      // Only scan new characters. A single layer name can span many chunks.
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

      if (batch.length >= BATCH_SIZE) flush();

      if (performance.now() >= deadline) {
        flush();

        if ("scheduler" in globalThis && "yield" in scheduler) await scheduler.yield();
        else await new Promise<void>((resolve) => setTimeout(resolve, 0));

        signal.throwIfAborted();
        deadline = performance.now() + SLICE_MS;
      }
    }

    // Let the timeline paint the available rows before the next network read.
    flush();
  }

  signal.throwIfAborted();

  if (fragments.length) batch.push(parseCreativeLayer(fragments.join("")));
  flush();
}
