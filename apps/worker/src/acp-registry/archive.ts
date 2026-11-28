import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, open, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createGunzip } from "node:zlib";
import { extract, list, ReadEntry } from "tar";
import { openPromise } from "yauzl";
import { RegistryError, relativeFile, type Distribution } from "./manifest.ts";

const expandedLimit = 1024 ** 3;
const entryLimit = 16384;
const unsafeArchive = () => new RegistryError("The ACP agent archive contains an unsafe or unsupported entry.");
const archiveLimit = () => new RegistryError("The ACP agent archive exceeds the extraction limits.");

class ArchiveContents {
  readonly files = new Set<string>();
  readonly #names = new Map<string, string>();
  #bytes = 0;
  #entries = 0;

  add(name: string, directory: boolean, size: number): string {
    this.#entries++;
    this.#bytes += size;

    if (!Number.isSafeInteger(size) || size < 0 || this.#bytes > expandedLimit || this.#entries > entryLimit)
      throw archiveLimit();

    if (directory && (name === "." || name === "./")) return ".";
    const path = relativeFile(name);

    if (!path || (directory && size)) throw unsafeArchive();

    let prefix = "";

    for (const part of path.split("/")) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const key = prefix.normalize("NFC").toLowerCase();
      const previous = this.#names.get(key);

      if (previous && (prefix !== previous || this.files.has(previous) || (prefix === path && !directory)))
        throw unsafeArchive();
      this.#names.set(key, prefix);
    }

    if (!directory) this.files.add(path);

    return path;
  }

  command(cmd: string): string {
    if (this.files.has(cmd)) return cmd;
    // Some publishers ship a single enclosing release folder.
    const matches = [...this.files].filter((name) => name.endsWith(`/${cmd}`));

    if (matches.length === 1) return matches[0]!;
    throw new RegistryError("The ACP agent archive does not contain the declared executable at a unique path.");
  }
}

function byteLimit(max: number, observe?: (chunk: Buffer) => void) {
  let bytes = 0;

  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;

      if (bytes > max) return done(archiveLimit());
      observe?.(chunk);
      done(null, chunk);
    },
  });
}

async function tarGzip(file: string, directory: string, contents: ArchiveContents, signal: AbortSignal) {
  // Inspect the same private file before extraction. Bound the entire gzip output, including GNU/PAX metadata.
  let problem: Error | undefined;

  const reader = list({
    strict: true,
    // This stream is already gunzipped. Limit nested compression during the parser's own format detection.
    maxDecompressionRatio: 1,
    brotli: false,
    zstd: false,
    maxMetaEntrySize: 1024 * 1024,
    onReadEntry(entry) {
      if (problem) return;

      try {
        if (!["Directory", "File", "OldFile", "ContiguousFile"].includes(entry.type) || entry.linkpath)
          throw unsafeArchive();
        contents.add(entry.path, entry.type === "Directory", entry.size);
      } catch (error) {
        problem = error instanceof RegistryError ? error : unsafeArchive();
      }
    },
  });

  reader.on("ignoredEntry", () => {
    problem = unsafeArchive();
  });
  await pipeline(createReadStream(file), createGunzip(), byteLimit(expandedLimit), reader, { signal });

  if (problem) throw problem;
  signal.throwIfAborted();
  await extract({
    file,
    cwd: directory,
    strict: true,
    preserveOwner: false,
    noMtime: true,
    keep: true,
    maxMetaEntrySize: 1024 * 1024,
    filter(_name, entry) {
      if (signal.aborted || !(entry instanceof ReadEntry)) return false;
      entry.mode = entry.type === "Directory" || (entry.mode ?? 0) & 0o111 ? 0o700 : 0o600;

      return true;
    },
  });
}

async function zip(file: string, directory: string, contents: ArchiveContents, signal: AbortSignal) {
  const archive = await openPromise(file, { strictFileNames: true });

  try {
    if (archive.entryCount > entryLimit) throw archiveLimit();

    for await (const entry of archive.eachEntry()) {
      signal.throwIfAborted();
      const mode = entry.externalFileAttributes >>> 16;
      const kind = mode & 0o170000;
      const folder = entry.fileName.endsWith("/");

      if ((kind && kind !== (folder ? 0o040000 : 0o100000)) || !entry.canDecodeFileData()) throw unsafeArchive();
      const path = join(directory, contents.add(entry.fileName, folder, entry.uncompressedSize));
      await mkdir(folder ? path : dirname(path), { recursive: true, mode: 0o700 });

      if (folder) continue;
      let checksum = 0;
      const source = await archive.openReadStreamPromise(entry);
      await pipeline(
        source,
        byteLimit(entry.uncompressedSize, (chunk) => {
          checksum = crc32(chunk, checksum);
        }),
        createWriteStream(path, { flags: "wx", mode: mode & 0o111 ? 0o700 : 0o600 }),
        { signal },
      );

      if (checksum !== entry.crc32) throw new RegistryError("The ACP agent ZIP checksum did not match.");
    }
  } finally {
    archive.close();
  }
}

async function rawBinary(file: string, target: string, platform: string) {
  const fd = await open(file, "r");

  try {
    const head = Buffer.alloc(4);
    await fd.read(head, 0, head.length, 0);
    const magic = head.toString("hex");

    const expected = platform.startsWith("linux-")
      ? magic === "7f454c46"
      : platform.startsWith("windows-")
        ? magic.startsWith("4d5a")
        : ["feedface", "cefaedfe", "feedfacf", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"].includes(
            magic,
          );

    if (!expected) throw new RegistryError("The ACP download is not a native executable for this operating system.");
  } finally {
    await fd.close();
  }

  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await rename(file, target);
}

export async function unpackBinary(
  dist: Extract<Distribution, { kind: "binary" }>,
  file: string,
  directory: string,
  platform: string,
  signal: AbortSignal,
) {
  const contents = new ArchiveContents();
  let command = dist.cmd;

  if (dist.format === "raw") await rawBinary(file, join(directory, command), platform);
  else {
    if (dist.format === "zip") await zip(file, directory, contents, signal);
    else await tarGzip(file, directory, contents, signal);
    command = contents.command(command);
  }

  signal.throwIfAborted();
  await chmod(join(directory, command), 0o700);

  return command;
}
