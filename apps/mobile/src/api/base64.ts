const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const INVALID = 0xff;
const PAD = 61; // "="

const SEXTETS = new Uint8Array(128).fill(INVALID);

for (let index = 0; index < ALPHABET.length; index++) SEXTETS[ALPHABET.charCodeAt(index)] = index;

/** Native in Bun and newer Hermes; absent on older engines and from some TypeScript libs. */
const engine: { prototype: Uint8Array; fromBase64?: (text: string) => Uint8Array<ArrayBuffer> } = Uint8Array;

const malformed = () => new Error("Malformed response chunk.");

/** Native bridges send each chunk as standard padded base64 (iOS `base64EncodedString`, Android `NO_WRAP`). */
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  return engine.fromBase64 ? engine.fromBase64(text) : decodeBase64Blocks(text);
}

/** Engine-independent fallback: one allocation, four characters to three bytes, no intermediate binary string. */
export function decodeBase64Blocks(text: string): Uint8Array<ArrayBuffer> {
  const length = text.length;

  if (length % 4) throw malformed();

  const padding = length && text.charCodeAt(length - 1) === PAD ? (text.charCodeAt(length - 2) === PAD ? 2 : 1) : 0;
  const bytes = new Uint8Array((length / 4) * 3 - padding);
  const full = padding ? length - 4 : length;
  let out = 0;

  for (let index = 0; index < full; index += 4) {
    const word = quad(text, index, 4);
    bytes[out++] = word >> 16;
    bytes[out++] = (word >> 8) & 0xff;
    bytes[out++] = word & 0xff;
  }

  if (padding) {
    const word = quad(text, full, 4 - padding);
    bytes[out++] = word >> 16;

    if (padding === 1) bytes[out] = (word >> 8) & 0xff;
  }

  return bytes;
}

/** Reads `count` significant characters of one block; the rest are padding and count as zero bits. */
function quad(text: string, index: number, count: number) {
  let word = 0;

  for (let offset = 0; offset < 4; offset++) {
    const code = offset < count ? text.charCodeAt(index + offset) : 0x41;
    const value = code < 128 ? SEXTETS[code]! : INVALID;

    if (value === INVALID) throw malformed();
    word = (word << 6) | value;
  }

  return word;
}
