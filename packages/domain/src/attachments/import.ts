/** Bounds apply to both source files and payloads, in addition to the owner's current attachment limits. */
export const IMPORT_ATTACHMENT_LIMITS = { files: 100, turnBytes: 10 * 1024 ** 2, textBytes: 1024 ** 2 } as const;

export const IMPORT_TEXT_TYPES: ReadonlySet<string> = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
]);

/** Content sniffing samples the first 64 KiB. Only complete, NUL-free UTF-8 files can be imported as masked text. */
export function importAttachmentText(data: Uint8Array): string | undefined {
  if (data.length > IMPORT_ATTACHMENT_LIMITS.textBytes || data.includes(0)) return undefined;

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}
