import { type ImportPage, type ImportedAttachment } from "@canopy/contracts";
import { IMPORT_ATTACHMENT_LIMITS, INLINE_IMAGE_TYPES, withExtension } from "@canopy/domain";
import { MAX_ATTACHMENT_IMAGE_PIXELS } from "@canopy/domain/attachment-preview";
import sharp from "sharp";
import { Match } from "effect";

const TURN_BYTES = IMPORT_ATTACHMENT_LIMITS.turnBytes;

/** Decode only known raster formats. Re-encoding on the worker drops EXIF, comments, trailing data and secondary
 * frames before the import result can enter the worker link or either side's storage. */
async function encode(file: ImportedAttachment, budget: number): Promise<void> {
  const format = file.mimeType.slice("image/".length);
  const input = sharp(file.data, { limitInputPixels: MAX_ATTACHMENT_IMAGE_PIXELS, animated: false });
  const metadata = await input.metadata();

  if (metadata.format !== format) throw new Error("invalid image format");

  const upright = input
    .rotate()
    .resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true })
    .timeout({ seconds: 30 });

  const result = Match.value(format).pipe(
    Match.when("jpeg", () => upright.jpeg({ quality: 92 })),
    Match.when("webp", () => upright.webp({ quality: 92 })),
    Match.orElse(() => upright.png()),
  );

  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of result) {
    if (!Buffer.isBuffer(chunk) || chunk.length > budget - size) throw new Error("image exceeds import limit");
    size += chunk.length;
    chunks.push(chunk);
  }

  file.data = Buffer.concat(chunks, size);

  if (format === "gif") {
    file.mimeType = "image/png";
    file.name = withExtension(file.name, "png");
  }
}

export async function encodeImportImages(page: ImportPage, include: boolean): Promise<ImportPage> {
  // Reserve text already on the page. A compressed raster can grow when normalized.
  const textBytes = (files: ImportedAttachment[]) =>
    files.reduce((sum, file) => sum + (INLINE_IMAGE_TYPES.has(file.mimeType) ? 0 : file.data.length), 0);

  let pageBudget = 14 * 1024 ** 2 - page.turns.reduce((sum, turn) => sum + textBytes(turn.attachments), 0);

  for (const turn of page.turns) {
    if (!include && turn.attachments.length) {
      for (const file of turn.attachments) {
        const note = `Attachment ${file.name} skipped: update the gateway to import attachments.`;

        const event = turn.events.find(
          (e) => e.body.case === "itemCompleted" && e.body.value.item?.itemId === file.itemId,
        );

        const item = event?.body.case === "itemCompleted" ? event.body.value.item : undefined;

        if (item?.content.case === "agentMessage")
          item.content.value.text = [item.content.value.text, note].filter(Boolean).join("\n\n");
        else if (!file.itemId) turn.prompt = [turn.prompt, note].filter(Boolean).join("\n\n");
        else page.warnings.push(note);
      }

      turn.attachments = [];
      continue;
    }

    let budget = TURN_BYTES - textBytes(turn.attachments);

    for (const file of turn.attachments) {
      if (!INLINE_IMAGE_TYPES.has(file.mimeType)) continue;

      try {
        await encode(file, Math.min(budget, pageBudget));
        pageBudget -= file.data.length;
        budget -= file.data.length;
      } catch {
        file.data = new Uint8Array();
        file.omission = "the image could not be decoded within the import limits";
      }
    }
  }

  return page;
}
