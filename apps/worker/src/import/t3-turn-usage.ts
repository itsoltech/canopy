import { create } from "@bufbuild/protobuf";
import { UsageSchema, UsageScope } from "@canopy/contracts";
import { isNumber, objectOf, type JsonObject, type JsonValue } from "@canopy/domain/json";

function count(value: JsonValue | undefined) {
  return isNumber(value) && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
}

/** Only an explicitly complete main-agent measurement can populate Canopy's per-turn counters. T3's
 * separate thread context observation and partial or unavailable counters stay on the historical item. */
export function t3TurnUsage(provider: JsonObject) {
  const values = objectOf(provider["turnTokenUsage"]);

  if (values["usageStatus"] !== "complete" || values["usageScope"] !== "main_agent" || values["localCommand"] === true)
    return;
  const inputTokens = count(values["inputTokens"]);
  const outputTokens = count(values["outputTokens"]);

  if (inputTokens === undefined || outputTokens === undefined) return;

  return create(UsageSchema, {
    scope: UsageScope.TURN,
    inputTokens,
    outputTokens,
    cachedInputTokens: count(values["cachedInputTokens"]) ?? 0n,
    cacheWriteInputTokens: count(values["cacheCreationTokens"]) ?? 0n,
    reasoningOutputTokens: count(values["reasoningTokens"]) ?? 0n,
  });
}
