import { FileResolution, type ThreadDirectoryPage, type ThreadFilesUpdate, type ui } from "@canopy/contracts";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { FILE_EDIT_BYTES, isExactThreadFilePath, joinThreadPath } from "./thread-files.ts";
import type { FilePosition } from "./file-references.ts";

export { FILE_EDIT_BYTES };

export const FILE_PREVIEW_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface WorkspaceFileTarget {
  readonly threadId: string;
  readonly path: string;
  readonly itemId?: string;
  readonly local?: boolean;
  readonly position?: FilePosition;
}

export interface WorkspaceFileApi {
  /** Drop client state tied to the loaded contents, even if the tab stays open. */
  onRelease?(document: WorkspaceFile): void;
  watchFiles?(
    request: MessageInitShape<typeof ui.WatchThreadFilesRequestSchema>,
    signal: AbortSignal,
    receive: (update: ThreadFilesUpdate) => void,
  ): Promise<void>;
  listDirectory?(
    request: MessageInitShape<typeof ui.ListThreadDirectoryRequestSchema>,
    signal: AbortSignal,
  ): Promise<ThreadDirectoryPage>;
  read(
    target: WorkspaceFileTarget,
    path: string,
    hash: string,
    signal: AbortSignal,
    includeModelSource?: boolean,
  ): Promise<ui.ThreadFile>;
  write(
    target: WorkspaceFileTarget,
    path: string,
    text: string,
    hash: string,
    rootIdentity?: string,
  ): Promise<ui.ThreadFile>;
  remove(target: WorkspaceFileTarget, path: string, hash: string, rootIdentity?: string): Promise<void>;
}

export class WorkspaceFileConflict extends Error {}

export class WorkspaceAccessRevoked extends Error {}

// A streamed model can have a revision without a complete hash. Keep the mounted
// preview only while both version fields and the resolved source still match.
function samePreview(base: ui.ThreadFile, file: ui.ThreadFile): boolean {
  return (
    Boolean(file.sha256 || file.modelRevision) &&
    file.sha256 === base.sha256 &&
    file.modelRevision === base.modelRevision &&
    file.rootIdentity === base.rootIdentity &&
    file.path === base.path &&
    file.relativePath === base.relativePath &&
    file.size === base.size &&
    file.binary === base.binary &&
    file.truncated === base.truncated &&
    file.content.length <= base.content.length
  );
}

/** A document survives tab switches. Only metadata is persisted; bytes and drafts stay in memory. */
export class WorkspaceFile {
  file: ui.ThreadFile | undefined;
  lookup: ui.ThreadFile | undefined;
  text = "";
  draft = "";
  draftRevision = 0;
  loading = false;
  busy = false;
  error = "";
  path: string;
  position: FilePosition | undefined;
  positionRevision = 0;
  readerPositionRevision = -1;
  scroll = 0;
  #read: AbortController | undefined;
  #refresh: AbortController | undefined;
  #refreshAgain = false;
  #disposed = false;
  #rootChanged = false;
  #reloadPath: string | undefined;
  changedOnDisk = false;
  removedOnDisk = false;
  diskText: string | undefined;
  watchStatus = "";
  stale = false;
  readOnlyReason = "";
  includeModelSource = false;

  constructor(
    readonly target: WorkspaceFileTarget,
    readonly api: WorkspaceFileApi,
    readonly changed: () => void,
    readonly reserveDraft: (bytes: number) => boolean,
  ) {
    this.path = target.path;
    this.position = target.position;
  }

  get rootChanged(): boolean {
    return this.#rootChanged;
  }

  /** Reload a retained draft against the same relative file in the new checkout. */
  get reloadPath(): string {
    return this.exactPath ? this.target.path : (this.#reloadPath ?? this.path);
  }

  get exactPath(): boolean {
    return isExactThreadFilePath(this.target.path);
  }

  get dirty(): boolean {
    return this.draft !== this.text;
  }
  get editable(): boolean {
    return Boolean(
      !this.#rootChanged &&
      !this.readOnlyReason &&
      this.file?.sha256 &&
      this.file.size === BigInt(this.bytes) &&
      !this.file.binary &&
      !this.file.truncated &&
      !this.file.readOnly &&
      !this.file.mimeType.startsWith("image/") &&
      this.file.size <= BigInt(FILE_EDIT_BYTES),
    );
  }
  get bytes(): number {
    return this.file?.content.byteLength ?? 0;
  }

  availability(reason: string): void {
    if (reason === this.readOnlyReason) return;
    this.readOnlyReason = reason;
    this.changed();
  }
  get draftBytes(): number {
    return this.dirty
      ? encoder.encode(this.text).byteLength +
          encoder.encode(this.draft).byteLength +
          encoder.encode(this.diskText ?? "").byteLength
      : 0;
  }

  locate(position?: FilePosition): void {
    if (!position) return;
    this.position = position;
    this.positionRevision++;
    this.changed();
  }

  async load(selected?: string): Promise<void> {
    if (this.#disposed || this.busy || this.dirty) return;
    this.cancel();
    const read = new AbortController();
    this.#read = read;
    this.loading = true;
    this.error = "";
    this.changed();

    try {
      const file = await this.api.read(
        this.target,
        selected ?? this.reloadPath,
        selected ? "" : (this.file?.sha256 ?? ""),
        read.signal,
        this.includeModelSource,
      );

      if (read.signal.aborted) return;

      if (file.content.byteLength > FILE_PREVIEW_BYTES)
        throw new Error("This file exceeds the preview limit. Open a smaller file.");
      this.lookup = file;
      this.file = undefined;

      if (file.resolution === FileResolution.FOUND || file.resolution === FileResolution.UNSPECIFIED) {
        this.file = file;
        this.path = file.path;
        this.text = file.binary ? "" : decoder.decode(file.content);
        this.draft = this.text;
        this.changedOnDisk = false;
        this.removedOnDisk = false;
        this.diskText = undefined;
        this.stale = false;
        this.#rootChanged = false;
        this.#reloadPath = undefined;
      }
    } catch (cause) {
      if (!read.signal.aborted)
        this.error = failure(cause, "Could not open the file. Check the connection, then reload.");
    } finally {
      if (this.#read === read) {
        this.#read = undefined;
        this.loading = false;
        this.changed();
      }
    }
  }

  setDraft(text: string): void {
    if (this.#disposed || !this.editable || this.busy) return;
    const bytes = encoder.encode(text).byteLength;

    if (
      bytes > FILE_EDIT_BYTES ||
      !this.reserveDraft(this.bytes + bytes + encoder.encode(this.diskText ?? "").byteLength)
    ) {
      this.error = "The draft limit was reached. Save or discard another draft, then retry.";
    } else {
      this.draft = text;
      this.draftRevision++;
      this.error = "";
    }

    this.changed();
  }

  discard(): void {
    if (this.busy) return;
    this.draft = this.text;
    this.error = "";
    this.diskText = undefined;
    this.changed();
  }

  /** Revalidation never replaces a dirty base or draft; only an explicit discard can accept disk bytes. */
  async revalidate(): Promise<void> {
    if (this.#disposed || this.#rootChanged || !this.file || this.loading || this.busy) return;

    if (this.#refresh) {
      this.#refreshAgain = true;

      return;
    }

    const controller = new AbortController();
    const base = this.file;
    this.#refresh = controller;

    try {
      const file = await this.api.read(this.target, this.reloadPath, "", controller.signal, this.includeModelSource);

      if (controller.signal.aborted || this.file !== base) return;

      if (!this.checkRoot(file.rootIdentity)) return;
      this.stale = false;
      this.watchStatus = "";
      const found = file.resolution === FileResolution.FOUND || file.resolution === FileResolution.UNSPECIFIED;
      const unchanged = this.dirty ? file.sha256 && file.sha256 === base.sha256 : samePreview(base, file);

      if (found && file.readOnly !== base.readOnly) this.file = { ...base, readOnly: file.readOnly };

      if (found && unchanged) {
        this.changedOnDisk = false;
        this.removedOnDisk = false;
        this.diskText = undefined;
      } else if (this.dirty || !found) {
        this.changedOnDisk = true;
        this.removedOnDisk = !found;

        const text =
          found && !file.binary && !file.truncated && file.size <= BigInt(FILE_EDIT_BYTES)
            ? decoder.decode(file.content)
            : undefined;

        this.diskText =
          text !== undefined &&
          this.reserveDraft(this.bytes + encoder.encode(this.draft).byteLength + encoder.encode(text).byteLength)
            ? text
            : undefined;
      } else if (file.content.byteLength <= FILE_PREVIEW_BYTES) {
        this.file = this.lookup = file;
        this.text = file.binary ? "" : decoder.decode(file.content);

        this.draft = this.text;
        this.changedOnDisk = false;
        this.removedOnDisk = false;
        this.diskText = undefined;
      }
    } catch {
      if (!controller.signal.aborted) this.watchStatus = "File changes are unavailable. Reconnect, then reload.";
    } finally {
      if (this.#refresh === controller) this.#refresh = undefined;

      if (!controller.signal.aborted) this.changed();

      if (!controller.signal.aborted && this.#refreshAgain) {
        this.#refreshAgain = false;
        void this.revalidate();
      }
    }
  }

  async save(): Promise<boolean> {
    const file = this.file;

    if (this.#disposed || !this.editable || !file?.sha256 || !this.dirty || this.busy) return false;

    if (this.changedOnDisk) {
      this.error = "The file changed on disk. Compare or copy your changes before discarding and reloading.";
      this.changed();

      return false;
    }

    this.busy = true;
    this.error = "";
    this.changed();

    try {
      const saved = await this.api.write(this.target, this.path, this.draft, file.sha256, file.rootIdentity);

      if (this.#disposed || this.#rootChanged) return false;
      this.file = {
        ...file,
        ...saved,
        content: encoder.encode(this.draft),
        relativePath: file.relativePath,
        computer: file.computer,
        rootIdentity: file.rootIdentity,
      };
      this.text = this.draft;

      return true;
    } catch (cause) {
      if (this.#disposed || this.#rootChanged) return false;
      this.error = failure(cause, "Could not save the file. Check the connection, then retry.");

      if (cause instanceof WorkspaceFileConflict) this.changedOnDisk = true;

      return false;
    } finally {
      this.busy = false;

      if (!this.#disposed) this.changed();

      if (!this.#disposed && this.changedOnDisk) void this.revalidate();
    }
  }

  async remove(): Promise<boolean> {
    if (this.#disposed || !this.file?.sha256 || this.busy || this.dirty || this.#rootChanged || this.changedOnDisk)
      return false;
    this.busy = true;
    this.changed();

    try {
      await this.api.remove(this.target, this.path, this.file.sha256, this.file.rootIdentity);

      return !this.#disposed && !this.#rootChanged;
    } catch (cause) {
      if (this.#disposed || this.#rootChanged) return false;
      this.error = failure(cause, "Could not delete the file. Reload, then retry.");

      return false;
    } finally {
      this.busy = false;

      if (!this.#disposed) this.changed();
    }
  }

  cancel(): void {
    this.#read?.abort();
    this.#read = undefined;
    this.loading = false;
    this.#refresh?.abort();
    this.#refresh = undefined;
    this.#refreshAgain = false;
  }

  /** The checkpoint belongs to the document, including while its watch is stopped. */
  checkRoot(identity: string): boolean {
    if (this.#rootChanged) return false;

    if (identity && this.file?.rootIdentity && this.file.rootIdentity !== identity) {
      this.invalidateRoot();

      return false;
    }

    return true;
  }

  invalidateRoot(cwd?: string): void {
    this.cancel();

    if (cwd && this.file?.relativePath) this.#reloadPath = joinThreadPath(cwd, this.file.relativePath);
    this.#rootChanged = true;
    this.changedOnDisk = true;
    this.diskText = undefined;
    this.error = "The working directory changed. Copy your changes, then reload the file.";
    this.changed();
  }

  release(): void {
    if (this.dirty || this.busy) return;
    this.cancel();
    this.file = undefined;
    this.lookup = undefined;
    this.text = "";
    this.draft = "";
    this.diskText = undefined;
    this.changedOnDisk = false;
    this.removedOnDisk = false;
    this.api.onRelease?.(this);
  }

  /** Revocation fences late mutations and clears bytes even while an old view still holds this object. */
  dispose(): void {
    this.#disposed = true;
    this.cancel();
    this.file = this.lookup = undefined;
    this.text = this.draft = "";
    this.diskText = undefined;
    this.error = "File access ended. Reopen the thread to check access.";
    this.api.onRelease?.(this);
  }
}

const failure = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);
