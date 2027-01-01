import { error, json } from "@sveltejs/kit";
import { create } from "@bufbuild/protobuf";
import { requiresQueuedPromptEdit } from "@canopy/domain/queue";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import { PermissionMode, ui } from "@canopy/contracts";
import { mentionsFromWire } from "#lib/features/mentions/wire.ts";
import { EntityId, readBody } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { decode, encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const Body = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("edit"),
    text: Schema.String.check(Schema.isMaxLength(100_000)),
    playfulMode: Schema.optionalKey(Schema.Boolean),
    expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    // Mentions in the new text (protobuf JSON Mention; the gateway checks them).
    mentions: Schema.optionalKey(Schema.Array(Schema.Json).check(Schema.isMaxLength(150))),
    // The mentions are the editor's whole set (positions), not a plain-text edit.
    mentionsComplete: Schema.optionalKey(Schema.Boolean),
    quotes: Schema.optionalKey(Schema.Array(Schema.Json).check(Schema.isMaxLength(20))),
    quotesComplete: Schema.optionalKey(Schema.Boolean),
    attachmentIds: Schema.optionalKey(Schema.Array(EntityId).check(Schema.isMaxLength(100))),
    attachmentsComplete: Schema.optionalKey(Schema.Boolean),
    model: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    effort: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
    serviceTier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
    permissionMode: Schema.optionalKey(Schema.Enum(PermissionMode)),
  }),
  // delete: out of the queue; restore: its undo; steer: into the running turn now.
  Schema.Struct({ action: Schema.Literals(["delete", "restore", "steer"]) }),
]);

/** One queued message (docs/ui-api.md, "Kolejka"): edit, delete, restore or steer it. */
export const POST: RequestHandler = async ({ request, params }) => {
  const body = await readBody(request, Body);
  const turnId = params.turnId;

  switch (body.action) {
    case "edit": {
      let mentions;

      try {
        mentions = mentionsFromWire(body.mentions);
      } catch (cause) {
        error(400, cause instanceof Error ? cause.message : "invalid mentions");
      }

      const { text, expectedRevision, mentionsComplete = false, quotesComplete = false } = body;
      const quotes = (body.quotes ?? []).map((quote) => decode(ui.QuoteSchema, quote));

      const edit = create(ui.EditQueuedTurnRequestSchema, {
        turnId,
        text,
        playfulMode: body.playfulMode ?? false,
        expectedRevision,
        mentions,
        mentionsComplete,
        quotes,
        quotesComplete,
        attachmentsComplete: body.attachmentsComplete ?? false,
        attachmentIds: [...(body.attachmentIds ?? [])],
        ...(body.model !== undefined && { model: body.model }),
        ...(body.effort !== undefined && { effort: body.effort }),
        ...(body.serviceTier !== undefined && { serviceTier: body.serviceTier }),
        ...(body.permissionMode !== undefined && { permissionMode: body.permissionMode }),
      });

      const result = await call(async (api) => {
        if (requiresQueuedPromptEdit(edit) && !(await api.getClientCapabilities({})).queuedPromptEdit)
          throw new ConnectError(
            "Update Canopy on your gateway to edit files or turn settings.",
            Code.FailedPrecondition,
          );

        return api.editQueuedTurn(edit);
      });

      return json(encode(ui.EditQueuedTurnResponseSchema, result));
    }

    case "delete":
      return json(encode(ui.DeleteQueuedTurnResponseSchema, await call((api) => api.deleteQueuedTurn({ turnId }))));
    case "restore":
      return json(encode(ui.RestoreQueuedTurnResponseSchema, await call((api) => api.restoreQueuedTurn({ turnId }))));
    case "steer":
      return json(encode(ui.SteerQueuedTurnResponseSchema, await call((api) => api.steerQueuedTurn({ turnId }))));
  }
};
