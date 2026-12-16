import { useEffect, useRef, useState } from "react";
import { File } from "expo-file-system";
import * as Crypto from "expo-crypto";
import type { ui } from "@canopy/contracts";
import { DEFAULT_ATTACHMENT_LIMITS } from "@canopy/domain";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { attachmentKind, storedAttachmentKind, type AttachmentKind } from "./attachment-display";
import { pasteImage, pickFiles, pickPhotos, type Picked } from "./pick-attachments";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";

export interface DraftFile {
  key: string;
  name: string;
  size: number;
  kind: AttachmentKind;
  mimeType?: string;
  /** Local image or clipboard data URI, kept through upload success and failure. */
  previewUri?: string;
  /** Milliseconds, when the media picker supplies a video duration. */
  duration?: number;
  /** Native intake owns this preview copy; release it when the draft lets it go. */
  temporary?: boolean;
  /** Set once the gateway stored it (UploadAttachment). */
  attachment?: ui.Attachment;
  contextScope?: string | undefined;
  error?: string;
}

/** A file from a native paste or drop (modules/canopy-file-intake). */
export interface IntakeFile {
  uri?: string;
  name: string;
  size: number;
  mimeType?: string;
}

export const fileSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * Files of the next message: each is uploaded as soon as it is picked; the message sends their ids.
 * Limits are checked before the upload, as the web composer does.
 */
export function useAttachmentDraft(
  onAdd?: (file: DraftFile, appendText?: string) => void,
  options: {
    current?: { current: DraftFile[] };
    keepAlive?: boolean;
    botId?: string;
    imagesOnly?: boolean;
    onChange?: () => void;
    locked?: () => boolean;
  } = {},
) {
  const { client, pairingSignal } = useSession();
  const { limits } = useAppearance();
  const [localFiles, setFiles] = useState<DraftFile[]>([]);
  // The same rows, readable at once by picks that land in one tick (several photos at a time).
  const local = useRef<DraftFile[]>([]);
  const current = options.current ?? local;
  const files = options.current ? current.current : localFiles;
  useUpdateBlocker(() => current.current.length > 0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;

      // Externally owned rows outlive an editor mount, even if a late picker result must be discarded.
      if (options.keepAlive || options.current) return;

      for (const file of current.current) discardPreview(file);
      current.current = [];
    };
  }, []);

  const apply = (next: (rows: DraftFile[]) => DraftFile[]) => {
    current.current = next(current.current);
    setFiles(current.current);
    options.onChange?.();
  };

  const max = draftLimits(limits);

  const patch = (key: string, change: Partial<DraftFile>) =>
    apply((rows) => rows.map((f) => (f.key === key ? { ...f, ...change } : f)));

  function upload(picked: Picked, appendText?: string): string | undefined {
    if (options.locked?.() || (!mounted.current && !options.keepAlive)) {
      discard(picked);

      return "The draft is unavailable. Reopen Preview and try again.";
    }

    const key = Crypto.randomUUID();
    const error = pickedFileError(picked, current.current, max, options.imagesOnly);

    // A generated image and its accompanying text must go into the draft together.
    if (appendText !== undefined) {
      if (!client || pairingSignal.aborted) return "The draft is unavailable. Reopen Preview and try again.";

      if (error) return `${error} Check the files in the draft and try again.`;
    }

    const file: DraftFile = {
      key,
      name: picked.name,
      size: picked.size,
      kind: picked.kind,
      mimeType: picked.mimeType,
      previewUri: picked.kind === "image" ? (picked.previewUri ?? picked.uri) : undefined,
      duration: picked.duration,
      temporary: picked.temporary,
      error,
    };

    apply((rows) => [...rows, file]);
    onAdd?.(file, appendText);

    if (error || !client) {
      if (!file.previewUri) discard(picked);

      return;
    }

    void transfer(file, picked);
  }

  async function transfer(file: DraftFile, picked: Picked) {
    if (!client) return;
    const { key } = file;

    try {
      const data = picked.data ?? new Uint8Array(await read(picked));

      if (pairingSignal.aborted || !current.current.some((f) => f.key === key)) return;

      const { attachment } = await client.api.uploadAttachment(
        { name: picked.name, data, botId: options.botId },
        { signal: pairingSignal, timeoutMs: 120_000 },
      );

      patch(key, { attachment, kind: attachment ? storedAttachmentKind(attachment) : file.kind });
    } catch {
      patch(key, { error: "Could not upload. Remove it and try again." });
    }
  }

  /** Files pasted into the text or dropped on the thread (copied by the native module, or only named when too large). */
  function addIntake(list: IntakeFile[]) {
    for (const file of list)
      void upload({
        uri: file.uri,
        name: file.name,
        size: file.size,
        kind: attachmentKind(file.name, file.mimeType),
        mimeType: file.mimeType,
        temporary: true,
      });
  }

  return {
    accept: (attachment: ui.Attachment, contextScope?: string) => {
      if (options.locked?.()) return;
      const file = { ...preparedFile(attachment, current.current, max), contextScope };
      apply((rows) => [...rows, file]);
      onAdd?.(file);
    },
    files,
    ids: files.flatMap((f) => (f.attachment ? [f.attachment.id] : [])),
    pickPhotos: () => pickPhotos(upload, max.maxFiles - current.current.length, options.imagesOnly),
    pickFiles: () => pickFiles(upload, options.imagesOnly),
    pasteImage: () => pasteImage(upload),
    addIntake,
    appendPng: (name: string, data: Uint8Array, text: string) =>
      upload({ name, data, size: data.byteLength, kind: "image", mimeType: "image/png" }, text),
    /** The largest file the gateway takes: native pastes and drops copy nothing bigger. */
    maxFileBytes: max.maxFileBytes,
    imagesOnly: options.imagesOnly,
    remove: (key: string) => {
      if (!options.locked?.()) apply((rows) => removeFiles(rows, key));
    },
    clear: () => apply((rows) => removeFiles(rows)),
    /** Restore uploaded bindings and release the previous draft's native preview copies. */
    replace: (next: DraftFile[]) => apply((rows) => replaceFiles(rows, next, options.locked?.())),
    /** Why the message cannot go yet. */
    blocker: attachmentBlocker(files),
  };
}

function pickedFileError(
  picked: Picked,
  rows: DraftFile[],
  max: typeof DEFAULT_ATTACHMENT_LIMITS,
  imagesOnly?: boolean,
) {
  const total = rows.reduce((sum, f) => sum + f.size, 0) + picked.size;

  return imagesOnly &&
    !(
      picked.kind === "image" &&
      (/^image\/(png|jpeg|gif|webp)$/.test(picked.mimeType ?? "") || /\.(png|jpe?g|gif|webp)$/i.test(picked.name))
    )
    ? "Attach a PNG, JPEG, GIF or WebP image."
    : rows.length >= max.maxFiles
      ? `Attach up to ${max.maxFiles} files.`
      : picked.size > max.maxFileBytes
        ? `Files can be up to ${fileSize(max.maxFileBytes)}.`
        : total > max.maxMessageBytes
          ? `A message can carry up to ${fileSize(max.maxMessageBytes)}.`
          : undefined;
}

function replaceFiles(rows: DraftFile[], next: DraftFile[], locked = false) {
  if (locked) throw new Error("Retry the pending message before restoring a draft.");

  if (rows.some((file) => !file.attachment) || next.some((file) => !file.attachment || file.error))
    throw new Error("Wait for uploads, or remove the files that could not be attached.");
  removeFiles(rows);

  return next.map((file) => ({ ...file, previewUri: undefined, temporary: false }));
}

export function removeFiles(rows: DraftFile[], key?: string) {
  for (const file of rows) if (key === undefined || file.key === key) discardPreview(file);

  return key === undefined ? [] : rows.filter((file) => file.key !== key);
}

export function attachmentBlocker(files: DraftFile[]) {
  if (files.some((f) => !f.attachment && !f.error)) return "Uploading files…";

  return files.some((f) => f.error) ? "Remove the files that could not be attached." : undefined;
}

function preparedFile(attachment: ui.Attachment, rows: DraftFile[], max: typeof DEFAULT_ATTACHMENT_LIMITS): DraftFile {
  const total = rows.reduce((sum, f) => sum + f.size, 0) + Number(attachment.sizeBytes);

  if (
    rows.length >= max.maxFiles ||
    total > max.maxMessageBytes ||
    Number(attachment.sizeBytes) > max.maxFileBytes ||
    (attachment.name.startsWith("github-pr-") && rows.filter((f) => f.name.startsWith("github-pr-")).length >= 3)
  )
    throw new Error("Remove an attachment before adding this context.");

  return {
    key: Crypto.randomUUID(),
    name: attachment.name,
    size: Number(attachment.sizeBytes),
    kind: storedAttachmentKind(attachment),
    attachment,
  };
}

async function read(picked: Picked) {
  if (!picked.uri) throw new Error("not copied");

  try {
    return await new File(picked.uri).arrayBuffer();
  } finally {
    // Native intake images remain readable by the thumbnail until remove, send or unmount.
    if (picked.kind !== "image") discard(picked);
  }
}

function discard(picked: Picked) {
  if (!picked.temporary || !picked.uri) return;

  try {
    new File(picked.uri).delete();
  } catch {
    /* Gone already; the module clears its folder on the next start. */
  }
}

function discardPreview(file: DraftFile) {
  if (!file.temporary || !file.previewUri) return;

  try {
    new File(file.previewUri).delete();
  } catch {
    /* Gone already; native intake clears stale copies on the next start. */
  }
}

function draftLimits(limits: ui.AttachmentLimits | undefined) {
  return limits?.maxFiles
    ? {
        maxFileBytes: Number(limits.maxFileBytes),
        maxMessageBytes: Number(limits.maxMessageBytes),
        maxFiles: limits.maxFiles,
      }
    : DEFAULT_ATTACHMENT_LIMITS;
}
