import type { ExportThreadImage, ThreadImageExportSchema } from "@canopy/contracts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { MAX_ATTACHMENT_FILE_BYTES } from "@canopy/domain";
import { IMAGE_REPLY_LIMITS } from "@canopy/domain/image-replies";
import { imageRefusal, insideImageRoot, openImageSource, snapshotImage } from "./export-source.ts";
import { pinImageRoot, rootChanged, type ImageRoot } from "./export-root.ts";

interface ImageExport {
  threadId: string;
  turnId: string;
  path: string;
  maxBytes: bigint;
  allowLocalTemp: boolean;
  name: string;
  sizeBytes: bigint;
  source?: ReturnType<typeof openImageSource> | undefined;
  pending?: ReturnType<typeof snapshotImage>;
  snapshot?: Awaited<ReturnType<typeof snapshotImage>>;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Two bounded exports per worker, one per thread. No bytes or descriptors survive a reconnect/restart. */
export class ThreadImageExports {
  readonly #exports = new Map<string, ImageExport>();
  readonly #scopes = new Map<string, { cwd: string; attachments: string; roots: [ImageRoot, ImageRoot] }>();
  readonly #attachmentsRoot: ImageRoot | undefined;
  #localTemp: ImageRoot | undefined;

  constructor(
    attachmentsRoot?: string,
    private readonly localTempRoot?: string,
  ) {
    this.#attachmentsRoot = attachmentsRoot ? pinImageRoot(attachmentsRoot) : undefined;
  }

  /** Only a gateway thread spec assigns roots. Rebinding the workspace keeps the original attachment pin. */
  assign(threadId: string, cwd: string, attachments: string): void {
    this.#attachmentsRoot?.verify();
    const known = this.#scopes.get(threadId);

    if (known) {
      if (known.attachments !== attachments) throw rootChanged();
      const [workspaceRoot, attachmentRoot] = known.roots;
      attachmentRoot.verify();

      if (known.cwd === cwd) workspaceRoot.verify();
      else {
        const root = pinImageRoot(cwd);
        this.close(threadId);
        this.#scopes.set(threadId, { cwd, attachments, roots: [root, attachmentRoot] });
      }
    } else this.#scopes.set(threadId, { cwd, attachments, roots: [pinImageRoot(cwd), pinImageRoot(attachments)] });
  }

  /** Only use the roots pinned when the worker received the thread assignment. */
  assignedRoots(threadId: string, cwd: string, attachments: string): readonly [ImageRoot, ImageRoot] {
    const assigned = this.#scopes.get(threadId);

    if (!assigned || assigned.cwd !== cwd || assigned.attachments !== attachments) throw rootChanged();

    for (const root of assigned.roots) root.verify();

    return assigned.roots;
  }

  async execute(
    request: ExportThreadImage,
    scope: { cwd: string; attachments: string; running: boolean },
  ): Promise<MessageInitShape<typeof ThreadImageExportSchema>> {
    const known = this.#exports.get(request.exportId);

    if (
      known &&
      (known.threadId !== request.threadId ||
        known.turnId !== request.turnId ||
        known.path !== request.path ||
        known.maxBytes !== request.maxBytes ||
        known.allowLocalTemp !== request.allowLocalTemp)
    )
      throw imageRefusal("This attachment transfer belongs to another request. Try again.");

    if (request.operation === "release") {
      this.release(request.exportId);

      return {};
    }

    if (!scope.cwd || !scope.running) throw imageRefusal("This turn has ended. Publish the file again in a new turn.");
    const roots = this.assignedRoots(request.threadId, scope.cwd, scope.attachments);

    if (!request.roots.length || request.roots.some((root) => !roots.some((pin) => pin.path === root)))
      throw imageRefusal("This file is outside this thread's directory. Choose a file inside it.");

    const workspaceOnly = !request.allowLocalTemp && request.roots.length === 1 && request.roots[0] === scope.cwd;
    const maxBytes = workspaceOnly ? MAX_ATTACHMENT_FILE_BYTES : IMAGE_REPLY_LIMITS.fileBytes;

    if (!/^[a-f0-9-]{36}$/i.test(request.exportId) || request.maxBytes <= 0n || request.maxBytes > BigInt(maxBytes))
      throw imageRefusal("This file exceeds the remaining attachment limit. Choose a smaller file.");
    let entry = known;

    if (!entry) {
      if (
        request.operation !== "probe" ||
        this.#exports.size >= 2 ||
        [...this.#exports.values()].some((e) => e.threadId === request.threadId)
      )
        throw imageRefusal("Another attachment is being prepared. Try again.");

      const source = openImageSource(
        request.path,
        request.roots.map((path) => roots.find((root) => root.path === path)!),
        Number(request.maxBytes),
        request.allowLocalTemp ? (path) => this.#pinLocalTemp(path) : undefined,
      );

      entry = {
        threadId: request.threadId,
        turnId: request.turnId,
        path: request.path,
        maxBytes: request.maxBytes,
        allowLocalTemp: request.allowLocalTemp,
        name: source.name,
        sizeBytes: BigInt(source.stat.size),
        source,
        expiresAt: Date.now() + IMAGE_REPLY_LIMITS.transferMs,
        timer: setTimeout(() => this.release(request.exportId), IMAGE_REPLY_LIMITS.idleMs).unref(),
      };
      this.#exports.set(request.exportId, entry);
    }

    clearTimeout(entry.timer);
    entry.timer = setTimeout(
      () => this.release(request.exportId),
      Math.max(1, Math.min(IMAGE_REPLY_LIMITS.idleMs, entry.expiresAt - Date.now())),
    ).unref();
    const metadata = { name: entry.name, sizeBytes: entry.sizeBytes };

    if (request.operation === "probe") return metadata;

    if (request.operation !== "read" || request.offset < 0n || request.offset >= entry.sizeBytes)
      throw imageRefusal("This attachment transfer is incomplete. Try again.");

    try {
      if (!entry.snapshot) {
        const source = entry.source;

        if (!source) throw imageRefusal("The attachment transfer expired. Try again.");
        const active = entry;
        entry.pending ??= snapshotImage(
          source,
          () => this.#exports.get(request.exportId) === active && Date.now() < active.expiresAt,
        );
        entry.snapshot = await entry.pending;

        if (this.#exports.get(request.exportId) !== entry)
          throw imageRefusal("The attachment transfer expired. Try again.");

        if (entry.source) {
          entry.source.file.close();
          entry.source = undefined;
        }
      }

      const offset = Number(request.offset);

      return {
        ...metadata,
        sha256: entry.snapshot.sha256,
        data: entry.snapshot.data.subarray(offset, offset + IMAGE_REPLY_LIMITS.chunkBytes),
      };
    } catch (error) {
      if (this.#exports.get(request.exportId) === entry) this.release(request.exportId);
      throw error;
    }
  }

  #pinLocalTemp(path: string): ImageRoot | undefined {
    if (!this.localTempRoot || !insideImageRoot(this.localTempRoot, path)) return undefined;

    try {
      this.#localTemp ??= pinImageRoot(this.localTempRoot, { allowAlias: false });

      return this.#localTemp;
    } catch {
      throw rootChanged();
    }
  }

  release(id: string): void {
    const entry = this.#exports.get(id);

    if (!entry) return;
    this.#exports.delete(id);
    clearTimeout(entry.timer);

    if (entry.source) entry.source.file.close();
  }

  close(threadId?: string): void {
    for (const [id, entry] of this.#exports) if (!threadId || entry.threadId === threadId) this.release(id);
  }

  closeThread(threadId: string): void {
    this.close(threadId);
    this.#scopes.delete(threadId);
  }
}
