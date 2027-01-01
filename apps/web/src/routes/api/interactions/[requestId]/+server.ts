import { json } from "@sveltejs/kit";
import { Schema } from "effect";
import { ui } from "@canopy/contracts";
import { EntityId, readBody } from "#lib/server/body.ts";
import { ModelSelection } from "#lib/server/model-selection.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

const position = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100_000));
const attachment = Schema.Struct({ attachmentId: EntityId, questionIndex: position, start: position });

const Body = Schema.Struct({
  allow: Schema.optionalKey(Schema.Boolean),
  allowForSession: Schema.optionalKey(Schema.Boolean),
  desktopInputScope: Schema.optionalKey(Schema.Literals([ui.DesktopInputScope.TURN, ui.DesktopInputScope.THREAD])),
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(10_000))),
  answerSelection: Schema.optionalKey(ModelSelection),
  answerJson: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100_000))),
  attachments: Schema.optionalKey(Schema.Array(attachment).check(Schema.isMaxLength(100))),
  cancelled: Schema.optionalKey(Schema.Boolean),
});

export const POST: RequestHandler = async ({ request, params }) => {
  const body = await readBody(request, Body);

  const response = await call((api) =>
    api.answerInteraction({
      requestId: params.requestId,
      ...body,
      attachments: [...(body.attachments ?? [])],
    }),
  );

  return json(encode(ui.AnswerInteractionResponseSchema, response));
};
