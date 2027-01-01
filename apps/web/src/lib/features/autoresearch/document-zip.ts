/** fflate 0.8.4 writes Zip64 records when the entry count or offsets exceed ZIP32. */
export async function* documentZip(documents: AsyncIterable<{ path: string; content: string }>, signal: AbortSignal) {
  const { Zip, ZipDeflate } = await import("fflate");
  const encoder = new TextEncoder();
  const input = new Uint8Array(64 * 1024);
  const chunks: Uint8Array<ArrayBuffer>[] = [];

  const archive = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });

  try {
    signal.throwIfAborted();

    for await (const { path, content } of documents) {
      const file = new ZipDeflate(path, { level: 1 });
      archive.add(file);
      let offset = 0;

      // Even the source index can be large. Drain each synchronous push before encoding more.
      do {
        signal.throwIfAborted();
        const { read, written } = encoder.encodeInto(content.slice(offset), input);
        offset += read;
        file.push(input.subarray(0, written), offset === content.length);
        yield* chunks;
        chunks.length = 0;
      } while (offset < content.length);
    }

    signal.throwIfAborted();
    archive.end();
    yield* chunks;
  } finally {
    archive.terminate();
  }
}
