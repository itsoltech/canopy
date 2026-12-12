import { check, ModelLimit } from "../geometry.ts";

function pixels(width: number, height: number) {
  check(width > 0 && height > 0);

  if (width > 8192 || height > 8192 || width * height > 16_777_216) throw new ModelLimit();

  return width * height;
}

function jpeg(data: DataView) {
  let i = 2;

  while (i + 4 < data.byteLength && data.getUint8(i++) === 0xff) {
    while (data.getUint8(i) === 0xff) i++;
    const tag = data.getUint8(i++);

    if (tag === 0xda || tag === 0xd9) break;
    const length = data.getUint16(i);
    check(length >= 2 && i + length <= data.byteLength);

    if (tag >= 0xc0 && tag <= 0xcf && tag !== 0xc4 && tag !== 0xc8 && tag !== 0xcc) {
      check(length >= 8);

      return pixels(data.getUint16(i + 5), data.getUint16(i + 3));
    }

    i += length;
  }

  throw new Error("Missing JPEG frame");
}

function avif(data: DataView, start: number, end: number, depth = 0): number {
  let count = 0;
  check(depth < 5);

  for (let i = start; i + 8 <= end;) {
    const length = data.getUint32(i);
    const kind = data.getUint32(i + 4);
    check(length >= 8 && i + length <= end);

    if (kind === 0x69737065) {
      // ispe
      check(length >= 20);
      count = Math.max(count, pixels(data.getUint32(i + 12), data.getUint32(i + 16)));
    } else if (kind === 0x6d657461 || kind === 0x69707270 || kind === 0x6970636f) {
      // meta, iprp, ipco
      count = Math.max(count, avif(data, i + (kind === 0x6d657461 ? 12 : 8), i + length, depth + 1));
    }

    i += length;
  }

  return count;
}

/** Inspect encoded dimensions before handing any texture to a browser or GPU decoder. */
export function checkImage(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const u16 = (offset: number) => view.getUint16(offset, true);

  if (view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452)
    return pixels(view.getUint32(16), view.getUint32(20));

  if (view.getUint16(0) === 0xffd8) return jpeg(view);

  if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    switch (view.getUint32(12)) {
      case 0x56503858: // VP8X
        check(!(bytes[20]! & 2));

        return pixels((u32(24) & 0xffffff) + 1, (u32(27) & 0xffffff) + 1);
      case 0x5650384c: // VP8L
        return pixels((u16(21) & 0x3fff) + 1, ((u32(21) >>> 14) & 0x3fff) + 1);
      case 0x56503820:
        return pixels(u16(26) & 0x3fff, u16(28) & 0x3fff);
    }
  }

  if (view.getUint32(4) === 0x66747970 && view.getUint32(8) === 0x61766966) {
    const count = avif(view, 0, bytes.length);
    check(count > 0);

    return count;
  }

  if (view.getUint16(0) === 0x424d) return pixels(u32(18), Math.abs(view.getInt32(22, true)));

  if (view.getUint32(0) === 0xab4b5458 && view.getUint32(4) === 0x203230bb) {
    check(u32(28) <= 1 && u32(32) <= 1 && u32(36) === 1 && u32(40) <= 14);

    return pixels(u32(20), u32(24));
  }

  if (view.getUint32(0) === 0x44445320) {
    check(u32(24) <= 1 && u32(28) <= 14 && u32(112) === 0);

    return pixels(u32(16), u32(12));
  }

  // Truevision TGA has no required magic number.
  check(bytes[1]! <= 1 && [1, 2, 3, 9, 10, 11].includes(bytes[2]!) && [8, 16, 24, 32].includes(bytes[16]!));

  return pixels(u16(12), u16(14));
}
