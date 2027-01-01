import { MentionKind, type InputAttachment, type Mention, type UserInput } from "@canopy/contracts";
import { attachmentAudioType } from "@canopy/domain/attachment-preview";

/**
 * A message with files placed in its text (docs/protocol.md, "Załączniki w tekście"): ATTACHMENT mentions cover
 * the markers "[Attachment N: name]" the gateway wrote, `name` = the attachment's id. A harness that takes ordered
 * mixed content gets the text split after each placed media marker, the media right there; other files stay
 * markers (the platform note lists each one's path under the same number).
 */

export type InlinePart<T extends "image" | "audio" = "image"> =
  | {
      readonly type: "text";
      readonly text: string;
      /** Where the part starts in the whole text (UTF-16), for ranges inside it. */
      readonly offset: number;
    }
  | { readonly type: T; readonly attachment: InputAttachment };

/** Images a model sees inline: what the gateway keeps as images (uploads are PNG, JPEG, WebP or GIF). */
export const isInlineImage = (a: InputAttachment) =>
  a.kind === "image" && /^image\/(png|jpeg|webp|gif)$/.test(a.mimeType);

/** Bound automatically embedded recordings. Longer files remain available by path. */
export function inlineAudioMime(
  attachment: Pick<InputAttachment, "kind" | "sizeBytes" | "name" | "mimeType">,
): string | undefined {
  if (attachment.kind !== "file" || attachment.sizeBytes <= 0n || attachment.sizeBytes > 2n * 1024n ** 2n)
    return undefined;
  const mime = attachmentAudioType(attachment);

  return mime && /^audio\/(wav|mpeg|mp4|ogg|webm)$/.test(mime) ? mime : undefined;
}

/**
 * The input's text and its placed images in the user's order. `inline` picks the files that go as content (the
 * harness's image support); without any, one text part (the input as it always went).
 */
export function interleave(
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  inline: (attachment: InputAttachment) => boolean = isInlineImage,
): InlinePart[] {
  return interleaveMedia(input, (a) => (inline(a) ? "image" : undefined));
}

export function interleaveMedia<T extends "image" | "audio">(
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  classify: (attachment: InputAttachment) => T | undefined,
): InlinePart<T>[] {
  const byId = new Map(input.attachments.map((a) => [a.attachmentId, a]));
  const parts: InlinePart<T>[] = [];
  let at = 0;

  for (const m of placed(input.mentions, input.text.length)) {
    const attachment = byId.get(m.name);

    if (!attachment) continue;
    const type = classify(attachment);

    if (!type) continue;

    if (m.end > at) parts.push({ type: "text", text: input.text.slice(at, m.end), offset: at });
    parts.push({ type, attachment });
    at = m.end;
  }

  if (at < input.text.length || parts.length === 0)
    parts.push({ type: "text", text: input.text.slice(at), offset: at });

  return parts;
}

/** The ids of the files placed in the text (each once), in their order. */
export function placedIds(mentions: readonly Mention[], length: number): Set<string> {
  return new Set(placed(mentions, length).map((m) => m.name));
}

function placed(mentions: readonly Mention[], length: number): Mention[] {
  return mentions
    .filter((m) => m.kind === MentionKind.ATTACHMENT && m.end > m.start && m.end <= length)
    .sort((a, b) => a.start - b.start);
}
