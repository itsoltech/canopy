import { createWriteStream } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { openPromise } from "yauzl";
import { copySafePath } from "@canopy/domain/workspace-copy";
import { integrity, MAX_BYTES, MAX_ENTRIES, MAX_NAMES_BYTES, refused, sizeLimit } from "./manifest.ts";

/** agent-device normally expands IPA archives itself. Hand it one verified app directory in private staging. */
export async function unpackIpa(path: string, stage: string, signal: AbortSignal) {
  const archive = await openPromise(path, { strictFileNames: true });
  const paths = new Map<string, { path: string; folder: boolean; explicit: boolean }>();
  const directoryModes = new Map<string, number>();
  let bytes = 0;
  let names = 0;
  let bundle = "";
  let plist = false;

  try {
    if (archive.entryCount > MAX_ENTRIES) throw sizeLimit();

    for await (const entry of archive.eachEntry()) {
      signal.throwIfAborted();
      const folder = entry.fileName.endsWith("/");
      const name = folder ? entry.fileName.slice(0, -1) : entry.fileName;
      const mode = entry.externalFileAttributes >>> 16;
      const kind = mode & 0o170000;
      const parts = name.split("/");
      bytes += entry.uncompressedSize;
      names += Buffer.byteLength(entry.fileName);

      if (!Number.isSafeInteger(bytes) || bytes > MAX_BYTES || names > MAX_NAMES_BYTES) throw sizeLimit();

      if (
        !copySafePath(name) ||
        /[<>"|?*]/.test(name) ||
        parts.length > 48 ||
        !entry.canDecodeFileData() ||
        (kind && kind !== (folder ? 0o040000 : 0o100000)) ||
        (folder && entry.uncompressedSize)
      )
        throw refused();

      // ZIP directories can be implicit. A prefix has one spelling and kind, including on case-insensitive APFS.
      let prefix = "";

      for (const [index, part] of parts.entries()) {
        prefix = prefix ? prefix + "/" + part : part;
        const key = prefix.normalize("NFC").toLowerCase();
        const old = paths.get(key);
        const leaf = index === parts.length - 1;
        const directory = !leaf || folder;

        if (old && (old.path !== prefix || old.folder !== directory || (leaf && old.explicit))) throw refused();

        if (!old && paths.size >= MAX_ENTRIES) throw sizeLimit();
        paths.set(key, { path: prefix, folder: directory, explicit: !!old?.explicit || leaf });
      }

      if (parts[0] !== "Payload" || !parts[1]?.toLowerCase().endsWith(".app")) continue;

      if (bundle && bundle !== parts[1]) throw refused("Choose an IPA containing one application.");
      bundle = parts[1];
      const target = join(stage, ...parts.slice(1));
      await mkdir(folder ? target : dirname(target), { recursive: true, mode: 0o700 });

      if (folder) {
        directoryModes.set(target, mode ? mode & 0o777 : 0o755);
        continue;
      }

      if (parts.length === 3 && parts[2] === "Info.plist" && entry.uncompressedSize > 0) plist = true;
      let count = 0;
      let checksum = 0;
      const source = await archive.openReadStreamPromise(entry);
      await pipeline(
        source,
        new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            count += chunk.length;

            if (count > entry.uncompressedSize) return callback(sizeLimit());
            checksum = crc32(chunk, checksum);
            callback(null, chunk);
          },
        }),
        createWriteStream(target, { flags: "wx", mode: 0o600 }),
        { signal },
      );

      if (count !== entry.uncompressedSize || checksum !== entry.crc32) throw integrity();
      await chmod(target, mode ? mode & 0o777 : 0o644);
    }

    if (!bundle || !plist) throw refused("Choose an IPA containing an application and its Info.plist.");

    for (const [dir, mode] of [...directoryModes].sort(([a], [b]) => b.length - a.length)) await chmod(dir, mode);

    return join(stage, bundle);
  } finally {
    archive.close();
  }
}
