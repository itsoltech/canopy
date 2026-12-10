import {
  canonicalPluginPackagePath,
  crc32,
  isPluginPackagePath,
  PLUGIN_ZIP_MAX_ENTRIES,
} from "@canopy/domain/plugin-package";

const MiB = 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 8 * MiB;
const MAX_FILE_BYTES = 8 * MiB;
const MAX_UNPACKED_BYTES = 12 * MiB;

const endSignature = 0x06054b50;
const centralSignature = 0x02014b50;
const localSignature = 0x04034b50;
const descriptorSignature = 0x08074b50;
const utf8Flag = 0x0800;
const descriptorFlag = 0x0008;
const deflateFlags = 0x0006;

interface CentralEntry {
  path: string;
  name: Uint8Array;
  folder: boolean;
  offset: number;
  flags: number;
  method: number;
  checksum: number;
  packed: number;
  size: number;
}

interface ZipEntry extends CentralEntry {
  data: number;
  end: number;
}

function invalid(): never {
  throw new Error("The ZIP has unsupported or damaged entries.");
}

function findDirectory(view: DataView) {
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const firstPossibleEnd = Math.max(0, view.byteLength - 22 - 65535);
  let end = view.byteLength - 22;

  for (; end >= firstPossibleEnd; end--) {
    if (u32(end) === endSignature && end + 22 + u16(end + 20) === view.byteLength) break;
  }

  if (end < firstPossibleEnd) invalid();

  const count = u16(end + 10);
  const size = u32(end + 12);
  const start = u32(end + 16);

  if (
    u16(end + 4) ||
    u16(end + 6) ||
    u16(end + 8) !== count ||
    !count ||
    count > PLUGIN_ZIP_MAX_ENTRIES ||
    start + size !== end
  )
    invalid();

  return { start, end, count };
}

function readCentral(view: DataView, bytes: Uint8Array, start: number, end: number) {
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);

  if (start + 46 > end || u32(start) !== centralSignature) invalid();

  const flags = u16(start + 8);
  const method = u16(start + 10);
  const checksum = u32(start + 16);
  const packed = u32(start + 20);
  const size = u32(start + 24);
  const nameLength = u16(start + 28);
  const next = start + 46 + nameLength + u16(start + 30) + u16(start + 32);
  const mode = u32(start + 38) >>> 16;
  const offset = u32(start + 42);
  const supportedFlags = utf8Flag | descriptorFlag | (method === 8 ? deflateFlags : 0);

  if (
    next > end ||
    u16(start + 34) ||
    (method !== 0 && method !== 8) ||
    flags & ~supportedFlags ||
    size > MAX_FILE_BYTES ||
    packed > bytes.length ||
    (method === 0 && packed !== size)
  )
    invalid();

  const name = bytes.subarray(start + 46, start + 46 + nameLength);

  if (!(flags & utf8Flag) && name.some((byte) => byte > 127)) invalid();
  const rawPath = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(name);
  const folder = rawPath.endsWith("/");
  const path = folder ? rawPath.slice(0, -1) : rawPath;
  const kind = mode & 0xf000;

  if (
    !isPluginPackagePath(path) ||
    (kind && kind !== (folder ? 0x4000 : 0x8000)) ||
    (u32(start + 38) & 0x10 && !folder) ||
    (folder && (size || checksum))
  )
    invalid();

  return { next, entry: { path, name, folder, offset, flags, method, checksum, packed, size } };
}

function readLocal(view: DataView, bytes: Uint8Array, entry: CentralEntry, limit: number): ZipEntry {
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const { offset, flags, method, checksum, packed, size, name } = entry;

  if (
    offset + 30 > limit ||
    u32(offset) !== localSignature ||
    u16(offset + 6) !== flags ||
    u16(offset + 8) !== method ||
    u16(offset + 26) !== name.length
  )
    invalid();

  const data = offset + 30 + name.length + u16(offset + 28);
  let end = data + packed;

  if (end > limit || name.some((byte, index) => bytes[offset + 30 + index] !== byte)) invalid();

  const matches = (at: number) => u32(at) === checksum && u32(at + 4) === packed && u32(at + 8) === size;

  if (flags & descriptorFlag) {
    if ((!matches(offset + 14) && (u32(offset + 14) || u32(offset + 18) || u32(offset + 22))) || end + 12 > limit)
      invalid();

    if (end + 16 <= limit && u32(end) === descriptorSignature && matches(end + 4)) end += 4;

    if (!matches(end)) invalid();
    end += 12;
  } else if (!matches(offset + 14)) invalid();

  return { ...entry, data, end };
}

function readHeaders(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const directory = findDirectory(view);
  const entries = new Map<string, ZipEntry>();
  const canonicalPaths = new Set<string>();
  let expanded = 0;
  let position = directory.start;

  for (let index = 0; index < directory.count; index++) {
    const { entry, next } = readCentral(view, bytes, position, directory.end);
    const canonical = canonicalPluginPackagePath(entry.path);
    expanded += entry.size;

    if (canonicalPaths.has(canonical) || expanded > MAX_UNPACKED_BYTES) invalid();
    canonicalPaths.add(canonical);
    entries.set(entry.path, readLocal(view, bytes, entry, directory.start));
    position = next;
  }

  if (position !== directory.end) invalid();

  let end = 0;

  for (const entry of [...entries.values()].sort((a, b) => a.offset - b.offset)) {
    if (entry.offset !== end) invalid();
    end = entry.end;
  }

  if (end !== directory.start) invalid();

  for (const entry of entries.values()) {
    const segments = entry.path.split("/");
    segments.pop();

    const parent = segments.find((_, index) => {
      const path = segments.slice(0, index + 1).join("/");

      return canonicalPaths.has(canonicalPluginPackagePath(path)) && entries.get(path)?.folder !== true;
    });

    if (parent) invalid();
  }

  return entries;
}

async function inflate(bytes: Uint8Array<ArrayBuffer>, size: number): Promise<Uint8Array<ArrayBuffer>> {
  // Bound how much work one compressed chunk can trigger before checking the expanded limit.
  let position = 0;

  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (position === bytes.length) {
        controller.close();

        return;
      }

      const end = Math.min(position + 1024, bytes.length);
      controller.enqueue(bytes.subarray(position, end));
      position = end;
    },
  });

  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const output = new Uint8Array(size);
  let offset = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();

      if (done) break;

      if (offset + value.length > size) invalid();
      output.set(value, offset);
      offset += value.length;
    }

    if (offset !== size) invalid();

    return output;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export class PluginZip {
  readonly #buffer: ArrayBuffer;
  readonly #entries: ReadonlyMap<string, ZipEntry>;

  constructor(buffer: ArrayBuffer) {
    if (buffer.byteLength > MAX_ARCHIVE_BYTES) invalid();
    this.#buffer = buffer;
    this.#entries = readHeaders(buffer);
  }

  get paths() {
    return [...this.#entries.values()].flatMap((entry) => (entry.folder ? [] : [entry.path]));
  }

  async read(path: string, limit: number): Promise<Uint8Array<ArrayBuffer>> {
    const entry = this.#entries.get(path);

    if (!entry || entry.folder || entry.size > limit) invalid();
    const packed = new Uint8Array(this.#buffer, entry.data, entry.packed);
    const bytes = entry.method === 0 ? packed : await inflate(packed, entry.size);

    if (crc32(bytes) !== entry.checksum) invalid();

    return bytes;
  }
}
