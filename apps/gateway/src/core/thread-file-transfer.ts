import { releaseThreadMedia, reserveThreadMedia } from "../store/thread-media-publication.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import { IMAGE_REPLY_LIMITS } from "@canopy/domain/image-replies";
import { THREAD_FILE_EXPORT_CAPABILITY, THREAD_IMAGE_REPLIES_CAPABILITY } from "@canopy/domain/release/protocol";
import { prepareAttachment, AttachmentRejected, type PreparedAttachment } from "../attachments/prepare.ts";
import {
  transferTimeoutMs,
  type ImageLease,
  type ImagePublication,
  type MessageFileTransfer,
  type ThreadFileTransfer,
} from "../store/image-publications.ts";
import type { ImageMessageSource } from "../store/image-message.ts";
import { Invalid, type CallSource, type ThreadRow } from "../store/index.ts";
import { coreState } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { receiveThreadImage } from "./image-receive.ts";
import { withMessageBatch } from "../attachments/message-batch.ts";
import type { WorkerConnection } from "../worker-link/index.ts";

interface ThreadFileRequest {
  media: "image" | "video" | "file";
  paths: readonly string[];
  hash: string;
  markdown?: ImageMessageSource | undefined;
}

/** Read selected files from pinned worker roots. The caller commits the reservation with its durable result. */
export function transferThreadFiles(
  core: GatewayCore,
  source: CallSource,
  caller: ThreadRow,
  request: ThreadFileRequest,
  commit: (transfer: ThreadFileTransfer) => Promise<JsonValue>,
) {
  return runTransfer(core, source, caller, { ...request, kind: "publication", commit });
}

export function transferMessageFiles(
  core: GatewayCore,
  source: CallSource,
  caller: ThreadRow,
  paths: readonly string[],
  hash: string,
  commit: (transfer: MessageFileTransfer) => Promise<JsonValue>,
) {
  return runTransfer(core, source, caller, { paths, hash, media: "file", kind: "message", commit });
}

type Transfer = ThreadFileRequest &
  (
    | { kind: "message"; media: "file"; commit: (transfer: MessageFileTransfer) => Promise<JsonValue> }
    | { kind: "publication"; commit: (transfer: ThreadFileTransfer) => Promise<JsonValue> }
  );

async function runTransfer(
  core: GatewayCore,
  source: CallSource,
  caller: ThreadRow,
  request: Transfer,
): Promise<JsonValue> {
  const { media, paths, markdown } = request;
  const workerId = caller.worker_id;
  const connection = workerId ? core.link.connections.get(workerId) : undefined;
  const action = media === "file" ? "transfer attachments" : `show ${media}s`;

  if (!workerId || !caller.cwd || !connection?.isOpen)
    throw new Invalid(`This computer is offline. Reconnect it to ${action}.`);

  if (!connection.hello.capabilities.includes(THREAD_IMAGE_REPLIES_CAPABILITY))
    throw new Invalid(`Update this computer to ${action} in Canopy.`);

  if (!/^[a-f0-9-]{36}$/i.test(source.turnId)) throw new Invalid("Transferring attachments requires a running turn.");
  const limits = await core.attachmentLimits;

  if (paths.length > limits.maxFiles) throw new Invalid(`Choose up to ${limits.maxFiles} attachments per message.`);

  const message = request.kind === "message";
  const fullSize = message && connection.hello.capabilities.includes(THREAD_FILE_EXPORT_CAPABILITY);
  const fileLimit = fullSize ? limits.maxFileBytes : Math.min(IMAGE_REPLY_LIMITS.fileBytes, limits.maxFileBytes);

  const input: ImagePublication = {
    source,
    ownerId: caller.owner_user_id,
    workerId,
    requestHash: request.hash,
    ...(message && { message: true }),
    count: message ? 1 : paths.length,
    maxBytes: message
      ? fileLimit
      : Math.min(media === "video" ? fileLimit : IMAGE_REPLY_LIMITS.batchBytes, limits.maxMessageBytes),
    ...(markdown && { markdown }),
  };

  const actions = core[coreState].actions;
  const waitingUntil = Date.now() + transferTimeoutMs(input) + 10_000;
  let lease: ImageLease;

  for (;;) {
    const reserved = await actions.run(reserveThreadMedia(input));

    if (reserved.result !== undefined) return reserved.result;

    if (reserved.lease) {
      lease = reserved.lease;
      break;
    }

    if (Date.now() >= waitingUntil) throw new Invalid("Attachments are still being prepared. Try again.");
    await Bun.sleep(250);
  }

  try {
    const roots = [caller.cwd];
    const windows = /^(win32|windows)$/.test(connection.hello.host?.os ?? "");

    const allowLocalTemp =
      media !== "file" &&
      !markdown &&
      core.role === "desktop" &&
      windows &&
      connection.hello.capabilities.includes("desktop_bundled");

    // Only this thread's attachment directory is eligible; no other scratch or attachment roots.
    if (!markdown && media !== "file" && connection.hello.attachmentsRoot) {
      const separator = windows ? "\\" : "/";
      roots.push(`${connection.hello.attachmentsRoot}${separator}${caller.id}`);
    }

    const read = async (path: string, maxBytes: number) => {
      if (maxBytes <= 0) throw new Invalid("These attachments exceed the message size limit.");
      const file = await exportFile(connection, input, lease, { path, roots, media, allowLocalTemp, maxBytes });

      const attachment = await prepareAttachment(
        file.name,
        file.data,
        { ...limits, maxFileBytes: maxBytes },
        media === "file" ? {} : { replyKind: media },
      );

      if (media === "image" && attachment.kind !== "image")
        throw new Invalid("Choose a supported raster image. SVG files stay downloadable files.");

      return { attachment, bytes: Math.max(file.data.length, attachment.data.length) };
    };

    if (request.kind === "message") {
      return await withMessageBatch(paths.length, async (stage) => {
        const files = [];
        let remaining = limits.maxMessageBytes;

        for (const path of paths) {
          const { attachment } = await read(path, lease.budget);
          remaining -= attachment.data.length;

          if (remaining < 0) throw new Invalid("These attachments exceed the message size limit.");
          files.push(await stage(attachment));
        }

        return request.commit({ input, lease, files });
      });
    }

    const prepared: PreparedAttachment[] = [];
    let chargedBytes = 0;

    for (const path of paths) {
      const { attachment, bytes } = await read(path, Math.min(fileLimit, lease.budget - chargedBytes));
      chargedBytes += bytes;

      if (chargedBytes > lease.budget) throw new Invalid("These attachments exceed the message size limit.");
      prepared.push(attachment);
    }

    return await request.commit({ input, lease, files: prepared, chargedBytes });
  } catch (error) {
    if (error instanceof AttachmentRejected) throw new Invalid(error.message);
    throw error;
  } finally {
    await actions.run(releaseThreadMedia(source.callId, lease.token));
  }
}

interface FileExport {
  path: string;
  roots: string[];
  media: ThreadFileRequest["media"];
  allowLocalTemp: boolean;
  maxBytes: number;
}

async function exportFile(
  connection: WorkerConnection,
  input: ImagePublication,
  lease: ImageLease,
  { path, roots, media, allowLocalTemp, maxBytes }: FileExport,
) {
  const deadline = Math.min(lease.expiresAt.getTime(), Date.now() + IMAGE_REPLY_LIMITS.transferMs);
  const exportId = Bun.randomUUIDv7();

  return receiveThreadImage(
    async (operation, offset) => {
      const remaining = deadline - Date.now();

      if (remaining <= 0 && operation !== "release") throw new Invalid(`The ${media} transfer expired. Try again.`);

      const reply = await connection.sendCommand(
        {
          case: "exportThreadImage",
          value: {
            threadId: input.source.threadId,
            turnId: input.source.turnId,
            exportId,
            path,
            roots,
            operation,
            offset,
            maxBytes: BigInt(Math.max(0, maxBytes)),
            allowLocalTemp,
          },
        },
        Math.max(1, Math.min(IMAGE_REPLY_LIMITS.idleMs, remaining)),
      );

      if (!reply.ok || !reply.threadImageExport)
        throw new Invalid(reply.errorMessage || `Couldn't read this ${media}. Check its path, then try again.`);

      return reply.threadImageExport;
    },
    maxBytes,
    deadline,
    media,
  );
}
