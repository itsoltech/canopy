import { isJsonArray, isJsonObject, isNumber, isString, type JsonObject, type JsonValue } from "../json.ts";

const maxDepth = 28;
const maxContainerSize = 512;
const maxValues = 32_768;
const maxStringUnits = 128 * 1024;
const reservedKeys = new Set(["__proto__", "constructor", "prototype"]);

export function isPluginKey(value: string): boolean {
  return !reservedKeys.has(value);
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

export function freezePluginJson(value: JsonObject | readonly JsonValue[]): void {
  for (const child of Object.values<JsonValue>(value)) {
    if (isJsonObject(child) || isJsonArray(child)) freezePluginJson(child);
  }

  Object.freeze(value);
}

function isJsonScalar(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    isString(value) ||
    value === true ||
    value === false ||
    (isNumber(value) && Number.isFinite(value))
  );
}

/** JSON from the host or a serialized guest result. Bounds traversal before recursive schema decoding. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This is the structural check at the untrusted JSON boundary.
export function checkPluginJson(value: unknown): void {
  const pending: [unknown, number][] = [[value, 1]];
  let valueCount = 1;
  let stringUnits = 0;

  for (let entry = pending.pop(); entry; entry = pending.pop()) {
    const [current, depth] = entry;

    if (depth > maxDepth) throw new Error("Plugin data is too deeply nested.");

    if (isString(current)) {
      stringUnits += current.length;

      if (stringUnits > maxStringUnits) throw new Error("Plugin data contains too much text.");
    }

    if (!isObject(current)) {
      if (!isJsonScalar(current)) throw new Error("Plugin data must contain only JSON values.");
      continue;
    }

    const isArray = Array.isArray(current);
    const prototype: object | null = Object.getPrototypeOf(current);

    if (isArray ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype) {
      throw new Error("Plugin data must contain only plain JSON containers.");
    }

    const keys = Reflect.ownKeys(current);
    const size = isArray ? current.length : keys.length;
    valueCount += size;

    if (size > maxContainerSize || valueCount > maxValues) throw new Error("Plugin data is too large.");

    if (isArray && keys.length !== size + 1) throw new Error("Plugin data must contain only dense JSON arrays.");

    for (const [index, property] of keys.entries()) {
      if (isArray && index === size) {
        if (property !== "length") throw new Error("Plugin arrays must contain only indexed values.");
        continue;
      }

      if (!isString(property) || (isArray ? property !== String(index) : !isPluginKey(property))) {
        throw new Error("Plugin data has an invalid property.");
      }

      stringUnits += property.length;

      if (stringUnits > maxStringUnits) throw new Error("Plugin data contains too much text.");
      const descriptor = Object.getOwnPropertyDescriptor(current, property);

      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new Error("Plugin data must contain only JSON data properties.");
      }

      pending.push([descriptor.value, depth + 1]);
    }
  }
}
