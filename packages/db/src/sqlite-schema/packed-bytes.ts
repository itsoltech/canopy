import type { Database } from "bun:sqlite";

// CPZ1 uses little-endian uint32s. The magic and original length are followed by
// one (absolute end offset, frame XXH32, plaintext XXH32) per chunk, an XXH32
// of that index, then independent Zstandard frames in order.
const magic = 0x315a5043;
const headerBytes = 8;
const entryBytes = 12;
const checksumBytes = 4;
const chunkBytes = 64 * 1024;
const maxFrameBytes = 66 * 1024; // Includes ZSTD_compressBound for a full chunk.
const maxBlobBytes = 1_000_000_000;
const minimumInputBytes = 1024;
const minimumSavings = 64;

function indexSize(originalBytes: number) {
  return headerBytes + Math.ceil(originalBytes / chunkBytes) * entryBytes + checksumBytes;
}

// Bun sizes its output from the frame header. Accept only the single-segment,
// dictionary-free frames emitted here, with exactly the expected content size.
function validFrame(frame: Buffer, expected: number): boolean {
  if (frame.length < 10 || frame.length > maxFrameBytes || frame.readUInt32LE(0) !== 0xfd2fb528) return false;
  const small = expected < 256;

  if (frame[4] !== (small ? 0x20 : 0x60)) return false;

  if ((small ? frame[5] : frame.readUInt16LE(5) + 256) !== expected) return false;

  // Reject trailing frames, even if the first frame declares the correct size.
  let at = small ? 6 : 7;

  while (at + 3 <= frame.length) {
    const block = frame.readUIntLE(at, 3);
    const type = (block >>> 1) & 3;
    const size = block >>> 3;

    if (type === 3 || size > expected) return false;
    at += 3 + (type === 1 ? 1 : size); // Run-length encoded blocks store one byte.

    if (block & 1) return at === frame.length;
  }

  return false;
}

export function packBytes(input: Uint8Array): Uint8Array | null {
  if (input.length < minimumInputBytes || input.length > maxBlobBytes) return null;
  const budget = input.length - minimumSavings;
  let total = indexSize(input.length);
  const index = Buffer.alloc(total);
  const parts: Uint8Array[] = [index];
  index.writeUInt32LE(magic, 0);
  index.writeUInt32LE(input.length, 4);

  for (let start = 0; start < input.length; start += chunkBytes) {
    const chunk = input.subarray(start, start + chunkBytes);
    const frame = Bun.zstdCompressSync(chunk, { level: 3 });
    total += frame.length;

    if (total > budget || !validFrame(frame, chunk.length)) return null;
    const entry = headerBytes + (start / chunkBytes) * entryBytes;
    index.writeUInt32LE(total, entry);
    index.writeUInt32LE(Bun.hash.xxHash32(frame), entry + 4);
    index.writeUInt32LE(Bun.hash.xxHash32(chunk), entry + 8);
    parts.push(frame);
  }

  index.writeUInt32LE(Bun.hash.xxHash32(index.subarray(0, -checksumBytes)), index.length - checksumBytes);

  return Buffer.concat(parts, total);
}

function checkIndex(input: Buffer, originalBytes: number) {
  const size = indexSize(originalBytes);
  const checksum = size - checksumBytes;

  if (
    !Number.isInteger(originalBytes) ||
    originalBytes <= 0 ||
    originalBytes > maxBlobBytes ||
    input.length <= size ||
    input.length >= originalBytes ||
    input.readUInt32LE(0) !== magic ||
    input.readUInt32LE(4) !== originalBytes ||
    input.readUInt32LE(checksum - entryBytes) !== input.length ||
    input.readUInt32LE(checksum) !== Bun.hash.xxHash32(input.subarray(0, checksum))
  )
    throw new Error("Invalid packed bytes index");

  return size;
}

function readChunk(input: Buffer, indexBytes: number, chunk: number, expected: number) {
  const entry = headerBytes + chunk * entryBytes;
  const start = chunk === 0 ? indexBytes : input.readUInt32LE(entry - entryBytes);
  const end = input.readUInt32LE(entry);

  if (start < indexBytes || end > input.length || end <= start) throw new Error("Invalid packed bytes offset");
  const frame = input.subarray(start, end);

  if (!validFrame(frame, expected) || Bun.hash.xxHash32(frame) !== input.readUInt32LE(entry + 4))
    throw new Error("Invalid packed bytes frame");
  const decoded = Bun.zstdDecompressSync(frame);

  if (decoded.length !== expected || Bun.hash.xxHash32(decoded) !== input.readUInt32LE(entry + 8))
    throw new Error("Invalid packed bytes content");

  return decoded;
}

function unpackRange(bytes: Uint8Array, originalBytes: number, offset: number, length: number): Uint8Array {
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const indexBytes = checkIndex(input, originalBytes);
  const end = Math.min(originalBytes, offset + length);

  if (offset >= end) return new Uint8Array(0);

  if (originalBytes <= chunkBytes) {
    const decoded = readChunk(input, indexBytes, 0, originalBytes);

    return new Uint8Array(decoded.buffer, decoded.byteOffset + offset, end - offset);
  }

  const first = Math.floor(offset / chunkBytes);
  const last = Math.floor((end - 1) / chunkBytes);
  const output = new Uint8Array(end - offset);

  for (let chunk = first; chunk <= last; chunk++) {
    const start = chunk * chunkBytes;
    const decoded = readChunk(input, indexBytes, chunk, Math.min(chunkBytes, originalBytes - start));
    output.set(decoded.subarray(Math.max(0, offset - start), end - start), Math.max(0, start - offset));
  }

  return output;
}

export function unpackBytes(input: Uint8Array, originalBytes: number): Uint8Array {
  return unpackRange(input, originalBytes, 0, originalBytes);
}

function sqlRange(bytes: Uint8Array | null, originalBytes: number | null, offset: number, length: number) {
  if (bytes === null) return null;

  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0)
    throw new RangeError("Invalid byte range");

  return originalBytes === null
    ? bytes.subarray(offset, offset + length)
    : unpackRange(bytes, originalBytes, offset, length);
}

export function registerPackedBytes(db: Database) {
  const options = { deterministic: true, safeIntegers: false };
  db.function("canopy_pack", options, (bytes: Uint8Array | null) => (bytes === null ? null : packBytes(bytes)));
  db.function("canopy_unpack", options, (bytes: Uint8Array | null, originalBytes: number | null) =>
    bytes === null || originalBytes === null ? bytes : unpackBytes(bytes, originalBytes),
  );
  db.function("canopy_unpack_range", options, sqlRange);
}
