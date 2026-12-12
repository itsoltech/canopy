import { createHash } from "node:crypto";
import { constants, lstatSync, type BigIntStats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { isAbsolute } from "node:path";
import { FileResolution, type FileContentSchema, type FileDownloadRange } from "@canopy/contracts";
import { streamModel, THREAD_FILE_DOWNLOAD_CHUNK_BYTES } from "@canopy/domain/thread-files";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { CommandError } from "../runtime/host-types.ts";
import type { FileMutation, MutationStat } from "./file-mutation.ts";
import { readPinnedRange } from "./thread-files.ts";

const FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const MAX_POSITION = BigInt(Number.MAX_SAFE_INTEGER);

function revision(path: string, rootIdentity: string, stat: BigIntStats): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        path,
        rootIdentity,
        ...[stat.dev, stat.ino, stat.size, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs].map(String),
      ]),
    )
    .digest("hex");
}

function pinnedRevision(path: string, rootIdentity: string, stat: MutationStat): string {
  return createHash("sha256")
    .update(JSON.stringify([path, rootIdentity, stat.id, stat.version]))
    .digest("hex");
}

/** Bind even a truncated preview to the revision used by the download reader. */
export function modelRevision(path: string, rootIdentity: string, size: bigint, pinned?: FileMutation): string {
  if (!streamModel(path, size)) return "";

  return pinned
    ? pinnedRevision(path, rootIdentity, pinned.stat())
    : revision(path, rootIdentity, lstatSync(path, { bigint: true }));
}

const changed = () => new CommandError("FILE_CHANGED", "The file changed on disk. Download it again.", true);

const compress = promisify(gzip);

async function chunk(
  path: string,
  size: bigint,
  range: FileDownloadRange,
  revision: string,
  content: Uint8Array,
): Promise<MessageInitShape<typeof FileContentSchema>> {
  const gzipOriginalBytes = range.acceptGzip ? content.length : 0;

  return {
    path,
    content: gzipOriginalBytes ? await compress(content, { level: 1 }) : content,
    size,
    resolution: FileResolution.FOUND,
    downloadChunk: { offset: range.offset, revision, gzipOriginalBytes },
  };
}

/** Each range of an exact workspace link reopens a pinned file inside that workspace. */
export function readExactFileChunk(
  file: FileMutation,
  path: string,
  rootIdentity: string,
  range: FileDownloadRange,
): Promise<MessageInitShape<typeof FileContentSchema>> {
  const { offset, expectedRevision, maxBytes } = range;
  const stat = file.stat();
  const size = BigInt(stat.size);

  const current = pinnedRevision(path, rootIdentity, stat);

  if (
    !Number.isSafeInteger(stat.size) ||
    (offset > 0n && offset >= size) ||
    (expectedRevision && current !== expectedRevision)
  )
    throw changed();

  const length = Math.min(
    Number(size - offset),
    maxBytes || THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
    THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
  );

  return chunk(path, size, range, current, readPinnedRange(file, Number(offset), length));
}

/** The first range takes a resolved path. Subsequent ranges must reopen that exact file revision. */
export async function readThreadFileChunk(
  path: string,
  rootIdentity: string,
  range: FileDownloadRange,
): Promise<MessageInitShape<typeof FileContentSchema>> {
  const { offset, expectedRevision, maxBytes } = range;

  if (!isAbsolute(path) || offset > MAX_POSITION)
    throw new CommandError("FILE_RANGE_INVALID", "Could not read this part of the file. Download it again.", true);

  try {
    const entry = await lstat(path, { bigint: true });

    if (!entry.isFile()) throw changed();
    const handle = await open(path, FLAGS);

    try {
      const stat = await handle.stat({ bigint: true });
      const current = revision(path, rootIdentity, stat);

      if (
        !stat.isFile() ||
        current !== revision(path, rootIdentity, entry) ||
        (expectedRevision && current !== expectedRevision)
      )
        throw changed();

      if (stat.size > MAX_POSITION)
        throw new CommandError(
          "FILE_RANGE_INVALID",
          "This file is too large to download. Split it into smaller files.",
          true,
        );

      if (offset > 0n && offset >= stat.size) throw changed();
      const remaining = Number(stat.size - offset);
      const limit = Math.min(maxBytes || THREAD_FILE_DOWNLOAD_CHUNK_BYTES, THREAD_FILE_DOWNLOAD_CHUNK_BYTES);
      const length = Math.min(remaining, limit);
      // Some regular files (for example in procfs) report a size that differs from their actual byte count.
      const buffer = new Uint8Array(length + Number(length === remaining));
      let read = 0;

      while (read < buffer.length) {
        const { bytesRead } = await handle.read(buffer, read, buffer.length - read, Number(offset) + read);

        if (!bytesRead) break;
        read += bytesRead;
      }

      if (
        read !== length ||
        current !== revision(path, rootIdentity, await handle.stat({ bigint: true })) ||
        current !== revision(path, rootIdentity, await lstat(path, { bigint: true }))
      )
        throw changed();

      return await chunk(path, stat.size, range, current, buffer.subarray(0, length));
    } finally {
      await handle.close();
    }
  } catch (cause) {
    if (cause instanceof CommandError) throw cause;

    if (expectedRevision) throw changed();

    throw new CommandError(
      "FILE_READ_FAILED",
      "Could not read this file. Check its path and permissions, then retry.",
      true,
    );
  }
}
