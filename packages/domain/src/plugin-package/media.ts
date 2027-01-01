import { crc32 } from "./checksum.ts";

export const PLUGIN_IMAGE_MIME = "image/png";
export const PLUGIN_AUDIO_MIME = "audio/wav";
export const MAX_PACKAGE_PIXELS = 8_000_000;

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

const allowedDepths = new Map([
  [0, [1, 2, 4, 8, 16]],
  [2, [8, 16]],
  [3, [1, 2, 4, 8]],
  [4, [8, 16]],
  [6, [8, 16]],
]);

const pngAncillarySizes = new Map([
  ["gAMA", 4],
  ["cHRM", 32],
  ["sRGB", 1],
  ["pHYs", 9],
]);

function validTransparency(color: number, size: number, paletteSize: number) {
  if (color === 0) return size === 2;

  if (color === 2) return size === 6;

  return color === 3 && size > 0 && size <= paletteSize;
}

export function isStaticPng(bytes: Uint8Array<ArrayBuffer>, maxImageSide: number): boolean {
  if (bytes.length < 45 || pngSignature.some((value, index) => bytes[index] !== value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const color = view.getUint8(25);
  const depth = view.getUint8(24);

  if (
    !width ||
    !height ||
    width > maxImageSide ||
    height > maxImageSide ||
    !allowedDepths.get(color)?.includes(depth) ||
    view.getUint8(26) ||
    view.getUint8(27) ||
    view.getUint8(28) > 1
  )
    return false;

  let paletteSize = 0;
  let startedImage = false;
  let imageBytes = 0;
  const ancillary = new Set<string>();
  const decoder = new TextDecoder();
  let offset = 8;

  for (let chunk = 0; chunk < 1024 && offset + 12 <= bytes.length; chunk++) {
    const size = view.getUint32(offset);
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const data = offset + 8;
    const end = data + size + 4;

    if (end > bytes.length || crc32(bytes.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4)) return false;

    if (offset === 8) {
      if (type !== "IHDR" || size !== 13) return false;
    } else if (type === "IEND") {
      return size === 0 && end === bytes.length && imageBytes > 0;
    } else if (type === "IDAT") {
      if (color === 3 && !paletteSize) return false;
      startedImage = true;
      imageBytes += size;
    } else {
      if (startedImage || ancillary.has(type)) return false;

      if (type === "PLTE") {
        if (color === 0 || color === 4 || !size || size > 768 || size % 3) return false;
        paletteSize = size / 3;

        if (color === 3 && paletteSize > 2 ** depth) return false;
      } else if (type === "tRNS") {
        if (!validTransparency(color, size, paletteSize)) return false;
      } else if (pngAncillarySizes.get(type) !== size) return false;
      ancillary.add(type);
    }

    offset = end;
  }

  return false;
}

function isPcmWave(bytes: Uint8Array<ArrayBuffer>): boolean {
  if (bytes.length < 45) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const decoder = new TextDecoder();
  const tag = (offset: number) => decoder.decode(bytes.subarray(offset, offset + 4));

  if (
    tag(0) !== "RIFF" ||
    tag(8) !== "WAVE" ||
    tag(12) !== "fmt " ||
    tag(36) !== "data" ||
    u32(4) !== bytes.length - 8 ||
    u32(16) !== 16 ||
    u16(20) !== 1
  )
    return false;
  const channels = u16(22);
  const sampleRate = u32(24);
  const bits = u16(34);
  const dataLength = u32(40);
  const frameSize = (channels * bits) / 8;

  return (
    (channels === 1 || channels === 2) &&
    (bits === 8 || bits === 16) &&
    sampleRate >= 8000 &&
    sampleRate <= 48000 &&
    u16(32) === frameSize &&
    u32(28) === frameSize * sampleRate &&
    dataLength > 0 &&
    dataLength % frameSize === 0 &&
    dataLength <= 10 * frameSize * sampleRate &&
    44 + dataLength + (dataLength % 2) === bytes.length
  );
}

export function verifyPluginAsset(path: string, bytes: Uint8Array<ArrayBuffer>) {
  if (path.endsWith(".png") && isStaticPng(bytes, 2048)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    return { type: PLUGIN_IMAGE_MIME, pixels: view.getUint32(16) * view.getUint32(20) };
  }

  if (path.endsWith(".wav") && isPcmWave(bytes)) return { type: PLUGIN_AUDIO_MIME, pixels: 0 };

  return undefined;
}
