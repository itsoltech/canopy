import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { HARNESSES, harnessOf } from "@canopy/domain/harnesses";
import { Schema } from "effect";

/** Journal corrections can arrive after private input and the command acknowledgement have been pruned. */
export const prunedBotUsage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      provider: Schema.Literals(HARNESSES),
      model: Schema.String,
      requestedServiceTier: Schema.String,
    }),
  ),
);

export function botCommandUsage(payload: Uint8Array) {
  const { kind } = fromBinary(CommandSchema, payload);

  if (kind.case !== "runBotTurn") return;
  const provider = harnessOf(kind.value.provider);

  return provider && { provider, model: kind.value.model, requestedServiceTier: kind.value.serviceTier };
}
