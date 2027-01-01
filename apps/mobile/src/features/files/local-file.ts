import { requireNativeModule } from "expo";
import { randomUUID } from "expo-crypto";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import { Platform, Share } from "react-native";
import type { ui } from "@canopy/contracts";
import { safeFileName } from "@canopy/domain";
import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import { isExactThreadFilePath } from "@canopy/domain/thread-files";
import { attachmentRanges, FileChanged, type FileApi, workspaceRanges } from "./file-ranges";

interface AndroidViewer {
  preview(uri: string, mime: string): Promise<boolean>;
  save(uri: string, mime: string): Promise<boolean>;
}

export type DownloadFile = ui.ThreadFile | ui.Attachment;

export class StorageFull extends Error {}

function safeName(name: string) {
  const base = safeFileName(name);

  // Preserve the extension on files from systems with longer filename limits.
  return new TextEncoder().encode(base).length > 255 ? Array.from(base).slice(-63).join("") : base;
}

export function previewable(file: DownloadFile) {
  const mime = file.mimeType;
  const name = "name" in file ? file.name : file.path;

  // Keep active documents in the source reader. Only send known media and document types to viewers.
  return (
    /^image\/(png|jpeg|gif|webp|avif|heic|heif|tiff)$/.test(mime) ||
    /^(audio|video)\/[\w.+-]+$/.test(mime) ||
    /^application\/(pdf|zip|epub\+zip)$/.test(mime) ||
    mime.startsWith("application/vnd.openxmlformats-officedocument.") ||
    mime.startsWith("application/vnd.oasis.opendocument.") ||
    (/^(?:text\/(?:plain|csv|markdown)|application\/json)$/.test(mime) && /\.(?:txt|log|csv|md|json)$/i.test(name))
  );
}

let cache: Directory | undefined;

function newDirectory() {
  if (!cache) {
    // Drop private copies left by a previous process, including interrupted transfers.
    const root = new Directory(Paths.cache, "file-viewer");

    if (root.exists) root.delete();
    cache = root;
  }

  const directory = new Directory(cache, randomUUID());
  directory.create({ intermediates: true });

  return directory;
}

export function release(directory: Directory) {
  try {
    directory.delete();
  } catch {
    // Cache eviction can race teardown. The next process also clears this dedicated directory.
  }
}

function ranges(api: FileApi, file: DownloadFile, target: WorkspaceFileTarget | undefined, signal: AbortSignal) {
  if ("sizeBytes" in file) return attachmentRanges(api, file, signal);

  if (!target) throw new FileChanged();
  const path = isExactThreadFilePath(target.path) ? target.path : file.path;

  return workspaceRanges(api, target.threadId, path, signal, file);
}

export async function prepareFile(
  api: FileApi,
  file: DownloadFile,
  target: WorkspaceFileTarget | undefined,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  const size = Number("sizeBytes" in file ? file.sizeBytes : file.size);

  if (!Number.isSafeInteger(size) || size < 0) throw new FileChanged();

  if (size > Paths.availableDiskSpace) throw new StorageFull();
  const directory = newDirectory();

  try {
    const local = new File(directory, safeName("name" in file ? file.name : file.path));
    local.create();
    const handle = local.open(FileMode.WriteOnly);
    let received = 0;

    try {
      for await (const { bytes } of ranges(api, file, target, signal)) {
        signal.throwIfAborted();

        if (bytes.length) await handle.writeBytes(bytes);
        received += bytes.length;

        if (received < size) progress(Math.floor((received / size) * 100));
      }
    } finally {
      handle.close();
    }

    signal.throwIfAborted();

    if (received !== size || !local.exists || local.size !== size) throw new FileChanged();

    return { local, directory };
  } catch (error) {
    release(directory);
    throw error;
  }
}

export async function previewFile(local: File, mimeType: string, signal: AbortSignal) {
  if (Platform.OS === "android")
    return requireNativeModule<AndroidViewer>("CanopyFileViewer").preview(local.uri, mimeType);

  if (!(await local.canPreview())) return false;
  signal.throwIfAborted();
  await local.preview();

  return true;
}

export async function downloadFile(local: File, mimeType: string) {
  if (Platform.OS === "android")
    return requireNativeModule<AndroidViewer>("CanopyFileViewer").save(
      local.uri,
      mimeType || "application/octet-stream",
    );

  await Share.share({ url: local.uri });

  return false;
}

export async function exportMarkdown(name: string, parts: AsyncIterable<string>, signal: AbortSignal) {
  const directory = newDirectory();

  try {
    const local = new File(directory, safeName(name));
    local.create();
    const handle = local.open(FileMode.WriteOnly);
    const encoder = new TextEncoder();
    let written = 0;

    try {
      for await (const part of parts) {
        signal.throwIfAborted();
        const bytes = encoder.encode(part);
        await handle.writeBytes(bytes);
        written += bytes.length;
      }
    } finally {
      handle.close();
    }

    signal.throwIfAborted();

    if (local.size !== written) throw new StorageFull();

    return await downloadFile(local, "text/markdown");
  } finally {
    release(directory);
  }
}
