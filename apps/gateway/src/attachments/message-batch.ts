import { readSync } from "node:fs";
import { mkdtemp, open, rm, unlink, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PreparedAttachment } from "../store/prepared-attachment.ts";

type LoadFile = () => PreparedAttachment;

/** A large batch must not keep all of its buffers alive through the last worker read.
 * Only the gateway holds the descriptor. The blob writer checks the digest again at commit.
 */
export async function withMessageBatch<T>(
  count: number,
  use: (stage: (file: PreparedAttachment) => Promise<LoadFile>) => Promise<T>,
): Promise<T> {
  if (count === 1) return use(async (file) => () => file);

  const directory = await mkdtemp(join(tmpdir(), "canopy-message-"));
  const path = join(directory, "batch");

  try {
    const handle = await open(path, "wx+", 0o600);

    try {
      if (process.platform !== "win32") await unlink(path);
      let offset = 0;

      return await use(async ({ data, ...metadata }) => {
        const start = offset;
        await handle.writeFile(data);
        offset += data.length;

        return loadFile(handle, start, data.length, metadata);
      });
    } finally {
      await handle.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function loadFile(handle: FileHandle, start: number, length: number, metadata: Omit<PreparedAttachment, "data">) {
  return () => {
    const data = Buffer.alloc(length);
    let offset = 0;

    while (offset < length) {
      const read = readSync(handle.fd, data, offset, length - offset, start + offset);

      if (!read) throw new Error("Incomplete attachment.");
      offset += read;
    }

    return { ...metadata, data };
  };
}
