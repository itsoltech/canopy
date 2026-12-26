import { error, json } from "@sveltejs/kit";
import { Schema } from "effect";
import { Provider, PermissionMode, ui } from "@canopy/contracts";
import { mentionsFromWire } from "#lib/features/mentions/wire.ts";
import { readBody } from "#lib/server/body.ts";
import { gateway, failWith } from "#lib/server/gateway.ts";
import { gatewayFailure } from "#lib/server/gateway-errors.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const provider = Schema.Literals([Provider.CLAUDE, Provider.CODEX, Provider.GROK, Provider.ANTIGRAVITY, Provider.ACP]);
const profileId = Schema.String.check(Schema.isMaxLength(200));

const Body = Schema.Struct({
  providerSwitch: Schema.optionalKey(
    Schema.Struct({
      provider,
      providerProfileId: profileId,
      expectedProvider: provider,
      expectedProviderProfileId: profileId,
      expectedProviderThreadId: Schema.String.check(Schema.isMaxLength(4096)),
      expectedProviderBindingId: Schema.String.check(Schema.isMaxLength(200)),
      continueTurnId: Schema.String.check(Schema.isMaxLength(200)),
    }),
  ),
  draftId: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
  draftRevision: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^\d+$/))),
  // Empty only with attachments (the gateway checks).
  text: Schema.String.check(Schema.isMaxLength(100_000)),
  playfulMode: Schema.optionalKey(Schema.Boolean),
  clientRequestId: Schema.String.check(Schema.isUUID()),
  replySuggestionItemId: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  // This turn only; missing or "" = the thread's defaults.
  model: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  effort: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  serviceTier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  // This turn's permission mode (enum key); missing = the thread's default.
  permissionMode: Schema.optionalKey(Schema.Literals(["ASK", "ACCEPT_EDITS", "READ_ONLY", "FULL_AUTO", "FULL_ACCESS"])),
  // queue (default): the next turn; steer: into the running turn (queued when none runs).
  delivery: Schema.optionalKey(Schema.Literals(["queue", "steer"])),
  // Uploaded attachments (api/attachments); a message with attachments is always queued.
  attachmentIds: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isUUID())).check(Schema.isMaxLength(50))),
  // Passages of the thread the message quotes, each with an optional comment (the gateway checks the limits).
  quotes: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        text: Schema.String.check(Schema.isMaxLength(20_000)),
        comment: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
        sourceItemId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
        sourceThreadId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
        sourceKind: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
        language: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
        start: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        end: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        sourceAuthor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
        sourceTime: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
        pullRequest: Schema.optionalKey(
          Schema.Struct({
            pullRequestId: Schema.String.check(Schema.isMaxLength(200)),
            kind: Schema.String.check(Schema.isMaxLength(40)),
            resourceId: Schema.String.check(Schema.isMaxLength(200)),
            repository: Schema.String.check(Schema.isMaxLength(300)),
            number: Schema.Number,
            url: Schema.String.check(Schema.isMaxLength(2000)),
            path: Schema.String.check(Schema.isMaxLength(2000)),
            line: Schema.Number,
            diffHunk: Schema.String.check(Schema.isMaxLength(8000)),
            firstLine: Schema.Number,
          }),
        ),
      }),
    ).check(Schema.isMaxLength(20)),
  ),
  // Commands, skills, plugins, files and threads in the text (protobuf JSON Mention; the gateway checks them).
  mentions: Schema.optionalKey(Schema.Array(Schema.Json).check(Schema.isMaxLength(50))),
});

export const POST: RequestHandler = async ({ request, params }) => {
  const {
    delivery,
    providerSwitch,
    permissionMode,
    attachmentIds,
    mentions: rawMentions,
    quotes,
    ...body
  } = await readBody(request, Body);

  let mentions;

  try {
    mentions = mentionsFromWire(rawMentions);
  } catch (cause) {
    error(400, cause instanceof Error ? cause.message : "invalid mentions");
  }

  try {
    const message = {
      threadId: params.threadId,
      ...body,
      playfulMode: !body.replySuggestionItemId && !providerSwitch?.continueTurnId && body.playfulMode === true,
      draftRevision: BigInt(body.draftRevision ?? "0"),
      attachmentIds: [...(attachmentIds ?? [])],
      mentions,
      quotes: (quotes ?? []).map((quote) => ({ ...quote })),
      ...(permissionMode && { permissionMode: PermissionMode[permissionMode] }),
      delivery: delivery === "steer" ? ui.MessageDelivery.STEER : ui.MessageDelivery.QUEUE,
    };

    const options = { timeoutMs: 10_000 };

    const response = providerSwitch
      ? await gateway().switchThreadProvider({ message, ...providerSwitch }, options)
      : await gateway().sendMessage(message, options);

    return json(encode(ui.SendMessageResponseSchema, response));
  } catch (cause) {
    const failure = ConnectError.from(cause);

    // A gateway availability rejection has a known outcome; transport loss does not.
    if (failure.code === Code.Unavailable && failure.cause === undefined) error(409, gatewayFailure(cause).message);

    if (
      [Code.DeadlineExceeded, Code.Canceled, Code.Unknown].includes(failure.code) ||
      (failure.code === Code.Unavailable && failure.cause !== undefined)
    ) {
      console.warn("Message delivery awaiting confirmation", {
        clientRequestId: body.clientRequestId,
        code: failure.code,
        outcome: "unknown",
      });

      return json({ pending: true }, { status: 202 });
    }

    failWith(cause);
  }
};
