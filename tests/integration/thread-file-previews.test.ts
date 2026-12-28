import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import { create, toJson } from "@bufbuild/protobuf";
import { FileResolution, ItemSchema, ItemStatus, type ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import type { CreativePreview } from "@canopy/domain/creative-preview";
import { THREAD_EXACT_FILE_PATH_CAPABILITY, THREAD_FILE_DOWNLOAD_CAPABILITY } from "@canopy/domain/release/protocol";
import { fileLinkHrefOf } from "@canopy/domain/file-references";
import { isToken, lexMarkdown } from "@canopy/domain/markdown";
import { THREAD_FILE_DOWNLOAD_CHUNK_BYTES } from "@canopy/domain/thread-files";
import { WorkspaceStore } from "@canopy/domain/workspace";
import { dockerAvailable } from "@canopy/db/testing";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import type { LinkedComputers } from "../../apps/gateway/src/computers/runtime.ts";
import { readLayers, readPreview } from "../../apps/mobile/src/features/creative/resources.ts";
import { creativeVideoReader } from "../../apps/mobile/src/features/creative/video.ts";
import { FileChanged, workspaceRanges } from "../../apps/mobile/src/features/files/file-ranges.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, failure, startTestGateway } from "./support/gateway.ts";
import { mp4 } from "./support/video-fixtures.ts";
import { worktreeFixture } from "./support/worktrees.ts";

const LIMIT = 2 * 1024 * 1024;
const text = (file: ui.ThreadFile) => new TextDecoder().decode(file.content);

describe.skipIf(!dockerAvailable)("thread file previews through a real home worker and computer link", () => {
  const dir = tempDir("canopy-file-previews-");
  let home: Awaited<ReturnType<typeof worktreeFixture>>;
  let caller: Awaited<ReturnType<typeof startTestGateway>>;
  let a: LinkedComputers;
  let b: LinkedComputers;
  let thread: ui.Thread;
  const q = (id = thread.id) => qualifyId(id, b.hello().nodeId);

  const put = (path: string, content: string | Uint8Array) => {
    const target = join(thread.cwd, path);
    writeFileSync(target, content);

    return target;
  };

  /** Placement and ownership are immutable: each scenario inserts its own root instead of updating one. */
  async function copyThread(owner: string, cwd = thread.cwd) {
    const id = Bun.randomUUIDv7();
    await home.sql(
      (sql) => sql`
      INSERT INTO threads (id, project_id, owner_user_id, kind, root_thread_id, depth,
        runtime, provider, worker_id, workspace_id, cwd, title, status)
      SELECT ${id}::uuid, project_id, ${owner}::uuid, 'main', ${id}::uuid, 0,
        runtime, provider, worker_id, workspace_id, ${cwd}, 'File preview scope', 'idle'
      FROM threads WHERE id=${thread.id}::uuid
    `,
    );

    return id;
  }

  /** Persist the same protobuf JSON the ingest projection uses, without starting a model turn. */
  async function turnItems(threadId: string, messages: string[]) {
    const turnId = Bun.randomUUIDv7();
    const ids = messages.map(() => Bun.randomUUIDv7());
    await home.sql(
      (sql) => sql`
      INSERT INTO turns (id, thread_id, ordinal, status, trigger, input, first_seq, last_seq)
      SELECT ${turnId}::uuid, ${threadId}::uuid, COALESCE(MAX(ordinal), 0) + 1,
        'completed', 'provider', '{}'::jsonb, 100, 100
      FROM turns WHERE thread_id=${threadId}::uuid
    `,
    );

    for (const [index, message] of messages.entries()) {
      const itemId = ids[index]!;

      const item = create(ItemSchema, {
        itemId,
        status: ItemStatus.COMPLETED,
        content:
          index === 0
            ? { case: "agentMessage", value: { text: message } }
            : { case: "commandExecution", value: { command: message } },
      });

      const content = JSON.stringify(toJson(ItemSchema, item));

      await home.sql(
        (sql) => sql`
        INSERT INTO thread_items (thread_id, item_id, turn_id, type, status, content, first_seq, last_seq)
        VALUES (${threadId}::uuid, ${itemId}, ${turnId}::uuid, ${item.content.case ?? ""}, 'completed', ${content}::jsonb, 100, 100)
      `,
      );
    }

    return ids[0]!;
  }

  beforeAll(async () => {
    const data = join(dir, "home");
    mkdirSync(data);
    home = await worktreeFixture(data, {
      role: "desktop",
      capabilities: [
        "thread_files_v1",
        "thread_file_preview_v1",
        THREAD_FILE_DOWNLOAD_CAPABILITY,
        THREAD_EXACT_FILE_PATH_CAPABILITY,
      ],
    });
    thread = await home.tree();
    mkdirSync(join(thread.cwd, "public"));
    mkdirSync(join(thread.cwd, "assets"));
    caller = await startTestGateway({ role: "desktop" });

    const connect = (gw: typeof caller) =>
      linkedComputers({
        store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
        host: "127.0.0.1",
        heartbeatMs: 100,
        serve: remoteServe(uiHandlers(gw.core), gw.core),
      });

    a = connect(caller);
    b = connect(home.gw);
    caller.core.computers = a;
    caller.core.network = a.options.network;
    home.gw.core.computers = b;
    home.gw.core.network = b.options.network;
    await a.start();
    await b.start();
    const invitation = await caller.api.createComputerPairing({});
    await home.gw.api.linkComputer({ address: a.addresses[0]!, code: invitation.code });
    await eventually(async () => a.reachable().includes(b.hello().nodeId), Boolean);
  }, 90_000);

  afterAll(async () => {
    await Promise.allSettled([a?.close(), b?.close()]);
    await caller?.close();
    await home?.close();
  }, 30_000);

  test("a bare name resolves inside the thread worktree, rather than its source checkout", async () => {
    writeFileSync(join(home.repo, "nested.txt"), "wrong checkout");
    const path = put("public/nested.txt", "worktree bytes");

    for (const [api, threadId] of [
      [home.gw.api, thread.id],
      [caller.api, q()],
    ] as const) {
      const file = await api.readThreadFile({ threadId, path: "nested.txt" });
      expect(file).toMatchObject({ path, relativePath: "public/nested.txt", resolution: FileResolution.FOUND });
      expect(text(file)).toBe("worktree bytes");
      expect(file.computer).toBe(b.hello().name);
      expect(file.searchedPaths).toEqual(["nested.txt", "**/nested.txt"]);
    }
  });

  test("ambiguous names return bounded choices; an explicit choice opens exactly that file", async () => {
    put("public/choice.txt", "public");
    put("assets/choice.txt", "assets");
    const ambiguous = await caller.api.readThreadFile({ threadId: q(), path: "choice.txt" });
    expect(ambiguous.resolution).toBe(FileResolution.AMBIGUOUS);
    expect(ambiguous.matches.toSorted()).toEqual(["assets/choice.txt", "public/choice.txt"]);
    expect(ambiguous.content.length).toBe(0);
    expect(ambiguous.sha256).toBe("");
    const download = await caller.api.readThreadFile({ threadId: q(), path: "choice.txt", downloadRange: {} });
    expect(download.resolution).toBe(FileResolution.AMBIGUOUS);
    expect(download.downloadChunk).toBeUndefined();
    expect(download.content).toHaveLength(0);
    expect(text(await caller.api.readThreadFile({ threadId: q(), path: "assets/choice.txt" }))).toBe("assets");
  });

  test("same-turn paths take priority; another turn or thread cannot supply hints", async () => {
    put("hint.txt", "root");
    put("public/hint.txt", "preferred");
    put("assets/hint.txt", "other turn");
    const source = await turnItems(thread.id, ["Open `hint.txt`", "cat public/hint.txt"]);
    await turnItems(thread.id, ["Read assets/hint.txt"]);
    const foreign = await turnItems((await home.tree()).id, ["Read assets/hint.txt"]);

    for (const [api, threadId, itemId] of [
      [home.gw.api, thread.id, source],
      [caller.api, q(), q(source)],
    ] as const) {
      expect(text(await api.readThreadFile({ threadId, itemId, path: "hint.txt" }))).toBe("preferred");
      expect(text(await api.readThreadFile({ threadId, itemId, path: "./hint.txt" }))).toBe("root");
    }

    const fallback = await caller.api.readThreadFile({ threadId: q(), itemId: q(foreign), path: "hint.txt" });
    expect(text(fallback)).toBe("root");
    put("absolute.txt", "root absolute");
    const absolute = put("public/absolute.txt", "absolute hint");
    const absoluteSource = await turnItems(thread.id, ["Open `absolute.txt`", `cat ${absolute}`]);
    const hinted = await caller.api.readThreadFile({ threadId: q(), itemId: q(absoluteSource), path: "absolute.txt" });
    expect(text(hinted)).toBe("absolute hint");
  });

  test("an exact generated-file link on a linked computer opens and downloads only the named worktree path", async () => {
    put("public/sample report.sql", "nested");
    const [paragraph] = lexMarkdown("Open [the report](./sample%20report.sql).");

    const link =
      paragraph && isToken(paragraph, "paragraph") && paragraph.tokens.find((token) => isToken(token, "link"));

    const path = link ? fileLinkHrefOf(link.href) : undefined;

    expect(path).toBe("./sample report.sql");

    const target = { threadId: q(), path: path || "" };
    const missing = await caller.api.readThreadFile(target);
    expect(missing.resolution).toBe(FileResolution.NOT_FOUND);
    expect(missing.searchedPaths).toEqual(["sample report.sql"]);
    expect(missing.content).toHaveLength(0);

    const output = put("sample report.sql", "root file");
    expect(text(await caller.api.readThreadFile(target))).toBe("root file");
    const first = await caller.api.readThreadFile({ ...target, downloadRange: { maxBytes: 4 } });
    expect(text(first)).toBe("root");

    const rest = await caller.api.readThreadFile({
      ...target,
      downloadRange: { offset: 4n, expectedRevision: first.downloadChunk?.revision ?? "" },
    });

    expect(text(rest)).toBe(" file");
    expect(rest.downloadChunk?.revision).toBe(first.downloadChunk?.revision);

    unlinkSync(output);
    expect((await caller.api.readThreadFile(target)).resolution).toBe(FileResolution.NOT_FOUND);
  });

  test("fresh gitignore-aware lookup sees new files and distinguishes absence from disappearance", async () => {
    put(".gitignore", "ignored/\n");
    mkdirSync(join(thread.cwd, "ignored"));
    put("ignored/missing.txt", "ignored bytes");
    const missing = await caller.api.readThreadFile({ threadId: q(), path: "missing.txt" });
    expect(missing.resolution).toBe(FileResolution.NOT_FOUND);
    expect(missing.searchedPaths).toEqual(["missing.txt", "**/missing.txt"]);
    const path = put("public/missing.txt", "created after the first search");
    const opened = await caller.api.readThreadFile({ threadId: q(), path: "missing.txt" });
    expect(opened.path).toBe(path);
    expect(opened.sha256).not.toBe("");
    unlinkSync(path);
    const deleted = await caller.api.readThreadFile({ threadId: q(), path, expectedSha256: opened.sha256 });
    expect(deleted.resolution).toBe(FileResolution.DELETED);
    expect(deleted.relativePath).toBe("public/missing.txt");
    expect(deleted.searchedPaths).toEqual(["public/missing.txt"]);
    expect((await caller.api.readThreadFile({ threadId: q(), path })).resolution).toBe(FileResolution.NOT_FOUND);
  });

  test("text, images and other binary bytes cross multiple linked-computer frames unchanged", async () => {
    const source = "linked file contents\n".repeat(5000);
    put("public/remote.txt", source);
    const received = await caller.api.readThreadFile({ threadId: q(), path: "remote.txt" });
    expect(text(received)).toBe(source);
    expect(received.binary).toBe(false);
    expect(received.size).toBe(BigInt(new TextEncoder().encode(source).length));

    const image = Buffer.alloc(100_000);
    image.set(Buffer.from("89504e470d0a1a0a", "hex"));
    const binary = Buffer.alloc(80_000, 0xff);
    const pdf = Buffer.from("%PDF-1.7\nASCII PDF content");

    for (const [name, bytes, mimeType] of [
      ["remote.png", image, "image/png"],
      ["remote.mp4", binary, "application/octet-stream"],
      ["remote.pdf", pdf, "application/pdf"],
    ] as const) {
      put(`assets/${name}`, bytes);
      const file = await caller.api.readThreadFile({ threadId: q(), path: name, omitVideoContent: true });
      expect(file).toMatchObject({ binary: true, truncated: false, mimeType });
      expect(file.content).toEqual(new Uint8Array(bytes));
      expect(file.sha256).toHaveLength(64);
    }
  });

  test("a linked video preview can omit its bytes while preserving metadata and the complete file hash", async () => {
    const header = Buffer.from("000000106674797069736f6d00000000", "hex");
    const path = put("public/recording.data", header);
    const target = { threadId: q(), path };
    const full = await caller.api.readThreadFile(target);
    expect(full.content).toEqual(new Uint8Array(header));
    expect(full).toMatchObject({
      mimeType: "video/mp4",
      truncated: false,
      sha256: createHash("sha256").update(header).digest("hex"),
    });
    expect(await caller.api.readThreadFile({ ...target, omitVideoContent: true })).toEqual({
      ...full,
      content: new Uint8Array(),
    });

    const large = Buffer.alloc(LIMIT + 1);
    large.set(header);
    writeFileSync(path, large);
    const preview = await caller.api.readThreadFile({ ...target, omitVideoContent: true });
    expect(preview).toMatchObject({ mimeType: "video/mp4", size: BigInt(large.length), truncated: true, sha256: "" });
    expect(preview.content).toHaveLength(0);
  });

  test("a linked model streams compressed ranges at source offsets without a duplicate preview", async () => {
    const target = { threadId: q(), path: "./part.OBJ" };
    const source = Buffer.from("v 1 2 3\nv 4 5 6\nv 7 8 9\nf 1 2 3\n".repeat(75_000));
    const path = put("part.OBJ", source);

    const store = new WorkspaceStore(
      {
        read: ({ threadId }, path, expectedSha256, signal) =>
          caller.api.readThreadFile({ threadId, path, expectedSha256, omitLargeModelContent: true }, { signal }),
        write: async () => {
          throw new Error("Unexpected write");
        },
        remove: async () => {
          throw new Error("Unexpected delete");
        },
      },
      16 * 1024 * 1024,
    );

    const view = store.view(target.threadId);
    view.open(target);
    const document = view.currentFile!.document;
    await document.load();
    const preview = document.file!;
    expect(preview).toMatchObject({ binary: false, size: BigInt(source.length), truncated: true, sha256: "" });
    expect(preview.content).toHaveLength(0);

    // The viewer keys its import on this object. An explicit reload must refresh sidecars.
    document.stale = true;
    await document.revalidate();
    expect(document.stale).toBe(false);
    expect(document.file).toBe(preview);
    await document.load();
    expect(document.file).not.toBe(preview);
    expect(document.file?.modelRevision).toBe(preview.modelRevision);

    const first = await caller.api.readThreadFile({ ...target, downloadRange: { acceptGzip: true } });
    expect(first.downloadChunk?.revision).toBe(preview.modelRevision);
    expect(first.downloadChunk?.gzipOriginalBytes).toBe(THREAD_FILE_DOWNLOAD_CHUNK_BYTES);
    expect(first.content.byteLength).toBeLessThan(THREAD_FILE_DOWNLOAD_CHUNK_BYTES);
    expect(gunzipSync(first.content).equals(source.subarray(0, THREAD_FILE_DOWNLOAD_CHUNK_BYTES))).toBe(true);
    const offset = BigInt(THREAD_FILE_DOWNLOAD_CHUNK_BYTES);

    const next = await caller.api.readThreadFile({
      ...target,
      downloadRange: { acceptGzip: true, offset, expectedRevision: first.downloadChunk!.revision, maxBytes: 123 },
    });

    expect(next.downloadChunk).toMatchObject({ offset, gzipOriginalBytes: 123 });
    expect(gunzipSync(next.content).equals(source.subarray(Number(offset), Number(offset) + 123))).toBe(true);
    const plain = await caller.api.readThreadFile({ ...target, downloadRange: { maxBytes: 123 } });
    expect(plain.content).toEqual(new Uint8Array(source.subarray(0, 123)));
    const resolved = { threadId: q(), path: preview.path };
    const metadata = await caller.api.readThreadFile({ ...resolved, omitLargeModelContent: true });
    const data = await caller.api.readThreadFile({ ...resolved, downloadRange: { acceptGzip: true, maxBytes: 258 } });
    expect(data.downloadChunk?.revision).toBe(metadata.modelRevision);
    expect(gunzipSync(data.content).equals(source.subarray(0, 258))).toBe(true);

    utimesSync(path, 1_700_000_000, 1_700_000_000);
    await document.revalidate();
    expect(document.file?.modelRevision).toHaveLength(64);
    expect(document.file?.modelRevision).not.toBe(preview.modelRevision);

    put("part.OBJ", "v 1 2 3\n");
    await document.revalidate();
    expect(document.text).toBe("v 1 2 3\n");
    const small = document.file;
    await document.revalidate();
    expect(document.file).toBe(small);
    store.clear();
  });

  test("a linked download resolves a same-turn hint and carries the exact binary beyond the preview limit", async () => {
    const bytes = randomBytes(4 * THREAD_FILE_DOWNLOAD_CHUNK_BYTES + 123);
    const path = put("assets/download.bin", bytes);
    put("download.bin", "wrong file");
    const itemId = await turnItems(thread.id, ["Open `download.bin`", "cat assets/download.bin"]);
    const target = { threadId: q(), path: "download.bin", itemId: q(itemId) };
    const preview = await caller.api.readThreadFile(target);
    expect(preview).toMatchObject({ path, binary: true, truncated: true, size: BigInt(bytes.length) });

    const first = await caller.api.readThreadFile({ ...target, downloadRange: {} });
    expect(first).toMatchObject({ path, resolution: FileResolution.FOUND, size: BigInt(bytes.length) });
    expect(first.downloadChunk?.revision).toHaveLength(64);
    expect(first.downloadChunk?.offset).toBe(0n);
    expect(first.content).toHaveLength(THREAD_FILE_DOWNLOAD_CHUNK_BYTES);
    const revision = first.downloadChunk!.revision;

    // A full download window shares one worker link and one computer link. Each reply must
    // retain its own call id even when the small tail finishes before earlier ranges.
    const parts = await Promise.all(
      [1, 2, 3, 4].map(async (index) => {
        const offset = index * THREAD_FILE_DOWNLOAD_CHUNK_BYTES;

        const chunk = await caller.api.readThreadFile({
          threadId: q(),
          path: first.path,
          downloadRange: {
            offset: BigInt(offset),
            expectedRevision: revision,
            maxBytes: 2 * THREAD_FILE_DOWNLOAD_CHUNK_BYTES,
          },
        });

        expect(chunk).toMatchObject({ path, size: first.size, downloadChunk: { offset: BigInt(offset), revision } });

        return chunk.content;
      }),
    );

    expect(Buffer.concat([first.content, ...parts]).equals(bytes)).toBe(true);
  });

  test("mobile downloads an exact link in full and rejects a replaced preview of the same size", async () => {
    const bytes = randomBytes(LIMIT + 37);
    bytes.write("%PDF-1.7\n");
    const path = put("assets/report.pdf", bytes);
    const target = { threadId: q(), path: "./assets/report.pdf" };
    const file = await caller.api.readThreadFile(target);
    expect(file).toMatchObject({ truncated: true, mimeType: "application/pdf", path });
    const read = () => workspaceRanges(caller.api, target.threadId, target.path, new AbortController().signal, file);
    const chunks: Uint8Array[] = [];

    for await (const part of read()) chunks.push(part.bytes);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);

    writeFileSync(path, Buffer.alloc(bytes.length));

    const replaced = await read()
      .next()
      .catch((cause: unknown) => cause);

    expect(replaced).toBeInstanceOf(FileChanged);
  });

  const preview: CreativePreview = {
    schemaVersion: 1,
    composition: "Main",
    revision: "a".repeat(32),
    fps: 24,
    durationInFrames: 48,
    width: 16,
    height: 16,
    from: 12,
    to: 24,
    layers: "detected",
  };

  test("mobile Creative checks the requested version and reads its exact layer file across linked ranges", async () => {
    const view = { path: "./assets/main.creative.json", revision: preview.revision };
    const base = `assets/creative-${preview.revision}`;
    const signal = new AbortController().signal;
    const read = () => readPreview(caller.api, q(), view, signal);
    put(`${base}.creative.json`, JSON.stringify({ ...preview, revision: "b".repeat(32) }));
    expect(await failure(read())).toContain("version does not match");
    put(`${base}.creative.json`, JSON.stringify(preview));
    const version = await read();
    const prefix = '{"name":"';
    const padding = " ".repeat(THREAD_FILE_DOWNLOAD_CHUNK_BYTES - prefix.length - 1);

    const layers =
      padding +
      prefix +
      '🎬","type":"title","from":0,"durationInFrames":5}\n' +
      '{"name":"Credits","type":"title","from":20,"durationInFrames":12}';

    put(`${base}.layers.jsonl`, layers);
    const names: string[] = [];
    await readLayers(caller.api, q(), view.path, version, signal, (rows) => {
      for (const row of rows) names.push(row.name);
    });
    expect(names).toEqual(["🎬", "Credits"]);
  });

  test("mobile Creative verifies video bytes and pins one linked file even on seeks back to zero", async () => {
    const path = `assets/creative-${preview.revision}.mp4`;
    const signal = new AbortController().signal;
    const open = () => creativeVideoReader(caller.api, q(), "./assets/main.creative.json", preview, signal);
    put(path, "<html>Not a video</html>");
    expect(await failure(open())).toContain("could not open the video");

    const bytes = Buffer.concat([mp4, randomBytes(THREAD_FILE_DOWNLOAD_CHUNK_BYTES)]);
    put(path, bytes);
    const read = await open();
    const chunks: Uint8Array[] = [];

    const seek = (range: string) =>
      read(
        { serverId: "test", requestId: "seek", method: "GET", range },
        async (_status, _headers, data) => {
          chunks.push(data);
        },
        signal,
      );

    await seek("bytes=16-");
    expect(Buffer.concat(chunks).equals(bytes.subarray(16))).toBe(true);
    expect(chunks.every((part) => part.length <= 256 * 1024)).toBe(true);
    chunks.length = 0;
    const changed = put(path, Buffer.concat([mp4, Buffer.alloc(THREAD_FILE_DOWNLOAD_CHUNK_BYTES)]));
    utimesSync(changed, 1_700_000_000, 1_700_000_000);
    expect(await seek("bytes=0-1").catch((cause: unknown) => cause)).toBeInstanceOf(FileChanged);
    expect(await failure(seek("bytes=-32"))).toContain("The file changed on disk");
    expect(chunks).toHaveLength(0);
  });

  test("a linked range can probe the header, seek, and read fewer bytes at EOF", async () => {
    const bytes = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");
    const path = put("assets/probe.data", bytes);
    const target = { threadId: q(), path };
    const probe = await caller.api.readThreadFile({ ...target, downloadRange: { maxBytes: 2 } });
    expect(probe).toMatchObject({ path, size: BigInt(bytes.length), downloadChunk: { offset: 0n } });
    expect(Buffer.from(probe.content).toString()).toBe("01");
    const revision = probe.downloadChunk!.revision;

    for (const [offset, expected] of [
      [10, "abc"],
      [34, "yz"],
    ] as const) {
      const part = await caller.api.readThreadFile({
        ...target,
        downloadRange: { offset: BigInt(offset), expectedRevision: revision, maxBytes: 3 },
      });

      expect(part.downloadChunk).toMatchObject({ offset: BigInt(offset), revision });
      expect(Buffer.from(part.content).toString()).toBe(expected);
    }
  });

  test("a download refuses a changed file of the same size and validates a zero-byte file", async () => {
    const bytes = Buffer.alloc(THREAD_FILE_DOWNLOAD_CHUNK_BYTES + 1, 0x41);
    const path = put("assets/changing-download.bin", bytes);
    const target = { threadId: q(), path };
    const first = await caller.api.readThreadFile({ ...target, downloadRange: {} });
    expect(first.downloadChunk?.revision).toHaveLength(64);
    writeFileSync(path, bytes.fill(0x42));
    expect(
      await failure(
        caller.api.readThreadFile({
          ...target,
          downloadRange: { offset: BigInt(first.content.length), expectedRevision: first.downloadChunk!.revision },
        }),
      ),
    ).toContain("The file changed on disk. Download it again.");

    const emptyPath = put("assets/empty-download.txt", "");
    const empty = await caller.api.readThreadFile({ threadId: q(), path: emptyPath, downloadRange: {} });
    expect(empty).toMatchObject({ path: emptyPath, size: 0n, resolution: FileResolution.FOUND });
    expect(empty.downloadChunk?.revision).toHaveLength(64);
    expect(empty.content).toHaveLength(0);
  });

  test("image dimensions and static previews are bounded before client decoding", async () => {
    const small = sharp({ create: { width: 16, height: 12, channels: 3, background: "#123456" } });
    put("assets/small.png", await small.clone().png().toBuffer());
    const png = await caller.api.readThreadFile({ threadId: q(), path: "small.png" });
    expect(png).toMatchObject({ imageWidth: 16, imageHeight: 12, imagePreviewError: "" });

    put("assets/static.gif", await small.clone().gif().toBuffer());
    const gif = await caller.api.readThreadFile({ threadId: q(), path: "static.gif" });
    expect(gif).toMatchObject({ imageWidth: 16, imageHeight: 12, imagePreviewError: "" });
    expect(Buffer.from(gif.imagePreview.subarray(0, 8)).toString("hex")).toBe("89504e470d0a1a0a");

    const huge = await sharp({ create: { width: 4100, height: 4100, channels: 3, background: "#123456" } })
      .png()
      .toBuffer();

    put("assets/huge.png", huge);
    const denied = await caller.api.readThreadFile({ threadId: q(), path: "huge.png" });
    expect(denied.imageWidth).toBe(0);
    expect(denied.imagePreview).toHaveLength(0);
    expect(denied.imagePreviewError).toBeTruthy();
    expect(denied.content).toEqual(new Uint8Array(huge));
  });

  test("linked reads cap text and binary previews at 2 MiB and cannot authorize mutations", async () => {
    for (const [name, bytes, binary] of [
      ["large.txt", Buffer.alloc(LIMIT + 100, 0x61), false],
      ["large.bin", Buffer.alloc(LIMIT + 100), true],
    ] as const) {
      put(`public/${name}`, bytes);
      const file = await caller.api.readThreadFile({ threadId: q(), path: name });
      expect(file).toMatchObject({ binary, truncated: true, size: BigInt(bytes.length), sha256: "" });
      expect(file.content.length).toBe(LIMIT);
      expect(file.content).toEqual(new Uint8Array(bytes.subarray(0, LIMIT)));
    }

    const result = await home.command({
      commandId: Bun.randomUUIDv7(),
      kind: {
        case: "readFile",
        value: {
          threadId: thread.id,
          path: "public/large.bin",
          workspace: thread.cwd,
          roots: [thread.cwd],
          includeBinary: true,
          maxBytes: LIMIT * 8,
        },
      },
    });

    expect(result?.file?.content?.length).toBe(LIMIT);
    expect(result?.file?.truncated).toBe(true);
  });

  test("another owner's thread cannot be read locally or through a linked computer", async () => {
    const owner = await home.gw.runtime.runPromise(
      GatewayStore.use((store) => store.ensureUser("file-owner@example.test", "Other owner")),
    );

    const outside = join(dir, "private.txt");
    writeFileSync(outside, "private bytes");
    put("private.txt", "private bytes");
    const privateThread = await copyThread(owner);

    for (const [api, threadId] of [
      [home.gw.api, privateThread],
      [caller.api, q(privateThread)],
    ] as const) {
      for (const path of ["private.txt", "./private.txt", outside]) {
        const error = await failure(api.readThreadFile({ threadId, path }));
        expect(error).toContain("Thread unavailable");
        expect(error).not.toContain("private bytes");
        expect(await failure(api.readThreadFile({ threadId, path, downloadRange: {} }))).toContain(
          "Thread unavailable",
        );
      }
    }
  });

  test("external paths and workspace symlinks are read-only previews locally and through a computer link", async () => {
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "outside bytes");
    symlinkSync(outside, join(thread.cwd, "escape.txt"));
    symlinkSync(dir, join(thread.cwd, "escape-dir"));
    const source = join(home.repo, "README.md");

    for (const [api, threadId] of [
      [home.gw.api, thread.id],
      [caller.api, q()],
    ] as const) {
      for (const [path, target] of [
        [outside, outside],
        [source, source],
        ["escape.txt", outside],
        ["escape-dir/outside.txt", outside],
      ] as const) {
        const file = await api.readThreadFile({ threadId, path });
        expect(file).toMatchObject({
          path: realpathSync(target),
          resolution: FileResolution.FOUND,
          readOnly: true,
          relativePath: "",
          sha256: "",
        });
        expect(text(file)).toBe(readFileSync(target, "utf8"));
      }

      for (const path of ["./escape.txt", "./escape-dir/outside.txt"]) {
        expect(await failure(api.readThreadFile({ threadId, path }))).toContain("outside the thread's folders");
        expect(await failure(api.readThreadFile({ threadId, path, downloadRange: {} }))).toContain(
          "outside the thread's folders",
        );
      }
    }
  });

  test("workspace name search keeps external symlink targets read-only without searching outside", async () => {
    const outside = join(dir, "external-search.txt");
    writeFileSync(outside, "external search bytes");
    const missing = await caller.api.readThreadFile({ threadId: q(), path: "external-search.txt" });
    expect(missing.resolution).toBe(FileResolution.NOT_FOUND);
    symlinkSync(outside, join(thread.cwd, "public/external-search.txt"));

    for (const [api, threadId] of [
      [home.gw.api, thread.id],
      [caller.api, q()],
    ] as const) {
      const file = await api.readThreadFile({ threadId, path: "external-search.txt" });
      expect(file).toMatchObject({
        path: realpathSync(outside),
        resolution: FileResolution.FOUND,
        readOnly: true,
        relativePath: "",
        sha256: "",
      });
      expect(text(file)).toBe("external search bytes");
    }
  });

  test("external hints stay within the source turn and bounded ambiguous choices use absolute paths", async () => {
    const folder = join(dir, "external-hints");
    mkdirSync(folder);
    const outside = join(folder, "external-hint.txt");
    writeFileSync(outside, "external preferred");
    put("external-hint.txt", "workspace fallback");
    const source = await turnItems(thread.id, ["Open `external-hint.txt`", `cat ${outside}`]);
    const otherTurn = await turnItems(thread.id, ["Read `external-hint.txt`"]);
    const foreign = await turnItems((await home.tree()).id, [`cat ${outside}`]);

    for (const [api, threadId, itemId] of [
      [home.gw.api, thread.id, source],
      [caller.api, q(), q(source)],
    ] as const) {
      const file = await api.readThreadFile({ threadId, itemId, path: "external-hint.txt" });
      expect(file).toMatchObject({ path: realpathSync(outside), readOnly: true, sha256: "", relativePath: "" });
      expect(text(file)).toBe("external preferred");
    }

    for (const itemId of [otherTurn, foreign])
      expect(
        text(await caller.api.readThreadFile({ threadId: q(), itemId: q(itemId), path: "external-hint.txt" })),
      ).toBe("workspace fallback");

    const paths = Array.from({ length: 34 }, (_, index) => {
      const child = join(folder, String(index));
      mkdirSync(child);
      const path = join(child, "external-choice.txt");
      writeFileSync(path, `choice ${index}`);

      return realpathSync(path);
    });

    const choices = await turnItems(thread.id, [
      "Open `external-choice.txt`",
      paths.map((path) => `cat ${path}`).join(" "),
    ]);

    for (const [api, threadId, itemId] of [
      [home.gw.api, thread.id, choices],
      [caller.api, q(), q(choices)],
    ] as const) {
      const file = await api.readThreadFile({ threadId, itemId, path: "external-choice.txt" });
      expect(file.resolution).toBe(FileResolution.AMBIGUOUS);
      expect(file.matches.toSorted()).toEqual(paths.slice(0, 32).toSorted());
      expect(file.content).toHaveLength(0);
      expect(file.sha256).toBe("");
      const selected = await api.readThreadFile({ threadId, path: file.matches[0]! });
      expect(text(selected)).toBe("choice 0");
      expect(selected).toMatchObject({ readOnly: true, relativePath: "", sha256: "" });
    }
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "external previews respect the worker account's read permissions",
    async () => {
      const path = join(dir, "unreadable.txt");
      writeFileSync(path, "unreadable bytes");
      const mode = statSync(path).mode;
      chmodSync(path, 0);

      try {
        for (const [api, threadId] of [
          [home.gw.api, thread.id],
          [caller.api, q()],
        ] as const) {
          const error = await failure(api.readThreadFile({ threadId, path }));
          expect(error).toMatch(/permissions/i);
          expect(error).not.toContain("unreadable bytes");
        }
      } finally {
        chmodSync(path, mode);
      }

      expect(text(await caller.api.readThreadFile({ threadId: q(), path }))).toBe("unreadable bytes");
    },
  );

  test("traversal remains invalid for local and linked previews", async () => {
    for (const [api, threadId] of [
      [home.gw.api, thread.id],
      [caller.api, q()],
    ] as const) {
      for (const path of ["../outside.txt", "public/../../outside.txt", "..\\outside.txt"])
        expect(await failure(api.readThreadFile({ threadId, path }))).toContain("file path is invalid");
    }
  });

  test("external previews cannot authorize mutations or native actions even with a forged correct hash", async () => {
    const outside = join(dir, "immutable-external.txt");
    const original = "external original";
    writeFileSync(outside, original);
    const link = join(thread.cwd, "public/immutable-external.txt");
    symlinkSync(outside, link);
    const sha256 = createHash("sha256").update(original).digest("hex");

    for (const path of [outside, link]) {
      for (const [api, threadId] of [
        [home.gw.api, thread.id],
        [caller.api, q()],
      ] as const) {
        const target = { threadId, path, expectedSha256: sha256 };
        expect(await failure(api.writeThreadFile({ ...target, content: new TextEncoder().encode("changed") }))).toMatch(
          /outside.*(workspace|folders)/,
        );
        expect(await failure(api.deleteThreadFile(target))).toMatch(/outside.*(workspace|folders)/);
      }

      for (const action of ["openFile", "revealFile"] as const) {
        const result = await home.command({
          commandId: Bun.randomUUIDv7(),
          kind: {
            case: action,
            value: { threadId: thread.id, path, workspace: thread.cwd, roots: [thread.cwd], expectedSha256: sha256 },
          },
        });

        expect(result).toMatchObject({ ok: false, errorCode: "FILE_OUTSIDE_ROOTS" });
      }

      expect(readFileSync(outside, "utf8")).toBe(original);
    }
  });

  test("a lexical workspace alias resolves absolute paths against its real directory", async () => {
    const alias = join(dir, "workspace-alias");
    symlinkSync(thread.cwd, alias);
    put("public/alias.txt", "alias bytes");
    const aliasedThread = await copyThread(home.gw.userId, alias);
    const target = { threadId: q(aliasedThread), path: join(alias, "public/alias.txt") };
    const file = await caller.api.readThreadFile(target);
    expect(text(file)).toBe("alias bytes");
    expect(file.relativePath).toBe("public/alias.txt");
  });

  test("edits and deletion target the resolved nested path and reject stale hashes", async () => {
    const path = put("public/edit.txt", "before");
    const opened = await caller.api.readThreadFile({ threadId: q(), path: "edit.txt" });
    writeFileSync(path, "concurrent edit");
    expect(
      await failure(
        caller.api.writeThreadFile({
          threadId: q(),
          path: opened.path,
          expectedSha256: opened.sha256,
          content: new TextEncoder().encode("draft"),
        }),
      ),
    ).toContain("changed on disk");
    expect(readFileSync(path, "utf8")).toBe("concurrent edit");
    const current = await caller.api.readThreadFile({ threadId: q(), path: opened.path });

    const saved = await caller.api.writeThreadFile({
      threadId: q(),
      path: current.path,
      expectedSha256: current.sha256,
      content: new TextEncoder().encode("saved"),
    });

    expect(readFileSync(path, "utf8")).toBe("saved");
    await caller.api.deleteThreadFile({ threadId: q(), path: saved.path, expectedSha256: saved.sha256 });
    expect(
      (await caller.api.readThreadFile({ threadId: q(), path: saved.path, expectedSha256: saved.sha256 })).resolution,
    ).toBe(FileResolution.DELETED);
  });

  test("worker and computer-link failures remain connection errors, never missing-file results", async () => {
    home.disconnect();
    await eventually(
      () => home.gw.api.getOverview({}),
      (overview) => !overview.workers.find((w) => w.id === home.workerId)?.online,
    );

    try {
      expect(await failure(caller.api.readThreadFile({ threadId: q(), path: "./README.md" }))).toContain("offline");
    } finally {
      await home.connect();
    }

    await b.close();
    await eventually(async () => !a.reachable().includes(b.hello().nodeId), Boolean);
    const error = await failure(caller.api.readThreadFile({ threadId: q(), path: "README.md" }));
    expect(error).toMatch(/offline|disconnected|reconnect|unreachable/i);
    expect(error).not.toMatch(/no longer|find this file|NOT_FOUND/);
  });
});
