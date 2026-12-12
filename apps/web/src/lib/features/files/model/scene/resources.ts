import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { MODEL_PREVIEW_BYTES } from "#lib/shared/model-preview.ts";
import { check, ModelLimit } from "../geometry.ts";
import type { ModelFile, ModelTarget } from "../load.ts";
import { readBytes } from "../read.ts";
import type { Resource } from "./types.ts";

const options = { cache: "no-store", mode: "same-origin", redirect: "error" } as const;

export class ModelTransferError extends Error {}

export async function sceneBytes(file: ModelFile, src: string, draft: string | undefined, signal: AbortSignal) {
  if (draft !== undefined) {
    const bytes = new TextEncoder().encode(draft);

    if (bytes.length > MODEL_PREVIEW_BYTES) throw new ModelLimit();

    return bytes;
  }

  if (file.size > BigInt(MODEL_PREVIEW_BYTES)) throw new ModelLimit();

  if (!file.truncated && file.content?.length === Number(file.size)) return new Uint8Array(file.content);
  const headers = new Headers();

  if (file.modelRevision) headers.set("if-match", '"' + file.modelRevision + '"');

  try {
    const response = await fetch(src, { ...options, headers, signal });

    return await readBytes(response, Number(file.size));
  } catch {
    throw new ModelTransferError();
  }
}

// Only exact workspace reads in the model directory or its descendants.
// Attachments and out-of-workspace files must carry all their own data.
function resourcePath(base: string, name: string) {
  check(name.length <= 4096 && !/%(?:2f|5c)/i.test(name));
  const relative = decodeURIComponent(name).replace(/^\.\//, "");
  check(/\.(?:bin|mtl|png|jpe?g|webp|avif|bmp|tga|ktx2|dds)$/i.test(relative));
  const path = base.slice(0, base.lastIndexOf("/") + 1) + relative;
  check(validExactThreadFilePath(base) && validExactThreadFilePath(path));

  return path;
}

/** One short-lived, deduplicated fetch queue per import. Charge the root and all sidecars together. */
export function resources(
  target: ModelTarget,
  file: ModelFile,
  signal: AbortSignal,
  rootSize = Number(file.size),
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Resource {
  const pending = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
  const slots: Promise<void>[] = Array.from({ length: 4 }, () => Promise.resolve());
  let available = MODEL_PREVIEW_BYTES - rootSize;

  async function download(threadId: string, path: string) {
    signal.throwIfAborted();

    if (available <= 0) throw new ModelLimit();
    const url = "/api/threads/" + encodeURIComponent(threadId) + "/files/download?" + new URLSearchParams({ path });
    const response = await request(url, { ...options, signal });
    const length = Number(response.headers.get("content-length"));

    if (!response.ok || !Number.isSafeInteger(length) || length <= 0 || length > available) {
      await response.body?.cancel();

      if (length > available) throw new ModelLimit();
      throw new ModelTransferError();
    }

    available -= length;

    return readBytes(response, length);
  }

  return async (name) => {
    check("threadId" in target);
    const base = file.relativePath ? "./" + file.relativePath.replaceAll("\\", "/") : target.path;
    const path = resourcePath(base, name);
    const found = pending.get(path);

    if (found) return found;

    if (pending.size >= 48) throw new ModelLimit();
    const index = pending.size % slots.length;
    const job = slots[index]!.then(() => download(target.threadId, path));
    slots[index] = job.then(
      () => undefined,
      () => undefined,
    );
    pending.set(path, job);

    return job;
  };
}
