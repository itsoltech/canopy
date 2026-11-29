import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema } from "@canopy/contracts";
import { isJsonArray, isJsonObject, isString, parseJson, type JsonObject, type JsonValue } from "@canopy/domain/json";
import { REMOTE_DEVICE_NETWORK_HINT, REMOTE_DEVICE_RESULT_CONTEXT_BYTES } from "@canopy/domain/remote-device-tools";
import type { DeviceHost } from "./catalog.ts";
import { DeviceRefusal } from "./errors.ts";

const maxNativeBytes = 6 * 1024 * 1024;

function locatedContent(content: readonly JsonValue[], executionContext: JsonObject) {
  const extra = JSON.stringify({ executionContext });
  const firstText = content.findIndex((block) => isJsonObject(block) && block["type"] === "text");
  const block = content[firstText];

  if (isJsonObject(block) && isString(block["text"])) {
    const text = block["text"];
    const object = text.trimStart().startsWith("{") ? parseJson(text) : undefined;

    if (isJsonObject(object) && !Object.hasOwn(object, "executionContext")) {
      // Append to the validated object without round-tripping native values such as high-precision numbers.
      const end = text.lastIndexOf("}");
      const fields = Object.keys(object).length ? "," : "";
      const located = text.slice(0, end) + fields + extra.slice(1, -1) + text.slice(end);

      return content.map((original, index) => (index === firstText ? { ...block, text: located } : original));
    }
  }

  // Keep plain-text snapshots and their refs intact, along with any existing native executionContext field.
  return [...content, { type: "text", text: extra }];
}

/** Local results pass through unchanged. Only the broker can supply the location of a reauthorized remote lease. */
export function checkedDeviceResult(callId: string, json: string, host?: DeviceHost) {
  if (Buffer.byteLength(json) > maxNativeBytes)
    throw new DeviceRefusal("The Device result exceeded the response limit.");
  const data = parseJson(json);

  if (!isJsonObject(data) || !isJsonArray(data["content"]))
    throw new DeviceRefusal("The Device host returned an invalid MCP response.");

  let resultJson = json;

  if (host && !host.local) {
    const executionContext = {
      worker: host.name.slice(0, 200) || host.workerId,
      workerId: host.workerId,
      local: false,
      networkHint: REMOTE_DEVICE_NETWORK_HINT,
    };

    const structured = data["structuredContent"];
    resultJson = JSON.stringify({
      ...data,
      content: locatedContent(data["content"], executionContext),
      ...(isJsonObject(structured) &&
        !Object.hasOwn(structured, "executionContext") && {
          structuredContent: { ...structured, executionContext },
        }),
    });

    if (Buffer.byteLength(resultJson) > maxNativeBytes + REMOTE_DEVICE_RESULT_CONTEXT_BYTES)
      throw new DeviceRefusal("The Device result exceeded the response limit.");
  }

  return create(AgentToolResultSchema, { callId, resultJson, isError: data["isError"] === true });
}
