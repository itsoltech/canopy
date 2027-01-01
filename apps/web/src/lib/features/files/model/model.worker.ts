import { readBytes } from "./read.ts";
import { geometryBuffers, ModelLimit, type Geometry, type ModelSource, type PreviewReply } from "./geometry.ts";
import { obj, stl } from "./mesh.ts";
import { threeMF } from "./three-mf.ts";

declare const self: Worker;

async function read({ src, size, bytes, revision }: ModelSource) {
  if (bytes) return bytes;
  const headers = new Headers();

  if (revision) headers.set("if-match", `"${revision}"`);
  const response = await fetch(src, { cache: "no-store", mode: "same-origin", headers });

  return readBytes(response, size);
}

const parsers = { stl, obj, "3mf": threeMF };

self.onmessage = async ({ data }: MessageEvent<ModelSource>) => {
  const bytes = await read(data).catch(() => undefined);

  if (!bytes) {
    self.postMessage({ error: "transfer" } satisfies PreviewReply);

    return;
  }

  try {
    const result: Geometry = parsers[data.format](bytes);

    if (data.sourceLimit) {
      result.sourceText = new TextDecoder().decode(bytes.subarray(0, data.sourceLimit), {
        stream: data.sourceLimit < bytes.length,
      });
    }

    self.postMessage(result, geometryBuffers(result));
  } catch (cause) {
    self.postMessage({ error: cause instanceof ModelLimit ? "limit" : "invalid" } satisfies PreviewReply);
  }
};
