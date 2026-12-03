import type { AttachmentKind } from "@canopy/domain";

/** An upload after `attachments/prepare.ts` sniffed, sanitized and thumbnailed it, ready to store. */
export interface PreparedAttachment {
  readonly durationMs?: number;
  readonly name: string;
  readonly mimeType: string;
  readonly kind: AttachmentKind;
  readonly data: Uint8Array;
  readonly sha256: string;
  readonly width?: number;
  readonly height?: number;
  readonly thumbnail?: { readonly data: Uint8Array; readonly sha256: string };
}
