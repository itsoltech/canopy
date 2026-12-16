import { create, isMessage, type DescMethod, type Message } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, ui, type Mention } from "@canopy/contracts";
import { ATTACHMENT_PREVIEW_BYTES } from "@canopy/domain/attachment-preview";
import { Code, ConnectError } from "@connectrpc/connect";
import type { LinkedComputers } from "../computers/index.ts";
import { INLINE_ATTACHMENTS, qualifyId, splitId } from "@canopy/domain/computers";
import { requiresQueuedPromptEdit } from "@canopy/domain/queue";
import { Match } from "effect";
import { QUESTION_ATTACHMENTS, QUEUED_PROMPT_EDIT } from "../computers/capabilities.ts";
import { linkedMessage, methodNamed } from "../computers/remote.ts";
import type { GatewayCore } from "../core/core.ts";
import { toConnectError } from "./ui-errors.ts";
import { single } from "./routed-context.ts";

/** Older homes ignore preview, returning the whole file; keep the public read bounded on this side too. */
export async function* remoteAttachment(
  computers: LinkedComputers,
  node: string,
  method: DescMethod,
  request: ui.GetAttachmentRequest,
  signal: AbortSignal,
) {
  const read = (input: ui.GetAttachmentRequest) =>
    single<ui.GetAttachmentResponse>(computers.remote(node, method, input, signal));

  let response: ui.GetAttachmentResponse;

  try {
    response = await read(request);
  } catch (cause) {
    // A stale thumbnail flag is safe to fall back from. Ownership, policy and availability errors must survive.
    if (
      !request.thumbnail ||
      !(cause instanceof ConnectError) ||
      ![Code.InvalidArgument, Code.FailedPrecondition].includes(cause.code) ||
      cause.rawMessage !== "this attachment has no thumbnail"
    )
      throw cause;
    response = await read(create(ui.GetAttachmentRequestSchema, { ...request, thumbnail: false, preview: false }));
  }

  if (request.preview && !request.thumbnail) {
    const data = response.data.subarray(0, ATTACHMENT_PREVIEW_BYTES);
    response.truncated ||= data.length < response.data.length;
    response.data = data;
  }

  yield response;
}

/**
 * The browser uploads to this gateway; a message for another computer's thread brings its files along. The files'
 * badges in the text (ATTACHMENT mentions) follow their new ids; a home without INLINE_ATTACHMENTS gets the text
 * without them (the placeholders stay as plain text).
 */
export async function carryAttachments(
  core: GatewayCore,
  nodeId: string,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
) {
  if (method.name === "SwitchThreadProvider") {
    const nested = linkedMessage(ui.SwitchThreadProviderRequestSchema, request).message;

    if (nested) await carryAttachments(core, nodeId, ui.GatewayService.method.sendMessage, nested, signal);

    return;
  }

  if (isMessage(request, ui.AnswerInteractionRequestSchema)) {
    if (!request.attachments.length) return;

    if (!core.computers?.capabilities(nodeId).includes(QUESTION_ATTACHMENTS))
      throw new ConnectError(
        "Update Canopy on the linked computer to attach files to answers.",
        Code.FailedPrecondition,
      );

    const ids = request.attachments.map((file) => file.attachmentId);
    const sent = await uploadAll(core, nodeId, ids, signal);

    for (const file of request.attachments) file.attachmentId = sent.get(file.attachmentId) ?? file.attachmentId;

    return;
  }

  if (isMessage(request, ui.EditQueuedTurnRequestSchema)) {
    if (requiresQueuedPromptEdit(request) && !core.computers?.capabilities(nodeId).includes(QUEUED_PROMPT_EDIT))
      throw new ConnectError(
        "Update Canopy on the linked computer to edit files or turn settings.",
        Code.FailedPrecondition,
      );

    if (request.attachmentIds.length === 0) return;
  }

  const field = Match.value(method.name).pipe(
    Match.when(
      (name) => name === "SendMessage" || name === "EditQueuedTurn",
      () => ({ ids: "attachmentIds", mentions: "mentions" }) as const,
    ),
    Match.when("SendBotMessage", () => ({ ids: "attachmentIds", mentions: "mentions" }) as const),
    Match.when(
      (name) => name === "CreateThread" || name === "CreateThreadWithProgress",
      () => ({ ids: "initialAttachmentIds", mentions: "initialMentions" }) as const,
    ),
    Match.orElse(() => undefined),
  );

  if (!field) return;
  // SAFETY: The method-name match above selects the corresponding repeated fields of this decoded request.
  const record = request as Message & Record<typeof field.ids, string[]> & Record<typeof field.mentions, Mention[]>;
  const sent = await uploadAll(core, nodeId, record[field.ids], signal);
  record[field.ids] = record[field.ids].map((id) => sent.get(id) ?? id);

  const inline =
    method.name === "SendBotMessage" || (core.computers?.capabilities(nodeId).includes(INLINE_ATTACHMENTS) ?? false);

  record[field.mentions] = record[field.mentions].flatMap((m) =>
    m.kind !== MentionKind.ATTACHMENT
      ? [m]
      : inline
        ? [create(MentionSchema, { ...m, name: sent.get(m.name) ?? m.name })]
        : [],
  );
}

/** Each file not yet on the home goes there; the map gives its id there (qualified with the home's node). */
async function uploadAll(
  core: GatewayCore,
  nodeId: string,
  ids: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const upload = methodNamed("UploadAttachment")!;

  const pairs = await Promise.all(
    ids.map(async (id): Promise<[string, string]> => {
      if (splitId(id).node) return [id, id];
      let file: ui.GetAttachmentResponse;

      try {
        file = await core.getAttachment(id, false);
      } catch (error) {
        throw toConnectError(error);
      }

      const sent = await single<ui.UploadAttachmentResponse>(
        core.computers!.remote(
          nodeId,
          upload,
          create(ui.UploadAttachmentRequestSchema, { name: file.attachment?.name ?? "file", data: file.data }),
          signal,
        ),
      );

      return [id, qualifyId(sent.attachment?.id ?? "", nodeId)];
    }),
  );

  return new Map(pairs);
}
