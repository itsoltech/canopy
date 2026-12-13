import { modelResourcePath } from "@canopy/domain/thread-files";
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

  if (!file.truncated && file.content?.length === Number(file.size)) {
    const { content } = file;

    if (file.readResource && content.buffer instanceof ArrayBuffer)
      return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);

    return new Uint8Array(content);
  }

  const headers = new Headers();

  if (file.modelRevision) headers.set("if-match", '"' + file.modelRevision + '"');

  try {
    const response = await fetch(src, { ...options, headers, signal });

    return await readBytes(response, Number(file.size));
  } catch {
    throw new ModelTransferError();
  }
}

/** One short-lived, deduplicated fetch queue per import. Charge the root and all sidecars together. */
export function resources(
  target: ModelTarget,
  file: ModelFile,
  signal: AbortSignal,
  rootSize = Number(file.size),
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Resource {
  if (file.readResource) return file.readResource;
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
    const path = modelResourcePath(base, name);
    check(path !== undefined);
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
