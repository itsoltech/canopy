import { clone, create } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, type ui } from "@canopy/contracts";
import { inlineLegacyQuotes, mentionPlaceholder } from "@canopy/domain";
import type { DraftFile } from "#lib/features/attachments/draft.svelte.ts";
import { draftOf } from "#lib/features/quotes/quote.ts";
import type { ComposerSnapshot } from "#lib/features/drafts/state.svelte.ts";

/** Rebuild editable tokens, including attachments and citations saved before inline placement. */
export function composerTurnContent(
  turn: Pick<ui.Turn, "quotes" | "mentions" | "attachments">,
  message: string,
): ComposerSnapshot {
  const restored = inlineLegacyQuotes({ text: message, quotes: turn.quotes.map(draftOf) });
  let text = restored.text;
  const mentions = turn.mentions.map((mention) => clone(MentionSchema, mention));
  const files: DraftFile[] = [];

  for (const attachment of turn.attachments) {
    // Already-sent files remain editable if today's upload limits are lower; Send validates them again.
    const file: DraftFile = {
      key: crypto.randomUUID(),
      name: attachment.name,
      size: Number(attachment.sizeBytes),
      image: attachment.mimeType.startsWith("image/"),
      video: attachment.kind === "video",
      localUrl: undefined,
      status: "ready",
      progress: 1,
      error: undefined,
      attachment,
    };

    files.push(file);

    const placed = mentions.filter(
      (mention) => mention.kind === MentionKind.ATTACHMENT && mention.name === attachment.id,
    );

    for (const mention of placed) mention.name = file.key;

    if (placed.length) continue;

    if (text && !/\s$/.test(text)) text += " ";

    const mention = create(MentionSchema, {
      kind: MentionKind.ATTACHMENT,
      name: file.key,
      label: attachment.name,
      start: text.length,
    });

    text += mentionPlaceholder(mention);
    mention.end = text.length;
    mentions.push(mention);
    text += " ";
  }

  return { text, mentions, files, quotes: restored.quotes };
}
