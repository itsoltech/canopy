import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { gzipSync, gunzipSync } from "node:zlib";
import type { Client } from "@connectrpc/connect";
import { FileResolution, ui } from "@canopy/contracts";
import { THREAD_FILE_DOWNLOAD_CHUNK_BYTES } from "@canopy/domain/thread-files";
import { threadFileStream } from "../src/lib/server/thread-file-stream.ts";

const target = { threadId: "thread", path: "clip.mp4", itemId: "message" };
const revision = "a".repeat(64);
const chunkSize = THREAD_FILE_DOWNLOAD_CHUNK_BYTES;
const size = 3 * chunkSize + 71;
const movie = new Uint8Array(size);

movie.set(Uint8Array.fromHex("000000186674797069736f6d0000020069736f6d6d703431"));

movie.fill(0xaf, size - 128);

type DelayedRange = PromiseWithResolvers<ui.ThreadFile> & {
  file: ui.ThreadFile;
  request: ui.ThreadFileRequest;
  signal: AbortSignal;
};

function source(bytes = movie, legacy = false, delayed?: DelayedRange[]) {
  const reads: { offset: number; length: number; revision: string }[] = [];

  const api: Pick<Client<typeof ui.GatewayService>, "readThreadFile"> = {
    readThreadFile(input, options) {
      const request = create(ui.ThreadFileRequestSchema, input);
      const { downloadRange } = request;

      if (!downloadRange) throw new Error("Expected a bounded read");
      const offset = Number(downloadRange.offset);
      const content = bytes.subarray(offset, offset + (legacy ? chunkSize : downloadRange.maxBytes));
      reads.push({ offset, length: content.length, revision: downloadRange.expectedRevision });

      const file = create(ui.ThreadFileSchema, {
        path: "/workspace/clip.mp4",
        size: BigInt(bytes.length),
        resolution: FileResolution.FOUND,
        content,
        downloadChunk: { offset: downloadRange.offset, revision },
      });

      if (!delayed || !offset) return Promise.resolve(file);

      if (!options?.signal) throw new Error("Missing range cancellation signal");
      const range = Promise.withResolvers<ui.ThreadFile>();
      delayed.push({ ...range, file, request, signal: options.signal });

      return range.promise;
    },
  };

  const serve = (options?: RequestInit) =>
    threadFileStream(api, target, new Request("http://localhost/video", options), "video");

  return { api, reads, serve };
}

test("a player can probe two bytes and seek beyond the preview limit on current and older workers", async () => {
  for (const legacy of [false, true]) {
    const { serve, reads } = source(movie, legacy);
    const probe = await serve({ headers: { range: "bytes=0-1" } });
    expect(probe.status).toBe(206);
    expect(probe.headers.get("content-range")).toBe(`bytes 0-1/${size}`);
    expect(probe.headers.get("accept-ranges")).toBe("bytes");
    expect(probe.headers.get("content-type")).toBe("video/mp4");
    expect(probe.headers.get("content-length")).toBe("2");
    expect(probe.headers.get("x-content-type-options")).toBe("nosniff");
    expect(probe.headers.get("content-security-policy")).toContain("sandbox");
    expect(await probe.bytes()).toEqual(movie.subarray(0, 2));

    const start = size - 100;
    const end = size - 12;
    const seek = await serve({ headers: { range: `bytes=${start}-${end}`, "if-range": `"${revision}"` } });
    expect(seek.status).toBe(206);
    expect(seek.headers.get("content-range")).toBe(`bytes ${start}-${end}/${size}`);
    expect(reads).toHaveLength(2);
    expect(await seek.bytes()).toEqual(movie.subarray(start, end + 1));
    expect(reads).toEqual([
      { offset: 0, length: legacy ? chunkSize : 4096, revision: "" },
      { offset: 0, length: legacy ? chunkSize : 4096, revision: "" },
      { offset: start, length: legacy ? size - start : end - start + 1, revision },
    ]);
  }
});

test("suffix and open ranges stop at EOF and invalid ranges fetch no body", async () => {
  const { serve, reads } = source();

  for (const range of ["bytes=-7", `bytes=${size - 7}-`, `bytes=${size - 7}-${size + 1}`]) {
    const response = await serve({ headers: { range } });
    expect(response.headers.get("content-length")).toBe("7");
    expect(await response.bytes()).toEqual(movie.subarray(size - 7));
  }

  const before = reads.length;

  for (const range of [`bytes=${size}-`, "bytes=2-1", "bytes=0-1,4-5"]) {
    const response = await serve({ headers: { range } });
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe(`bytes */${size}`);
    expect(response.body).toBeNull();
  }

  expect(reads).toHaveLength(before + 3);
});

test("HEAD and a stale If-Range describe the whole revision and a canceled player stops pulling", async () => {
  const { serve, reads } = source();
  const head = await serve({ method: "HEAD", headers: { range: "bytes=0-1" } });
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe(String(size));
  expect(head.headers.get("etag")).toBe(`"${revision}"`);
  expect(head.body).toBeNull();
  const response = await serve({ headers: { range: "bytes=7000-", "if-range": '"old"' } });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-length")).toBe(String(size));
  expect(response.headers.has("content-range")).toBe(false);

  const reader = response.body!.getReader();
  expect((await reader.read()).value).toEqual(movie.subarray(0, 4096));
  expect((await reader.read()).value?.length).toBe(chunkSize);
  await reader.cancel();
  expect(reads.map((read) => read.offset)).toEqual([0, 0, 4096]);
});

test("Creative resources reject non-workspace and indirect paths before any file lookup", async () => {
  const { api, reads } = source();

  for (const path of ["/elsewhere/clip.mp4", "clip.mp4", "./../clip.mp4", "./.git/clip.mp4", "./dir\\clip.mp4"]) {
    const file = { ...target, path };
    const head = new Request("http://localhost/video?creative=1", { method: "HEAD" });
    const pinned = new Request(`http://localhost/video?revision=${revision}`);
    const download = new Request("http://localhost/download?creative=1");
    await expect(threadFileStream(api, file, head, "video")).rejects.toMatchObject({ status: 400 });
    await expect(threadFileStream(api, file, pinned, "video")).rejects.toMatchObject({ status: 400 });
    await expect(threadFileStream(api, file, download, "download")).rejects.toMatchObject({ status: 400 });
  }

  expect(reads).toHaveLength(0);
});

test("Creative video seeks keep the exact path and reject a replaced file even with stale If-Range", async () => {
  const { api, reads } = source();
  const file = { ...target, path: "./clip.mp4", itemId: "" };
  const paths: string[] = [];
  let current = revision;

  const worker: typeof api = {
    async readThreadFile(request, options) {
      paths.push(request.path ?? "");
      const result = await api.readThreadFile(request, options);
      result.downloadChunk!.revision = current;

      return result;
    },
  };

  const url = "http://localhost/video?creative=1";
  const serve = (request: Request) => threadFileStream(worker, file, request, "video");
  const probe = await serve(new Request(url, { method: "HEAD" }));
  const etag = probe.headers.get("etag")!;
  const pinned = url + "&revision=" + etag.slice(1, -1);
  const seek = () => new Request(pinned, { headers: { range: "bytes=9000-9100", "if-range": etag } });
  const part = await serve(seek());
  expect(part.status).toBe(206);
  expect(await part.bytes()).toEqual(movie.subarray(9000, 9101));
  expect(paths).toEqual([file.path, file.path, file.path]);
  expect(reads.at(-1)).toEqual({ offset: 9000, length: 101, revision });

  current = "b".repeat(64);
  await expect(serve(seek())).rejects.toMatchObject({ status: 412 });
  await expect(serve(new Request(pinned))).rejects.toMatchObject({ status: 412 });
  await expect(serve(new Request(url))).rejects.toMatchObject({ status: 412 });
});

test("a video filename cannot enable inline document content, and a changed revision stops the stream", async () => {
  const markup = new TextEncoder().encode("<html><title>file</title></html>");
  await expect(source(markup).serve()).rejects.toMatchObject({ status: 415 });
  const { api } = source();

  const response = await threadFileStream(
    {
      async readThreadFile(request, options) {
        const file = await api.readThreadFile(request, options);

        if (file.downloadChunk?.offset) file.downloadChunk.revision = "b".repeat(64);

        return file;
      },
    },
    target,
    new Request("http://localhost/video", { headers: { range: "bytes=9000-9100" } }),
    "video",
  );

  await expect(response.arrayBuffer()).rejects.toThrow("file changed");
});

test("the download check requests one byte and accepts a full first chunk from older workers", async () => {
  for (const legacy of [false, true]) {
    const { api, reads } = source(movie, legacy);
    const check = await threadFileStream(api, target, new Request("http://localhost/download?check=1"), "check");
    expect(await check.json()).toEqual({});
    expect(reads).toEqual([{ offset: 0, length: legacy ? chunkSize : 1, revision: "" }]);
  }
});

test("downloads preserve the entire original file and its attachment disposition", async () => {
  const { api } = source();
  const request = new Request("http://localhost/download");
  const download = await threadFileStream(api, target, request, "download");
  expect(download.status).toBe(200);
  expect(download.headers.get("content-disposition")).toStartWith("attachment;");
  expect(download.headers.get("content-type")).toBe("application/octet-stream");
  expect(download.headers.get("content-length")).toBe(String(size));
  expect(Buffer.from(await download.arrayBuffer()).equals(movie)).toBe(true);
});

async function delayedDownload() {
  const bytes = new Uint8Array(6 * chunkSize + 71);

  for (let i = 0; i < bytes.length; i += chunkSize) bytes[i] = i / chunkSize;
  const delayed: DelayedRange[] = [];
  const { api, reads } = source(bytes, false, delayed);
  const client = new AbortController();
  const request = new Request("http://localhost/download", { signal: client.signal });
  const response = await threadFileStream(api, target, request, "download");
  const reader = response.body!.getReader();

  return { reader, client, delayed, reads };
}

test("downloads refill four ranges only as the reader consumes them, in file order", async () => {
  const { reader, delayed, reads } = await delayedDownload();
  expect(reads).toHaveLength(1);
  expect((await reader.read()).value?.[0]).toBe(0);
  expect(delayed).toHaveLength(4);
  expect(reads.slice(1)).toEqual([1, 2, 3, 4].map((i) => ({ offset: i * chunkSize, length: chunkSize, revision })));

  // Later replies finish first. They cannot overtake the head or make room for more reads.
  const head = reader.read();

  for (const range of delayed.slice(1).reverse()) {
    range.resolve(range.file);
    await range.promise;
  }

  expect(delayed).toHaveLength(4);
  delayed[0]!.resolve(delayed[0]!.file);
  expect((await head).value?.[0]).toBe(1);
  expect(delayed).toHaveLength(5);
  expect((await reader.read()).value?.[0]).toBe(2);
  expect(delayed).toHaveLength(6);
  expect(delayed.at(-1)?.request).toMatchObject({
    path: "/workspace/clip.mp4",
    itemId: "",
    downloadRange: { expectedRevision: revision, offset: BigInt(6 * chunkSize), maxBytes: 71 },
  });

  for (const range of delayed.slice(4).reverse()) range.resolve(range.file);

  for (const i of [3, 4, 5, 6]) {
    const { value } = await reader.read();
    expect(value?.[0]).toBe(i);
    expect(value?.length).toBe(i === 6 ? 71 : chunkSize);
  }

  expect((await reader.read()).done).toBe(true);
  expect(reads).toHaveLength(7);
});

test("twelve buffered ranges across downloads still allow demand reads and cancellation restores capacity", async () => {
  const bytes = new Uint8Array(6 * chunkSize + 71);
  const downloads = Array.from({ length: 4 }, () => source(bytes));

  const readers = await Promise.all(
    downloads.map(async ({ api }) => {
      const response = await threadFileStream(api, target, new Request("http://localhost/download"), "download");

      return response.body!.getReader();
    }),
  );

  try {
    for (const reader of readers) await reader.read();
    expect(downloads.map(({ reads }) => reads.length)).toEqual([5, 5, 5, 1]);
    const fallback = readers[3]!;
    expect((await fallback.read()).value?.length).toBe(chunkSize);
    expect(downloads[3]!.reads).toHaveLength(2);

    await readers[0]!.cancel();
    expect((await fallback.read()).value?.length).toBe(chunkSize);
    expect(downloads[3]!.reads).toHaveLength(7);
  } finally {
    await Promise.all(readers.map((reader) => reader.cancel()));
  }
});

test("a reader cancellation or request abort stops all outstanding ranges, including a pending pull", async () => {
  for (const fromRequest of [false, true]) {
    const { reader, client, delayed } = await delayedDownload();
    await reader.read();
    const blocked = reader.read();

    if (fromRequest) {
      client.abort(new Error("Request closed"));
      await expect(blocked).rejects.toThrow("Request closed");
    } else {
      await reader.cancel();
      expect((await blocked).done).toBe(true);
    }

    expect(delayed).toHaveLength(4);

    for (const range of delayed) {
      expect(range.signal.aborted).toBe(true);
      range.reject(new Error("Canceled RPC"));
    }

    await Promise.allSettled(delayed.map((range) => range.promise));
  }
});

test("a failed or stale later range interrupts a stalled download and preserves the first error", async () => {
  for (const stale of [false, true]) {
    const { reader, delayed } = await delayedDownload();
    await reader.read();
    const blocked = reader.read();
    const later = delayed[3]!;

    if (stale) {
      later.file.downloadChunk!.revision = "b".repeat(64);
      later.resolve(later.file);
    } else later.reject(new Error("Range unavailable"));

    await expect(blocked).rejects.toThrow(stale ? "file changed" : "Range unavailable");
    expect(delayed).toHaveLength(4);

    for (const range of delayed.slice(0, 3)) {
      expect(range.signal.aborted).toBe(true);
      range.resolve(range.file);
    }

    await expect(reader.read()).rejects.toThrow(stale ? "file changed" : "Range unavailable");
  }
});

test("a model stream checks the preview revision and advances by source bytes across gzip members", async () => {
  const part = { ...target, path: "./sample.stl" };
  const { api, reads } = source();

  const model: typeof api = {
    async readThreadFile(request, options) {
      const file = await api.readThreadFile(request, options);
      file.path = "/workspace/sample.stl";

      if (request.downloadRange?.acceptGzip && file.downloadChunk) {
        file.downloadChunk.gzipOriginalBytes = file.content.length;
        file.content = gzipSync(file.content);
      }

      return file;
    },
  };

  const serve = (version: string) =>
    threadFileStream(
      model,
      part,
      new Request("http://localhost/model", { headers: { "if-match": `"${version}"` } }),
      "model",
    );

  await expect(serve("b".repeat(64))).rejects.toMatchObject({ status: 412 });
  const result = await serve(revision);
  expect(result.headers.get("content-type")).toBe("application/gzip");
  expect(result.headers.has("content-length")).toBe(false);
  expect(gunzipSync(await result.bytes()).equals(movie)).toBe(true);
  expect(reads.map((read) => read.offset)).toEqual([0, 0, chunkSize, 2 * chunkSize, 3 * chunkSize]);
});
