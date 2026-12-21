import { create, fromBinary, mergeFromBinary, toBinary } from "@bufbuild/protobuf";
import { BinaryReader } from "@bufbuild/protobuf/wire";
import { ui } from "@canopy/contracts";

const blockSize = 8;
const reuseBudget = 4 * 1024 * 1024;
const sliceMs = 4;

type Row = ui.Turn | ui.TimelineItem;

interface Block {
  rows: Row[];
  bytes: Uint8Array;
}

const schema = ui.ThreadSnapshotSchema;

/**
 * Concatenating repeated protobuf fields is equivalent to encoding them together.
 * A block is reusable only when every immutable row is still in the same position.
 * Weak keys let a closed conversation go even before the next checkpoint.
 */
export class ThreadSnapshotEncoder {
  #blocks = new WeakMap<Row, Block>();

  encode(snapshot: ui.ThreadSnapshot): Generator<void, Uint8Array>;
  encode(snapshot: ui.ThreadSnapshot, maxBytes: number): Generator<void, Uint8Array | undefined>;
  *encode(snapshot: ui.ThreadSnapshot, maxBytes = Infinity): Generator<void, Uint8Array | undefined> {
    let start = performance.now();
    const header = toBinary(schema, create(schema, { thread: snapshot.thread }));
    let size = header.byteLength;

    if (size > maxBytes) return;
    const parts: Uint8Array[] = [header];
    const next = new WeakMap<Row, Block>();
    let cached = 0;

    // Fields 2 and 3, in wire order, between the header and the remaining fields (including unknowns).
    for (const field of ["turns", "items"] as const) {
      const rows = snapshot[field];

      for (let i = 0; i < rows.length; i += blockSize) {
        const first = rows[i]!;
        let block = this.#blocks.get(first);
        const count = Math.min(blockSize, rows.length - i);

        if (!block || block.rows.length !== count || !block.rows.every((row, index) => rows[i + index] === row)) {
          const group = rows.slice(i, i + count);
          block = { rows: group, bytes: toBinary(schema, create(schema, { [field]: group })) };
        }

        // A speculative write can stop before encoding later pages or allocating the joined buffer.
        size += block.bytes.byteLength;

        if (size > maxBytes) return;
        parts.push(block.bytes);

        if (cached + block.bytes.length <= reuseBudget) {
          next.set(first, block);
          cached += block.bytes.length;
        }

        if (performance.now() - start >= sliceMs) {
          yield;
          start = performance.now();
        }
      }
    }

    const tail = toBinary(schema, { ...snapshot, thread: undefined, turns: [], items: [] });
    size += tail.byteLength;

    if (size > maxBytes) return;
    parts.push(tail);
    const bytes = new Uint8Array(size);
    let offset = 0;

    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }

    this.#blocks = next;

    return bytes;
  }

  /** App suspension can stop timers immediately. Reuse prepared blocks without waiting for another turn. */
  immediate(snapshot: ui.ThreadSnapshot) {
    const job = this.encode(snapshot);
    let step = job.next();

    while (!step.done) step = job.next();

    return step.value;
  }
}

/** A cold disk read can contain many older pages. Only split at complete top-level fields. */
export async function decodeThreadSnapshot(bytes: Uint8Array, closed: () => boolean) {
  if (bytes.length <= 256 * 1024) return fromBinary(schema, bytes);
  const snapshot = create(schema);
  const reader = new BinaryReader(bytes);
  let start = performance.now();

  while (reader.pos < reader.len) {
    const from = reader.pos;

    do {
      const [field, type] = reader.tag();
      reader.skip(type, field);
    } while (reader.pos < reader.len && reader.pos - from < 32 * 1024);

    mergeFromBinary(schema, snapshot, bytes.subarray(from, reader.pos));

    if (reader.pos < reader.len && performance.now() - start >= sliceMs) {
      await new Promise<void>((resume) => setTimeout(resume, 1));

      if (closed()) return undefined;
      start = performance.now();
    }
  }

  return snapshot;
}
