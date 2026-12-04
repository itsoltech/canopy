// oxlint-disable-next-line typescript/triple-slash-reference -- Consumers outside the worker also need the WASM entry's ambient declaration.
/// <reference path="./libheif.d.ts" />
import libheif, { type HeifPixels } from "libheif-js/wasm-bundle";

declare const self: Worker;

export interface HeicRequest {
  source: Uint8Array;
  page: number;
  maxPixels: number;
}

export type HeicReply = HeifPixels | { error: string };

const heicBrands = new Set(["mif1", "msf1", "heic", "heix", "hevc", "hevx"]);

async function decodeHeic({ source, page, maxPixels }: HeicRequest): Promise<HeifPixels> {
  const brand = String.fromCharCode(...source.subarray(8, 12))
    .replace("\0", " ")
    .trim();

  if (!heicBrands.has(brand)) throw new TypeError("input buffer is not a HEIC image");
  await libheif.ready;
  const decoder = new libheif.HeifDecoder();

  try {
    const images = decoder.decode(source);

    try {
      if (!images.length) throw new Error("HEIF image not found");
      const image = images[page];

      if (!image) throw new Error("invalid HEIC image dimensions");
      const width = image.get_width();
      const height = image.get_height();

      if (width * height > maxPixels) throw new Error("invalid HEIC image dimensions");

      return await new Promise<HeifPixels>((resolve, reject) => {
        image.display({ width, height, data: new Uint8ClampedArray(width * height * 4) }, (pixels) => {
          if (pixels) resolve({ width, height, data: pixels.data });
          else reject(new Error("HEIF processing error"));
        });
      });
    } finally {
      for (const image of images) image.free();
    }
  } finally {
    decoder.decoder?.delete();
  }
}

self.onmessage = async ({ data }: MessageEvent<HeicRequest>) => {
  try {
    const pixels = await decodeHeic(data);
    const buffer = pixels.data.buffer;

    self.postMessage(pixels, buffer instanceof ArrayBuffer ? [buffer] : []);
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies HeicReply);
  }
};
