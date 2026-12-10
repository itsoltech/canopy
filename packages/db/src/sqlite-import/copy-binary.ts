import type { SQL } from "bun";
import type { ReadableStreamDefaultReader } from "node:stream/web";
import { Buffer } from "node:buffer";

// PostgreSQL's binary COPY stream has a 19-byte header, then tuples of length-prefixed fields.
// A network chunk may end anywhere, including in an integer or in the middle of a large blob.
const signature = Buffer.from("5047434f50590aff0d0a00", "hex");

class CopyReader {
  private chunk = Buffer.alloc(0);

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>) {}

  private async more() {
    const next = await this.reader.read();

    if (next.done) throw new Error("Truncated PostgreSQL COPY stream");
    this.chunk = Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength);
  }

  private take(size: number) {
    const part = this.chunk.subarray(0, size);
    this.chunk = this.chunk.subarray(size);

    return part;
  }

  async bytes(size: number): Promise<Buffer> {
    if (size === 0) return Buffer.alloc(0);

    if (!this.chunk.length) await this.more();

    if (this.chunk.length >= size) return this.take(size);

    const data = Buffer.allocUnsafe(size);
    let offset = 0;

    while (offset < size) {
      if (!this.chunk.length) await this.more();
      const part = this.take(Math.min(size - offset, this.chunk.length));
      part.copy(data, offset);
      offset += part.length;
    }

    return data;
  }

  async checkEnd() {
    if (this.chunk.length || !(await this.reader.read()).done) throw new Error("Unexpected COPY trailer");
  }
}

export async function* copyRows(source: SQL, select: string, width: number) {
  const reader = source.unsafe(`COPY (${select}) TO STDOUT WITH (FORMAT binary)`).readable().getReader();
  const stream = new CopyReader(reader);
  let complete = false;

  try {
    const header = await stream.bytes(19);

    if (!header.subarray(0, signature.length).equals(signature) || header.readBigUInt64BE(11) !== 0n)
      throw new Error("Unsupported PostgreSQL COPY format");

    for (;;) {
      const fields = (await stream.bytes(2)).readInt16BE();

      if (fields === -1) break;

      if (fields !== width) throw new Error("Wrong number of fields in PostgreSQL COPY");
      const row: (Buffer | null)[] = [];

      for (let i = 0; i < fields; i++) {
        const length = (await stream.bytes(4)).readInt32BE();

        if (length < -1) throw new Error("Invalid PostgreSQL COPY field length");
        row.push(length === -1 ? null : await stream.bytes(length));
      }

      yield row;
    }

    await stream.checkEnd();
    complete = true;
  } finally {
    try {
      if (!complete) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}
