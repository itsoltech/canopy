import { redactCredentials } from "@canopy/domain/failures";
import { isJsonArray, isJsonObject, isString, parseJson, type JsonValue } from "@canopy/domain/json";

export const privateFile = /thread-secrets[/\\]/i;

export function cleanHistoryText(text: string) {
  // A manual secret delivery in older transcripts can contain the worker-local lease path.
  const safe = privateFile.test(text)
    ? text.replace(/[^\s"'<>]+/g, (word) => (privateFile.test(word) ? "[private file]" : word))
    : text;

  return redactCredentials(safe);
}

const privateFields = new Set(["rawJson", "raw_json", "encrypted_content", "encryptedContent"]);
const privateBlocks = new Set(["reasoning", "thinking", "redacted_thinking"]);
const imageBlocks = new Set(["image", "input_image", "inputImage"]);
const audioBlocks = new Set(["audio", "input_audio", "inputAudio"]);

/** MCP results can wrap text alongside native thinking blocks and inline media. */
function publicValue(value: JsonValue, depth: number): JsonValue {
  if (depth > 64) return "[nested content omitted]";

  if (isJsonArray(value)) return value.map((entry) => publicValue(entry, depth + 1));

  if (!isJsonObject(value)) return value;
  const type = value["type"];

  if (isString(type) && privateBlocks.has(type)) return "[private content omitted]";

  if (isString(type) && imageBlocks.has(type)) return "[image]";

  if (isString(type) && audioBlocks.has(type)) return "[audio]";

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !privateFields.has(key) && !privateBlocks.has(key))
      .map(([key, entry]) => [key, publicValue(entry, depth + 1)]),
  );
}

export function publicToolText(text: string) {
  if (
    !/"(?:rawJson|raw_json|encrypted_content|encryptedContent|reasoning|thinking|redacted_thinking|image|input_image|inputImage|audio|input_audio|inputAudio)"/.test(
      text,
    )
  )
    return text;
  const data = parseJson(text);

  return data === undefined ? text : JSON.stringify(publicValue(data, 0));
}
