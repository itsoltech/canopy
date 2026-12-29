import { json } from "@sveltejs/kit";
import { Schema } from "effect";
import { create } from "@bufbuild/protobuf";
import { AdvisorConfigSchema, PermissionMode, Provider, ui } from "@canopy/contracts";
import { readBody } from "#lib/server/body.ts";
import { call } from "#lib/server/gateway.ts";
import { encode } from "#lib/shared/wire.ts";
import type { RequestHandler } from "./$types";

// Missing = unchanged, "" = the profile's default.
const Body = Schema.Struct({
  model: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  effort: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  serviceTier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  detachedFromSource: Schema.optionalKey(Schema.Boolean),
  autoArchiveOnMerge: Schema.optionalKey(Schema.Boolean),
  resetAutoArchiveOnMerge: Schema.optionalKey(Schema.Boolean),
  // Enum key; missing = unchanged.
  permissionMode: Schema.optionalKey(Schema.Literals(["ASK", "ACCEPT_EDITS", "READ_ONLY", "FULL_AUTO", "FULL_ACCESS"])),
  sandboxProfileId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(36))),
  // Missing = unchanged; an empty model turns the advisor off (protobuf JSON of AdvisorConfig).
  advisor: Schema.optionalKey(
    Schema.Struct({
      provider: Schema.optionalKey(Schema.Literals(["PROVIDER_CLAUDE", "PROVIDER_CODEX", "PROVIDER_GROK"])),
      providerProfileId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
      model: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
      effort: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
      automaticReview: Schema.optionalKey(Schema.Boolean),
      reviewFinalAnswer: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

const providers = { PROVIDER_CLAUDE: Provider.CLAUDE, PROVIDER_CODEX: Provider.CODEX, PROVIDER_GROK: Provider.GROK };

/** The thread's default model, effort and permission mode (UpdateThread), for turns without a per-message choice. */
export const POST: RequestHandler = async ({ request, params }) => {
  const { permissionMode, advisor, ...body } = await readBody(request, Body);

  const change = {
    ...body,
    ...(permissionMode && { permissionMode: PermissionMode[permissionMode] }),
    ...(advisor && {
      advisor: create(AdvisorConfigSchema, {
        ...advisor,
        provider: advisor.provider ? providers[advisor.provider] : Provider.UNSPECIFIED,
      }),
    }),
  };

  return json(
    encode(
      ui.UpdateThreadResponseSchema,
      await call((api) => api.updateThread({ threadId: params.threadId, ...change })),
    ),
  );
};
