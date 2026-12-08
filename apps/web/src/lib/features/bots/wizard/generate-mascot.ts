import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { mascotGenerationTimeoutMs } from "@canopy/domain/bot-mascot";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

export async function generateBotMascot(
  selection: MessageInitShape<typeof bots.GenerateBotMascotRequestSchema>,
  signal: AbortSignal,
) {
  const schema = bots.GenerateBotMascotRequestSchema;
  const body = encode(schema, create(schema, selection));

  return decode(
    bots.GenerateBotMascotResponseSchema,
    await requestJson("POST", "/api/bots/generate-mascot", body, mascotGenerationTimeoutMs + 1000, signal),
  ).shape;
}
