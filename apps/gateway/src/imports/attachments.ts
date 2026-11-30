import { create } from "@bufbuild/protobuf";
import {
  GalleryImageSchema,
  ItemStatus,
  ThreadEventSchema,
  type GalleryImage,
  type ImportedTurn,
  type ImportPage,
  type ThreadEvent,
} from "@canopy/contracts";
import {
  IMPORT_ATTACHMENT_LIMITS,
  IMPORT_TEXT_TYPES,
  importAttachmentText,
  INLINE_IMAGE_TYPES,
  safeFileName,
  sniff,
  type AttachmentLimits,
} from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { prepareAttachment, type PreparedAttachment } from "../attachments/prepare.ts";
import { insertAttachment, type StoredAttachment } from "../store/attachments.ts";

interface ImportedFile {
  itemId: string;
  file: PreparedAttachment;
}

function assistantItem(event: ThreadEvent) {
  const item = event.body.case === "itemCompleted" ? event.body.value.item : undefined;

  return item?.content.case === "agentMessage" ? item : undefined;
}

function skipFile(turn: ImportedTurn, name: string, itemId: string, reason: string, warnings: string[]) {
  const note = `Attachment ${name} skipped: ${reason}.`;

  if (!itemId) {
    turn.prompt = [turn.prompt, note].filter(Boolean).join("\n\n");

    return;
  }

  const item = turn.events.map(assistantItem).find((candidate) => candidate?.itemId === itemId);

  if (item?.content.case === "agentMessage")
    item.content.value.text = [item.content.value.text, note].filter(Boolean).join("\n\n");
  else warnings.push(note);
}

/** Apply the owner's current attachment policy before opening the page transaction. Content determines the accepted
 * type. The source's size, the size on the wire and the normalized size all count toward the limits. */
export async function prepareImportFiles(page: ImportPage, limits: AttachmentLimits) {
  const result = new Map<string, ImportedFile[]>();

  for (const turn of page.turns) {
    const accepted: ImportedFile[] = [];
    const totals = new Map<string, { bytes: number; count: number }>();

    for (const input of turn.attachments) {
      const name = safeFileName(input.name);
      const itemId = input.itemId;
      const omit = (reason: string) => skipFile(turn, name, itemId, reason, page.warnings);
      const charged = Math.max(input.sourceSize, input.data.length);
      const message = totals.get(itemId) ?? { bytes: 0, count: 0 };

      const limit = Math.min(
        limits.maxFileBytes,
        limits.maxMessageBytes - message.bytes,
        IMPORT_ATTACHMENT_LIMITS.turnBytes,
      );

      if (itemId && !turn.events.some((event) => assistantItem(event)?.itemId === itemId)) {
        omit("its message exceeded the import limit");
        continue;
      }

      if (input.omission || !input.data.length) {
        omit("the file could not be decoded within the import limits");
        continue;
      }

      if (charged > limit || message.count >= limits.maxFiles) {
        omit("exceeds the attachment limits for this message");
        continue;
      }

      const detected = sniff(input.data, name);
      const image = INLINE_IMAGE_TYPES.has(detected.mimeType);

      if (
        detected.mimeType !== input.mimeType ||
        (!image &&
          (itemId ||
            !detected.text ||
            !IMPORT_TEXT_TYPES.has(detected.mimeType) ||
            importAttachmentText(input.data) === undefined))
      ) {
        omit("unsupported file content");
        continue;
      }

      try {
        const file = await prepareAttachment(
          name,
          input.data,
          { ...limits, maxFileBytes: limit },
          image ? { replyKind: "image" } : {},
        );

        if (file.data.length > limit || (image && file.kind !== "image")) {
          omit("the file could not be decoded within the attachment limits");
          continue;
        }

        totals.set(itemId, { bytes: message.bytes + Math.max(file.data.length, charged), count: message.count + 1 });
        accepted.push({ itemId, file });
      } catch {
        omit("the file could not be decoded within the attachment limits");
      }
    }

    if (accepted.length) result.set(turn.turnId, accepted);
  }

  return result;
}

export type ImportedFiles = Awaited<ReturnType<typeof prepareImportFiles>>;

export function bindImportFiles(
  sql: SqlClient.SqlClient,
  turn: ImportedTurn,
  threadId: string,
  ownerUserId: string,
  files: readonly ImportedFile[],
) {
  return Effect.gen(function* () {
    const promptFiles: StoredAttachment[] = [];
    const galleries = new Map<string, GalleryImage[]>();

    for (const { itemId, file } of files) {
      const row = yield* insertAttachment(sql, { ...file, ownerUserId }, { threadId, turnId: turn.turnId });

      const stored = {
        id: row.id,
        name: file.name,
        mimeType: file.mimeType,
        kind: file.kind,
        sizeBytes: file.data.length,
        ...(file.width && { width: file.width }),
        ...(file.height && { height: file.height }),
        sha256: file.sha256,
        hasThumbnail: !!file.thumbnail,
      };

      if (!itemId) {
        // A historical upload has no local Canopy file until a worker materializes one.
        promptFiles.push({ ...stored, path: "" });
        continue;
      }

      const images = galleries.get(itemId) ?? [];
      images.push(
        create(GalleryImageSchema, {
          attachmentId: row.id,
          name: file.name,
          alt: file.name,
          mimeType: file.mimeType,
          sizeBytes: BigInt(file.data.length),
          width: file.width ?? 0,
          height: file.height ?? 0,
          hasThumbnail: !!file.thumbnail,
        }),
      );
      galleries.set(itemId, images);
    }

    const events = turn.events.flatMap((event) => {
      const item = assistantItem(event);
      const images = item && galleries.get(item.itemId);

      if (!images) return [event];
      const id = Bun.randomUUIDv7();

      return [
        event,
        create(ThreadEventSchema, {
          eventId: id,
          threadId,
          turnId: turn.turnId,
          ...(event.occurredAt && { occurredAt: event.occurredAt }),
          body: {
            case: "itemCompleted",
            value: {
              item: {
                itemId: `gallery-${id}`,
                status: ItemStatus.COMPLETED,
                content: { case: "imageGallery", value: { images } },
              },
            },
          },
        }),
      ];
    });

    yield* sql`UPDATE turns SET input = ${JSON.stringify({ text: turn.prompt, attachments: promptFiles })}::jsonb,
               last_seq=first_seq + ${events.length} - 1
               WHERE id=${turn.turnId}::uuid AND thread_id=${threadId}::uuid`;

    return events;
  });
}
