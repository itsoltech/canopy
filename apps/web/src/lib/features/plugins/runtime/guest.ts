import { JSON_DEPTH, JSON_NODES, RESULT_BYTES } from "./protocol.ts";

const MAX_EXPORTS = 128;

// This bootstrap runs inside QuickJS before the bundle. Only its exports/module objects enter the guest global.
// The worker retains the closures and no guest code gets access to the registry or the captured intrinsics.
export const guestBootstrap = `
(() => {
  "use strict";
  const { create, defineProperty, getOwnPropertyDescriptor, getOwnPropertyNames, getPrototypeOf, hasOwn, keys } = Object;
  const objectPrototype = Object.prototype;
  const { isArray } = Array;
  const { isFinite } = Number;
  const { parse, stringify } = JSON;
  const { apply } = Reflect;
  const indexString = String;
  const exports = create(null);
  const module = create(null);
  module.exports = exports;
  defineProperty(globalThis, "exports", { value: exports });
  defineProperty(globalThis, "module", { value: module });

  const handlers = create(null);

  function register() {
    const exportProperty = getOwnPropertyDescriptor(module, "exports");
    if (!exportProperty || !hasOwn(exportProperty, "value")) throw "Invalid plugin exports";
    const bundle = exportProperty.value;
    if (bundle === null || (typeof bundle !== "object" && typeof bundle !== "function")) throw "Invalid plugin exports";
    const names = getOwnPropertyNames(bundle);
    if (names.length > ${MAX_EXPORTS}) throw "Too many plugin exports";

    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      const property = getOwnPropertyDescriptor(bundle, name);
      if (!property) continue;

      // Static CommonJS bundlers can use own getters. Resolve them once, within the start budget.
      const value = hasOwn(property, "value") ? property.value : property.get && apply(property.get, bundle, []);
      if (typeof value === "function") handlers[name] = value;
    }
  }

  function resultJson(value) {
    let json = "";
    let nodes = 0;

    function append(text) {
      if (json.length + text.length > ${RESULT_BYTES}) throw "Plugin result is too large";
      json += text;
    }

    function appendString(text) {
      if (text.length > ${RESULT_BYTES}) throw "Plugin result is too large";
      append(stringify(text));
    }

    function appendProperty(parent, key, depth) {
      const property = getOwnPropertyDescriptor(parent, key);
      if (!property || !hasOwn(property, "value")) throw "Expected a data property";
      appendValue(property.value, depth);
    }

    function appendValue(value, depth) {
      if (++nodes > ${JSON_NODES} || depth > ${JSON_DEPTH}) throw "Plugin result is too large";
      if (typeof value === "string") {
        appendString(value);
        return;
      }

      if (value === null || typeof value === "boolean" || (typeof value === "number" && isFinite(value))) {
        append(stringify(value));
        return;
      }

      if (typeof value !== "object") throw "Expected JSON data";

      if (isArray(value)) {
        const { value: length } = getOwnPropertyDescriptor(value, "length");
        if (length > ${JSON_NODES} - nodes) throw "Plugin result is too large";
        append("[");
        for (let index = 0; index < length; index++) {
          if (index > 0) append(",");
          appendProperty(value, indexString(index), depth + 1);
        }
        append("]");
        return;
      }

      const prototype = getPrototypeOf(value);
      if (prototype !== objectPrototype && prototype !== null) throw "Expected a plain object";
      const names = keys(value);
      if (names.length > ${JSON_NODES} - nodes) throw "Plugin result is too large";
      append("{");

      for (let index = 0; index < names.length; index++) {
        if (index > 0) append(",");
        const key = names[index];
        appendString(key);
        append(":");
        appendProperty(value, key, depth + 1);
      }

      append("}");
    }

    appendValue(value, 0);
    return json;
  }

  function invoke(name, input) {
    const handler = handlers[name];
    if (!handler) return "M";
    const result = apply(handler, undefined, [parse(input)]);
    return result === undefined ? "" : resultJson(result);
  }

  return { register, invoke };
})()
`;
