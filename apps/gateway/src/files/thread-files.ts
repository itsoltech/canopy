import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { PermissionMode, ui, type CommandResult } from "@canopy/contracts";
import { isCreativePath, parseCreativeAction, type CreativeAction } from "@canopy/domain/creative-preview";
import {
  CREATIVE_EDIT_CAPABILITY,
  THREAD_EXACT_FILE_PATH_CAPABILITY,
  THREAD_FILES_CAPABILITY,
  THREAD_FILE_DOWNLOAD_CAPABILITY,
  THREAD_FILE_PREVIEW_CAPABILITY,
  THREAD_FILE_REVEAL_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { isExactThreadFilePath, joinThreadPath, validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { GatewayCore } from "../core/core.ts";
import { coreRun } from "../core/core-broadcast.ts";
import { coreState, InvalidError, UnavailableError } from "../core/core-context.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import { coreCheckFullAccess } from "../core/full-access.ts";
import { SANDBOX_DERIVATION_UNAVAILABLE, threadSandbox } from "../store/thread-sandbox.ts";
import { referencePaths } from "./reference-paths.ts";

const TIMEOUT_MS = 30_000;

/** The worker's FileContent as the UI's ThreadFile (the same fields). */
const threadFile = ({ file }: CommandResult): ui.ThreadFile =>
  file
    ? create(ui.ThreadFileSchema, {
        path: file.path,
        content: file.content,
        size: file.size,
        sha256: file.sha256,
        modifiedMs: file.modifiedMs,
        binary: file.binary,
        truncated: file.truncated,
        relativePath: file.relativePath,
        mimeType: file.mimeType,
        modelRevision: file.modelRevision,
        imageWidth: file.imageWidth,
        imageHeight: file.imageHeight,
        imagePreviewError: file.imagePreviewError,
        imagePreview: file.imagePreview,
        rootIdentity: file.rootIdentity,
        readOnly: file.readOnly,
        matches: file.matches,
        searchedPaths: file.searchedPaths,
        searchIncomplete: file.searchIncomplete,
        resolution: file.resolution,
        ...(file.downloadChunk && { downloadChunk: file.downloadChunk }),
      })
    : create(ui.ThreadFileSchema);

/** Upper bound of an edited file: the viewer's read limit (larger files open read-only). */
const MAX_WRITE_BYTES = 2 * 1024 * 1024;

/**
 * Files of a thread (docs/protocol.md, thread_files_v1): the owner opens, edits, deletes or hands a file to its
 * default app. The gateway selects the owner's worker and directory. Read previews use that worker account's
 * filesystem permissions; mutations and native app actions stay confined to the thread's roots.
 */
export class ThreadFiles {
  constructor(readonly core: GatewayCore) {}

  /** A checkout a thread move is reading takes no edits from Canopy until the move's decision. */
  #admitted<A>(target: { workerId: string; request: { path: string } }, work: () => Promise<A>) {
    return this.core.threadTransfers.writes.admit(target.workerId, target.request.path, work);
  }

  async #target(threadId: string, path: string) {
    const owner = this.core[coreState].options.userId;
    const thread = await coreRun(this.core, (s) => s.thread(threadId));

    if (thread.owner_user_id !== owner || thread.deleted_at) throw new InvalidError("Thread unavailable.");

    if (!thread.worker_id || !thread.cwd) throw new InvalidError("This thread has no working directory.");
    const connection = this.core.link.connections.get(thread.worker_id);

    if (!connection?.isOpen) throw new UnavailableError("This computer is offline. Reconnect it to open files.");

    if (!connection.hello.capabilities.includes(THREAD_FILES_CAPABILITY))
      throw new InvalidError("Update this computer to open files from Canopy.");

    if (!path.trim() || path.length > 4096 || path.includes("\0") || path.split(/[\\/]/).includes(".."))
      throw new InvalidError("This file path is invalid. Check the path, then reload.");
    const exact = isExactThreadFilePath(path.trim());

    if (exact) {
      if (!validExactThreadFilePath(path))
        throw new InvalidError("This file path is invalid. Check the path, then reload.");

      if (!connection.hello.capabilities.includes(THREAD_EXACT_FILE_PATH_CAPABILITY))
        throw new ConnectError("Update Canopy on the computer that holds this file, then retry.", Code.Unimplemented);
    }

    return {
      thread,
      workerId: thread.worker_id,
      cwd: thread.cwd,
      preview: connection.hello.capabilities.includes(THREAD_FILE_PREVIEW_CAPABILITY),
      exact,
      download: connection.hello.capabilities.includes(THREAD_FILE_DOWNLOAD_CAPABILITY),
      rootCheckpoint: connection.hello.capabilities.includes("thread_files_watch_v1"),
      fileReveal: connection.hello.capabilities.includes(THREAD_FILE_REVEAL_CAPABILITY),
      desktopBundled: connection.hello.capabilities.includes("desktop_bundled"),
      request: {
        threadId: thread.id,
        path: joinThreadPath(thread.cwd, path),
        roots: [thread.cwd],
      },
    };
  }

  async #query(
    workerId: string,
    kind: Parameters<typeof coreWorkerQuery>[2],
    requiredCapability?: string,
    signal?: AbortSignal,
  ): Promise<CommandResult> {
    try {
      return await coreWorkerQuery(this.core, workerId, kind, TIMEOUT_MS, {
        ...(requiredCapability && { requiredCapability }),
        signal,
      });
    } catch (cause) {
      if (signal?.aborted) throw new ConnectError("File read cancelled.", Code.Canceled);
      throw cause;
    }
  }

  async read(request: ui.ThreadFileRequest, signal: AbortSignal): Promise<ui.ThreadFile> {
    const target = await this.#target(request.threadId, request.path);
    const download = request.downloadRange;

    if (download) {
      if (!target.download || !target.preview)
        throw new ConnectError("Update Canopy on this computer to download files.", Code.Unimplemented);

      if (download.offset === 0n ? download.expectedRevision !== "" : !/^[a-f0-9]{64}$/.test(download.expectedRevision))
        throw new InvalidError("Could not read this part of the file. Download it again.");
    }

    const preferredPaths =
      target.preview && !download?.expectedRevision
        ? await referencePaths(this.core, request.threadId, request.itemId, request.path)
        : [];

    const result = await this.#query(
      target.workerId,
      {
        case: "readFile",
        value: {
          ...target.request,
          ...((target.preview || target.exact) && {
            path: request.path,
            workspace: target.cwd,
            preferredPaths,
            includeBinary: true,
          }),
          ...(download && { downloadRange: download }),
          omitVideoContent: request.omitVideoContent,
          omitLargeModelContent: request.omitLargeModelContent && target.download,
          expectedSha256: request.expectedSha256,
        },
      },
      target.exact ? THREAD_EXACT_FILE_PATH_CAPABILITY : undefined,
      signal,
    );

    const file = threadFile(result);

    if (download) return file;
    file.computer =
      this.core.computers?.hello().name ||
      (await coreRun(this.core, (s) => s.listWorkers(this.core.online))).find((w) => w.id === target.workerId)?.name ||
      "";

    return file;
  }

  async write(request: ui.WriteThreadFileRequest): Promise<ui.ThreadFile> {
    if (request.content.length > MAX_WRITE_BYTES) throw new InvalidError("This file is too large to save from Canopy.");
    const target = await this.#target(request.threadId, request.path);
    this.#checkpoint(request.expectedRootIdentity, target.rootCheckpoint);

    return threadFile(
      await this.#admitted(target, () =>
        this.#query(target.workerId, {
          case: "writeFile",
          value: {
            target: {
              ...target.request,
              expectedSha256: request.expectedSha256,
              expectedRootIdentity: request.expectedRootIdentity,
            },
            content: request.content,
          },
        }),
      ),
    );
  }

  async creativeEdit({ threadId, path, actionJson }: ui.CreativeEditRequest): Promise<ui.CreativeEditResponse> {
    if (!isExactThreadFilePath(path) || !isCreativePath(path))
      throw new InvalidError("Open a .creative.json preview in this thread’s workspace.");
    const target = await this.#target(threadId, path);
    let action: CreativeAction;

    try {
      action = parseCreativeAction(actionJson);
    } catch (error) {
      throw new InvalidError(error instanceof Error ? error.message : "Check the preview settings and try again.");
    }

    const send = () => {
      // Check the live worker after write admission. A render runs project code outside a harness.
      if (action.kind === "start") coreCheckFullAccess(this.core, target.workerId, PermissionMode.FULL_ACCESS);

      return this.#query(
        target.workerId,
        { case: "creativeEdit", value: { threadId: target.thread.id, workspace: target.cwd, path, actionJson } },
        CREATIVE_EDIT_CAPABILITY,
      );
    };

    if (action.kind === "start" && threadSandbox(target.thread))
      throw new ConnectError(SANDBOX_DERIVATION_UNAVAILABLE, Code.FailedPrecondition);

    if (action.kind === "start" && target.thread.settings.browserOnly)
      throw new ConnectError("Browser-only sessions cannot run project code.", Code.FailedPrecondition);

    // The source and output can be in different directories. Fence the checkout until the start reply.
    const result =
      action.kind === "start"
        ? await this.core.threadTransfers.writes.admit(target.workerId, target.cwd, send)
        : await send();

    if (!result.creativeEdit?.resultJson)
      throw new ConnectError("The computer sent no edit result. Check the preview before retrying.", Code.DataLoss);

    return create(ui.CreativeEditResponseSchema, { resultJson: result.creativeEdit.resultJson });
  }

  async delete(request: ui.ThreadFileRequest): Promise<void> {
    const target = await this.#target(request.threadId, request.path);
    this.#checkpoint(request.expectedRootIdentity, target.rootCheckpoint);

    await this.#admitted(target, () =>
      this.#query(target.workerId, {
        case: "deleteFile",
        value: {
          ...target.request,
          expectedSha256: request.expectedSha256,
          expectedRootIdentity: request.expectedRootIdentity,
        },
      }),
    );
  }

  async open(request: ui.ThreadFileRequest): Promise<void> {
    const target = await this.#target(request.threadId, request.path);

    if (!target.desktopBundled || !this.core.appControl.ownsWorker(target.workerId))
      throw new ConnectError("Open files on this computer only.", Code.PermissionDenied);
    await this.#query(target.workerId, { case: "openFile", value: target.request });
  }

  async reveal(
    request: Pick<ui.ThreadFileRequest, "threadId" | "path" | "itemId">,
    confirmedWorker?: () => string | undefined,
  ): Promise<void> {
    const target = await this.#target(request.threadId, request.path);

    if (!confirmedWorker && !target.desktopBundled) throw new InvalidError("Reveal files on this computer only.");

    if (!target.fileReveal) throw new InvalidError("Update Canopy on this computer to reveal files.");

    const preferredPaths = await referencePaths(this.core, request.threadId, request.itemId, request.path);

    // The control stream can close or be replaced while resolving the thread and its path hints.
    if (confirmedWorker && confirmedWorker() !== target.workerId)
      throw new ConnectError("Reveal files on this computer only.", Code.PermissionDenied);
    await this.#query(
      target.workerId,
      {
        case: "revealFile",
        value: { ...target.request, path: request.path, workspace: target.cwd, preferredPaths },
      },
      target.exact ? THREAD_EXACT_FILE_PATH_CAPABILITY : undefined,
    );
  }

  #checkpoint(identity: string, supported: boolean) {
    if (identity && (!/^[a-f0-9]{64}$/.test(identity) || !supported))
      throw new InvalidError("Update this computer, then reload the file before changing it.");
  }
}
