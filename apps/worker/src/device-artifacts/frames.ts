import { create } from "@bufbuild/protobuf";
import {
  WorkspaceCopyBatchSchema,
  WorkspaceCopyChunkSchema,
  type DeviceArtifactManifest,
  type WorkspaceCopyBatch,
  type WorkspaceCopyEntry,
  type WorkspaceCopyReadBatch,
} from "@canopy/contracts";
import { COPY_FRAME_BYTES, COPY_FRAME_FILES } from "@canopy/domain/workspace-copy";
import { createHash, type Hash } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { checkManifest, digest, integrity } from "./manifest.ts";
import { pinImageRoot } from "../images/export-root.ts";
import type { Snapshot } from "./snapshot.ts";

const regular = (entry?: WorkspaceCopyEntry) => entry && !entry.directory && !entry.symlink;

export class ArtifactReader {
  readonly entries: Map<string, WorkspaceCopyEntry>;
  readonly pin;

  constructor(
    space: string,
    readonly snapshot: Snapshot,
  ) {
    this.pin = pinImageRoot(space);
    this.entries = new Map(snapshot.manifest.entries.map((entry) => [entry.path, entry]));
  }

  read(token: string, request: WorkspaceCopyReadBatch) {
    if (
      token !== request.token ||
      !request.reads.length ||
      request.reads.length > COPY_FRAME_FILES ||
      request.reads.reduce((bytes, r) => bytes + r.maxBytes, 0) > COPY_FRAME_BYTES
    )
      throw integrity();

    const chunks = request.reads.map((r) => {
      const entry = this.entries.get(r.path);

      if (
        r.token !== token ||
        !entry ||
        !regular(entry) ||
        r.offset < 0n ||
        r.offset > entry.size ||
        r.offset % BigInt(COPY_FRAME_BYTES) !== 0n ||
        r.maxBytes !== Math.min(COPY_FRAME_BYTES, Number(entry.size - r.offset)) ||
        r.knownSha256 ||
        (!r.maxBytes && entry.size) ||
        (entry.size && r.offset === entry.size)
      )
        throw integrity();
      const length = Math.min(r.maxBytes, Number(entry.size - r.offset));
      const data = Buffer.allocUnsafe(length);
      const file = this.pin.open(entry.path.split("/"));

      try {
        const stat = file.stat();

        if (!stat.regular || stat.links !== 1 || BigInt(stat.size) !== entry.size) throw integrity();

        for (let offset = 0; offset < length;) {
          const count = file.read(data, offset, length - offset, Number(r.offset) + offset);

          if (!count) throw integrity();
          offset += count;
        }
      } finally {
        file.close();
      }

      // Verify this bounded frame before it can leave the worker, including after a staging disk error.
      const expectedFrame =
        entry.size > BigInt(COPY_FRAME_BYTES)
          ? this.snapshot.frames.get(entry.path)?.[Number(r.offset) / COPY_FRAME_BYTES]
          : this.snapshot.hashes.get(entry.path);

      if (createHash("sha256").update(data).digest("hex") !== expectedFrame) throw integrity();
      const last = r.offset + BigInt(length) === entry.size;
      const sha256 = last ? this.snapshot.hashes.get(r.path) : "";

      if (sha256 === undefined) throw integrity();

      return create(WorkspaceCopyChunkSchema, {
        token,
        path: r.path,
        data,
        last,
        offset: r.offset,
        sha256,
      });
    });

    return create(WorkspaceCopyBatchSchema, { token, chunks });
  }
}

export class ArtifactWriter {
  readonly entries: Map<string, WorkspaceCopyEntry>;
  readonly #writing = new Map<string, { offset: number; hash: Hash }>();
  readonly hashes = new Map<string, string>();

  constructor(
    readonly space: string,
    readonly manifest: DeviceArtifactManifest,
    output: boolean,
  ) {
    this.entries = checkManifest(manifest, output);

    for (const entry of this.entries.values()) if (entry.directory) mkdirSync(join(space, entry.path), { mode: 0o700 });
  }

  // A frame is applied synchronously, so another dispatched command cannot interleave offset or seal checks.
  write(token: string, batch: WorkspaceCopyBatch) {
    if (
      batch.token !== token ||
      !batch.chunks.length ||
      batch.chunks.length > COPY_FRAME_FILES ||
      batch.chunks.reduce((sum, c) => sum + c.data.length, 0) > COPY_FRAME_BYTES
    )
      throw integrity();

    for (const chunk of batch.chunks) {
      const entry = this.entries.get(chunk.path);
      const current = this.#writing.get(chunk.path);
      const end = chunk.offset + BigInt(chunk.data.length);

      if (
        !entry ||
        !regular(entry) ||
        chunk.token !== token ||
        chunk.unchanged ||
        this.hashes.has(chunk.path) ||
        chunk.offset !== BigInt(current?.offset ?? 0) ||
        end > entry.size ||
        chunk.last !== (end === entry.size) ||
        (!chunk.data.length && !chunk.last) ||
        (chunk.last ? !/^[0-9a-f]{64}$/.test(chunk.sha256) : !!chunk.sha256)
      )
        throw integrity();

      const writing = current ?? { offset: 0, hash: createHash("sha256") };

      const fd = openSync(
        join(this.space, entry.path),
        constants.O_NOFOLLOW | constants.O_WRONLY | (current ? 0 : constants.O_CREAT | constants.O_EXCL),
        0o600,
      );

      try {
        for (let position = 0; position < chunk.data.length;) {
          const count = writeSync(fd, chunk.data, position, chunk.data.length - position, writing.offset + position);

          if (!count) throw integrity();
          position += count;
        }
      } finally {
        closeSync(fd);
      }

      writing.offset += chunk.data.length;
      writing.hash.update(chunk.data);

      if (chunk.last) {
        const hash = writing.hash.digest("hex");

        if (hash !== chunk.sha256) throw integrity();
        this.#writing.delete(chunk.path);
        this.hashes.set(chunk.path, hash);
      } else this.#writing.set(chunk.path, writing);
    }
  }

  verify() {
    if (this.manifest.sha256 !== digest(this.manifest.format, this.manifest.entries, this.hashes)) throw integrity();
  }
}
