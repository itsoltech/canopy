import { createReadStream } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ReadableStreamDefaultReader } from "node:stream/web";
import { decodeRequest, type CutoverRequest, type BundleRequest } from "@canopy/domain/cutover-protocol";
import { CutoverError, requireStorageSpace } from "./cutover-files.ts";

const MANIFEST = "manifest.json";
const ARCHIVE = "database.dump";
const headerLimit = 1024 * 1024;

export class CutoverInput {
  #input: ReadableStreamDefaultReader<Uint8Array>;
  #buffer: Uint8Array = new Uint8Array(0);
  #decode = new TextDecoder("utf-8", { fatal: true });

  constructor(input: ReadableStream<Uint8Array>) {
    this.#input = input.getReader();
  }

  async #next() {
    while (this.#buffer.length === 0) {
      const { value, done } = await this.#input.read();

      if (done) return false;
      this.#buffer = value;
    }

    return true;
  }

  #take(bytes: number) {
    const chunk = this.#buffer.subarray(0, bytes);
    this.#buffer = this.#buffer.subarray(bytes);

    return chunk;
  }

  async request(): Promise<CutoverRequest> {
    const parts: Uint8Array[] = [];
    let bytes = 0;

    while (await this.#next()) {
      const lineEnd = this.#buffer.indexOf(10);
      const chunk = this.#take(lineEnd < 0 ? this.#buffer.length : lineEnd);
      bytes += chunk.length;

      if (bytes > headerLimit) break;
      parts.push(chunk);

      if (lineEnd >= 0) {
        this.#take(1);

        return this.#decodeRequest(parts, bytes);
      }
    }

    throw new CutoverError("The SSH cutover request header is incomplete or too large.");
  }

  #decodeRequest(parts: Uint8Array[], bytes: number) {
    try {
      const request = decodeRequest(this.#decode.decode(Buffer.concat(parts, bytes)));

      if (bytes > 8192 && request.action !== "join-import") throw new Error();

      return request;
    } catch {
      throw new CutoverError("The SSH cutover request has an invalid format or protocol version.");
    }
  }

  async end() {
    if (await this.#next()) throw new CutoverError("The SSH cutover request contains trailing data.");
  }

  async secretPayload(size: number): Promise<string> {
    const parts: Uint8Array[] = [];
    let remaining = size;

    while (remaining > 0) {
      if (!(await this.#next())) throw new CutoverError("The approved secrets transfer ended early.");
      const chunk = this.#take(Math.min(remaining, this.#buffer.length));
      parts.push(chunk);
      remaining -= chunk.length;
    }

    await this.end();

    try {
      return this.#decode.decode(Buffer.concat(parts, size));
    } catch {
      throw new CutoverError("The approved secrets transfer has an invalid encoding.");
    }
  }

  async #write(path: string, size: number) {
    const handle = await open(path, "wx", 0o600);

    try {
      let remaining = size;

      while (remaining > 0) {
        if (!(await this.#next())) throw new CutoverError("The SSH bundle transfer ended early.");
        const chunk = this.#take(Math.min(remaining, this.#buffer.length));
        await handle.writeFile(chunk);
        remaining -= chunk.length;
      }

      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async receiveBundle(directory: string, request: BundleRequest) {
    await requireStorageSpace(dirname(directory), BigInt(request.archiveBytes) * 2n + BigInt(request.manifestBytes));
    await mkdir(directory, { mode: 0o700 });
    await this.#write(join(directory, MANIFEST), request.manifestBytes);
    await this.#write(join(directory, ARCHIVE), request.archiveBytes);
    await this.end();
  }
}

export async function* bundleRequest(action: "trial" | "import", runId: string, directory: string, key: string) {
  const files = [join(directory, MANIFEST), join(directory, ARCHIVE)];
  const [manifest, archive] = await Promise.all([lstat(join(directory, MANIFEST)), lstat(join(directory, ARCHIVE))]);

  const request = decodeRequest(
    JSON.stringify({
      version: 1,
      action,
      runId,
      key,
      manifestBytes: manifest.size,
      archiveBytes: archive.size,
    }),
  );

  yield Buffer.from(JSON.stringify(request) + "\n", "utf8");

  for (const path of files) yield* createReadStream(path);
}
