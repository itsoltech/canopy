import { isNumber, isString, type JsonValue } from "@canopy/domain/json";
import { fitsUtf8, INPUT_BYTES, JSON_DEPTH, JSON_NODES } from "./protocol.ts";

type Data = JsonValue | object;

function isObject<T>(value: T): value is T & object {
  return value !== null && typeof value === "object";
}

export class PluginInputError extends Error {
  constructor() {
    super("Plugin input must be bounded JSON data.");
  }
}

// Bound the walk before stringifying anything from a caller. Read plain data without invoking toJSON or getters.
// oxlint-disable-next-line anti-slop/no-object-parameters -- The public runtime accepts object inputs and validates their data here.
export function serializeInput(input: object): string {
  let json = "";
  let nodes = 0;

  function append(text: string) {
    if (json.length + text.length > INPUT_BYTES) throw new PluginInputError();
    json += text;
  }

  function appendString(text: string) {
    if (text.length > INPUT_BYTES) throw new PluginInputError();
    append(JSON.stringify(text));
  }

  // oxlint-disable-next-line anti-slop/no-object-parameters -- This walk validates untyped properties from the call boundary.
  function appendProperty(parent: object, key: string, depth: number) {
    const property = Object.getOwnPropertyDescriptor(parent, key);

    if (!property || !Object.hasOwn(property, "value")) throw new PluginInputError();
    appendValue(property.value, depth);
  }

  // oxlint-disable-next-line anti-slop/no-object-parameters -- This walk validates untyped properties from the call boundary.
  function appendValue(value: Data, depth: number) {
    if (++nodes > JSON_NODES || depth > JSON_DEPTH) throw new PluginInputError();

    if (isString(value)) {
      appendString(value);

      return;
    }

    if (value === null || value === true || value === false || (isNumber(value) && Number.isFinite(value))) {
      append(JSON.stringify(value));

      return;
    }

    if (!isObject(value)) throw new PluginInputError();

    if (Array.isArray(value)) {
      const { length } = value;

      if (length > JSON_NODES - nodes) throw new PluginInputError();
      append("[");

      for (let index = 0; index < length; index++) {
        if (index > 0) append(",");
        appendProperty(value, String(index), depth + 1);
      }

      append("]");

      return;
    }

    const prototype: object | null = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) throw new PluginInputError();
    const keys = Object.keys(value);

    if (keys.length > JSON_NODES - nodes) throw new PluginInputError();
    append("{");

    for (const [index, key] of keys.entries()) {
      if (index > 0) append(",");
      appendString(key);
      append(":");
      appendProperty(value, key, depth + 1);
    }

    append("}");
  }

  if (!isObject(input)) throw new PluginInputError();
  appendValue(input, 0);

  if (!fitsUtf8(json, INPUT_BYTES)) throw new PluginInputError();

  return json;
}
