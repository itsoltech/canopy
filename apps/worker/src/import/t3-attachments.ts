import { createHash } from "node:crypto";
import { closeSync, fstatSync, readSync, realpathSync } from "node:fs";
import { extname, join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ImportedAttachmentSchema, type ImportedAttachment } from "@canopy/contracts";
import {
  IMPORT_ATTACHMENT_LIMITS,
  IMPORT_TEXT_TYPES,
  importAttachmentText,
  formatSize,
  safeFileName,
  sniff,
  type JsonObject,
} from "@canopy/domain";
import { decodeJson, isJsonObject, isNumber, jsonString } from "../providers/json.ts";
import { CommandError } from "../runtime/host-types.ts";
import { maskText, type Masker } from "./masking.ts";
import { openSource } from "./read.ts";

interface MessageSource {
  root: string;
  sourceThreadId: string;
  messageId: string;
  attachmentsJson: string | null;
}

const { files: MAX_FILES, turnBytes: MAX_BYTES, textBytes: TEXT_BYTES } = IMPORT_ATTACHMENT_LIMITS;

const IMAGE_EXT = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
]);

const UUID_SUFFIX = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}(?:-[a-z\d]{1,10})?$/i;

function threadSegment(id: string) {
  const segment = id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 80)
    .replace(/[-_]+$/g, "");

  return segment === "pending" ? "_pending" : segment;
}

function entries(raw: string | null) {
  if (!raw) return [];

  try {
    const value = decodeJson(JSON.parse(raw));

    return Array.isArray(value) ? value : [null];
  } catch {
    return [null];
  }
}

interface SourceEntry {
  metadata?: JsonObject;
  data?: Buffer;
  reason?: string;
}

function load(source: MessageSource, meta: JsonObject, budget: number): SourceEntry {
  const rejected = (reason: string) => ({ metadata: meta, reason });
  const name = jsonString(meta["name"]);
  const type = meta["type"];
  const mime = jsonString(meta["mimeType"]).toLowerCase();
  const id = jsonString(meta["id"]);
  const segment = threadSegment(source.sourceThreadId);
  const bytes = meta["sizeBytes"];
  const isImage = IMAGE_EXT.has(mime);

  if (!segment || !id.startsWith(segment + "-") || id.length > 128 || !UUID_SUFFIX.test(id.slice(segment.length + 1)))
    return rejected("no local attachment for this message");

  if (type !== "file" && type !== "image") return rejected("unsupported attachment type");

  if ((!isImage && !IMPORT_TEXT_TYPES.has(mime)) || (type === "image" && !isImage))
    return rejected("unsupported file type");

  if (!isNumber(bytes) || !Number.isSafeInteger(bytes) || bytes <= 0) return rejected("invalid file size");

  if (bytes > (isImage ? MAX_BYTES : TEXT_BYTES) || bytes > budget) return rejected("exceeds the import size limit");

  const ext = type === "image" ? IMAGE_EXT.get(mime)! : extname(name).toLowerCase();
  const suffix = /^\.[a-z0-9]{1,10}$/.test(ext) && ext !== ".part" ? ext : ".bin";
  const path = join(source.root, "attachments", id + suffix);

  try {
    if (realpathSync(source.root) !== source.root) return rejected("local file unavailable");
    const fd = openSource({ root: source.root, path });

    try {
      const stat = fstatSync(fd, { bigint: true });

      if (stat.nlink !== 1n) return rejected("linked files are skipped");

      if (stat.size !== BigInt(bytes)) return rejected("stored size differs from the message");
      const data = Buffer.alloc(bytes);
      let offset = 0;

      while (offset < bytes) {
        const n = readSync(fd, data, offset, bytes - offset, offset);

        if (!n) return rejected("the file changed during the read");
        offset += n;
      }

      const after = fstatSync(fd, { bigint: true });

      if (after.ctimeNs !== stat.ctimeNs || after.nlink !== 1n || realpathSync(path) !== path)
        return rejected("the file changed during the read");

      return { metadata: meta, data };
    } finally {
      closeSync(fd);
    }
  } catch {
    return rejected("local file missing or unsafe to read");
  }
}

function inspect(source: MessageSource, visit?: (entry: SourceEntry) => void) {
  const list = entries(source.attachmentsJson);

  if (!list.length) return { digest: "", bytes: 0 };
  const hash = createHash("sha256").update(source.attachmentsJson ?? "");
  let bytes = 0;

  for (const meta of list.slice(0, MAX_FILES)) {
    const entry = isJsonObject(meta)
      ? load(source, meta, MAX_BYTES - bytes)
      : { reason: "invalid attachment metadata" };

    hash.update(JSON.stringify([entry.reason, entry.data?.length]));

    if (entry.data) {
      hash.update(entry.data);
      bytes += entry.data.length;
    }

    visit?.(entry);
  }

  if (list.length > MAX_FILES) visit?.({ reason: "more attachments than this message can import" });

  return { digest: hash.digest("hex"), bytes };
}

export function inspectT3Attachments(source: MessageSource) {
  return inspect(source);
}

export function readT3Attachments(
  source: MessageSource,
  expectedDigest: string,
  masker: Masker,
  assistantItemId: string,
  remainingBytes = MAX_BYTES,
  remainingFiles: number = MAX_FILES,
) {
  const files: ImportedAttachment[] = [];
  const notes: string[] = [];
  const itemId = maskText(assistantItemId, masker);

  const { digest } = inspect(source, ({ metadata, data, reason }): void => {
    const masked = maskText(jsonString(metadata?.["name"]), masker);
    const name = maskText(safeFileName(masked.includes("://") ? "attachment" : masked), masker);
    const rawMime = jsonString(metadata?.["mimeType"]).toLowerCase();
    const mime = maskText(rawMime, masker);
    const sourceSize = metadata?.["sizeBytes"];

    const details = [
      /^[a-z0-9.+-]{1,30}\/[a-z0-9.+-]{1,50}$/.test(mime) ? mime : "",
      isNumber(sourceSize) && Number.isSafeInteger(sourceSize) && sourceSize >= 0 ? formatSize(sourceSize) : "",
    ].filter(Boolean);

    const omit = (why: string) => {
      notes.push(`Attachment ${name}${details.length ? ` (${details.join(", ")})` : ""} skipped: ${why}.`);
    };

    if (!data) return omit(reason ?? "unavailable");

    if (files.length >= remainingFiles) return omit("exceeds the import file count limit");

    if (Buffer.byteLength(itemId) > 1024) return omit("the source message identifier exceeds the import limit");
    const detected = sniff(data, name);
    let output: Uint8Array = data;

    // The command handler decodes raster images before transmission. Other files must be safe to mask as text.
    if (detected.kind !== "image" || detected.mimeType !== rawMime) {
      if (!detected.text || !IMPORT_TEXT_TYPES.has(rawMime) || !IMPORT_TEXT_TYPES.has(detected.mimeType))
        return omit("file content does not match a supported type");

      if (assistantItemId) return omit("only images can be attached to a saved assistant message");
      const text = importAttachmentText(data);

      if (text === undefined) return omit("invalid UTF-8 text");
      output = Buffer.from(maskText(text, masker));

      if (output.length > TEXT_BYTES) return omit("masked text exceeds the import size limit");
    }

    if (output.length > remainingBytes) return omit("exceeds the import size limit");
    remainingBytes -= output.length;
    files.push(
      create(ImportedAttachmentSchema, {
        name,
        itemId,
        mimeType: detected.mimeType,
        data: output,
        sourceSize: data.length,
      }),
    );
  });

  if (digest !== expectedDigest)
    throw new CommandError("IMPORT_SOURCE_CHANGED", "the source changed since the scan; scan again", false);

  return { files, notes };
}
