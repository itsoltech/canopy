import { MentionKind, type InputAttachment, type UserInput } from "@canopy/contracts";
import type { v2 } from "@canopy/codex-protocol";
import { inlineAudioMime, interleaveMedia, isInlineImage, placedIds } from "../../attachments/inline.ts";

/** Image files a model can look at when mentioned (Codex localImage). */
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i;

// Codex derives localAudio's MIME from the path and drops unsupported extensions.
const AUDIO_FILE = /\.(wav|mp3|m4a|ogg|webm)$/i;

interface InputCapabilities {
  readonly audioInput?: boolean;
  readonly originalImage?: boolean;
}

/**
 * Codex turn input from the platform's (docs/codex-adapter.md, "Wzmianki"): the text with a text_element per mention
 * (UTF-8 byte range and its placeholder, as the Codex composer records them), then native items:
 * - skill -> { type: "skill", name, path } (Codex injects the SKILL.md),
 * - plugin or app -> { type: "mention", name, path } (path plugin://… or app://…),
 * - an image file -> { type: "localImage", path } (the model sees it); other files stay "@path" in the text,
 *   relative to the thread's folder, like the Codex composer inserts them.
 * Commands and threads have no Codex item (the gateway already added the thread note to the text).
 * Files the user placed in the text (docs/protocol.md, "Załączniki w tekście"): the text splits after each placed
 * media marker. Short audio without a marker follows the text.
 */
export function codexUserInput(
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  capabilities: InputCapabilities = {},
): v2.UserInput[] {
  const { text, mentions } = input;
  const encoder = new TextEncoder();

  const image = (path: string): v2.UserInput => ({
    type: "localImage",
    path,
    ...(capabilities.originalImage && { detail: "original" }),
  });

  const audio = (a: InputAttachment) => capabilities.audioInput && AUDIO_FILE.test(a.path) && inlineAudioMime(a);

  const parts = interleaveMedia(input, (a) => {
    if (isInlineImage(a)) return "image";

    return audio(a) ? "audio" : undefined;
  });

  const items: v2.UserInput[] = parts.map((part) => {
    if (part.type !== "text")
      return part.type === "image" ? image(part.attachment.path) : { type: "localAudio", path: part.attachment.path };
    const end = part.offset + part.text.length;
    const bytes = (at: number) => encoder.encode(text.slice(part.offset, at)).length;

    return {
      type: "text",
      text: part.text,
      text_elements: mentions
        .filter((m) => m.end > m.start && m.start >= part.offset && m.end <= end)
        .map((m) => ({
          byteRange: { start: bytes(m.start), end: bytes(m.end) },
          placeholder: text.slice(m.start, m.end),
        })),
    };
  });

  const seen = new Set<string>();

  for (const m of mentions) {
    const key = `${m.kind}:${m.path || m.name}`;

    if (seen.has(key)) continue;
    seen.add(key);

    if (m.kind === MentionKind.SKILL && m.path) items.push({ type: "skill", name: m.name, path: m.path });
    else if (m.kind === MentionKind.PLUGIN && m.path) items.push({ type: "mention", name: m.name, path: m.path });
    else if (m.kind === MentionKind.FILE && !m.isDir && m.path && IMAGE_FILE.test(m.path)) items.push(image(m.path));
  }

  if (capabilities.audioInput) {
    const placed = placedIds(mentions, text.length);

    for (const attachment of input.attachments) {
      if (!placed.has(attachment.attachmentId) && audio(attachment))
        items.push({ type: "localAudio", path: attachment.path });
    }
  }

  return items;
}
