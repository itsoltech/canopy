import { ItemStatus, type Item } from "@canopy/contracts";
import { parseObject } from "../json.ts";

/** Only successful, top-level requests in the thread can direct a workspace preview. */
export function previewArgumentsOf(item: Item, tool: string): string | undefined {
  if (item.parentItemId || item.status !== ItemStatus.COMPLETED || item.content.case !== "agentBusCall")
    return undefined;
  const call = item.content.value;

  if (call.toolName !== tool || call.isError || parseObject(call.resultJson)["updated"] !== true) return undefined;

  return call.argumentsJson;
}
