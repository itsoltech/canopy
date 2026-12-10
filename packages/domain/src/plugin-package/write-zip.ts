import { crc32 } from "./checksum.ts";

const localHeaderBytes = 30;
const centralHeaderBytes = 46;
const endHeaderBytes = 22;
const utf8Flag = 0x0800;
const zipVersion = 20;
const dosDate = 0x0021; // 1980-01-01

export interface PluginZipFile {
  path: string;
  bytes: Uint8Array;
}

const names = new TextEncoder();

/** Write a classic store-only ZIP with the same filename, sizes and checksum in both headers. */
export function writePluginZip(files: readonly PluginZipFile[]): Uint8Array<ArrayBuffer> {
  const entries = files.map(({ path, bytes }) => ({
    name: names.encode(path),
    bytes,
    checksum: crc32(bytes),
  }));

  const directoryOffset = entries.reduce(
    (size, entry) => size + localHeaderBytes + entry.name.length + entry.bytes.length,
    0,
  );

  const directorySize = entries.reduce((size, entry) => size + centralHeaderBytes + entry.name.length, 0);
  const end = directoryOffset + directorySize;
  const archive = new Uint8Array(end + endHeaderBytes);
  const header = new DataView(archive.buffer);
  let local = 0;
  let central = directoryOffset;

  for (const { name, bytes, checksum } of entries) {
    header.setUint32(local, 0x04034b50, true);
    header.setUint16(local + 4, zipVersion, true);
    header.setUint16(local + 6, utf8Flag, true);
    header.setUint16(local + 12, dosDate, true);
    header.setUint32(local + 14, checksum, true);
    header.setUint32(local + 18, bytes.length, true);
    header.setUint32(local + 22, bytes.length, true);
    header.setUint16(local + 26, name.length, true);
    archive.set(name, local + localHeaderBytes);
    archive.set(bytes, local + localHeaderBytes + name.length);

    header.setUint32(central, 0x02014b50, true);
    header.setUint16(central + 4, zipVersion, true);
    header.setUint16(central + 6, zipVersion, true);
    header.setUint16(central + 8, utf8Flag, true);
    header.setUint16(central + 14, dosDate, true);
    header.setUint32(central + 16, checksum, true);
    header.setUint32(central + 20, bytes.length, true);
    header.setUint32(central + 24, bytes.length, true);
    header.setUint16(central + 28, name.length, true);
    header.setUint32(central + 42, local, true);
    archive.set(name, central + centralHeaderBytes);

    local += localHeaderBytes + name.length + bytes.length;
    central += centralHeaderBytes + name.length;
  }

  header.setUint32(end, 0x06054b50, true);
  header.setUint16(end + 8, entries.length, true);
  header.setUint16(end + 10, entries.length, true);
  header.setUint32(end + 12, directorySize, true);
  header.setUint32(end + 16, directoryOffset, true);

  return archive;
}
