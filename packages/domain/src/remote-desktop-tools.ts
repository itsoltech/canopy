import { Option, Schema } from "effect";
import { isJsonObject, isString, num, type JsonObject } from "./json.ts";
import { remoteDesktopArguments } from "./remote-desktop-arguments.ts";

export { desktopFields, desktopOperations, REMOTE_DESKTOP_PERMISSION } from "./remote-desktop-guidance.ts";

export const REMOTE_DESKTOP_ARGUMENT_LIMIT = 64 * 1024;

const operations = new Map(
  Object.entries(remoteDesktopArguments).map(([name, fields]) => {
    const schema = Schema.Struct(fields);

    return [name, { schema, keys: new Set(Object.keys(fields)), decode: Schema.decodeUnknownOption(schema) }] as const;
  }),
);

export const remoteDesktopNames: ReadonlySet<string> = new Set(operations.keys());

export function remoteDesktopArgumentNames(name: string): ReadonlySet<string> {
  return operations.get(name)?.keys ?? new Set();
}

const metadata = Schema.decodeUnknownSync(
  Schema.Struct({
    required: Schema.optionalKey(Schema.Array(Schema.String)),
    properties: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Struct({ enum: Schema.optionalKey(Schema.Array(Schema.String)) })),
    ),
  }),
);

interface ArgumentSchema {
  required: readonly string[];
  enums: ReadonlyMap<string, readonly string[]>;
}

const catalog = new Map<string, ArgumentSchema>();

/** Reflect the validator's narrower choices in the native catalog without adding any native properties. */
export function remoteDesktopArgumentSchema(name: string): ArgumentSchema {
  const cached = catalog.get(name);

  if (cached) return cached;
  const operation = operations.get(name);

  if (!operation) return { required: [], enums: new Map() };
  const { required = [], properties = {} } = metadata(Schema.toJsonSchemaDocument(operation.schema).schema);
  const enums = new Map<string, readonly string[]>();

  for (const [key, property] of Object.entries(properties)) {
    if (property.enum) enums.set(key, property.enum);
  }

  const result = { required, enums };
  catalog.set(name, result);

  return result;
}

function validWait(args: JsonObject): boolean {
  const { event, window_id, window, text, element, notification, predicate } = args;

  const modes = [
    args["ms"] !== undefined,
    element,
    !event && window,
    !notification && text,
    notification,
    event,
    args["menu"],
    args["menu_closed"],
  ];

  if (modes.filter(Boolean).length !== 1) return false;

  if ((args["ms"] !== undefined || element) && args["app"]) return false;

  const windowEvent = event === "window-opened" || event === "window-closed" || event === "focus-changed";

  if ((window_id || (event && window)) && !windowEvent) return false;

  if ((event === "surface-appeared" || event === "surface-dismissed") && !args["app"]) return false;

  if (args["count"] !== undefined && (!text || notification)) return false;

  if (predicate && !element) return false;

  if ((predicate === "value") !== (args["value"] !== undefined)) return false;

  return !args["action"] || predicate === "actionable";
}

function consistent(name: string, args: JsonObject): boolean {
  const { app, window_id, ref_id, action } = args;

  switch (name) {
    case "desktop_find":
    case "desktop_snapshot":
      if (args["root"] && (app || window_id || (args["surface"] && args["surface"] !== "window"))) return false;

      return (
        [args["count"], args["first"], args["last"], args["nth"] !== undefined, args["limit"] !== undefined].filter(
          Boolean,
        ).length <= 1
      );
    case "desktop_screenshot":
      return args["screen"] === undefined || (!app && !window_id);
    case "desktop_focus_window":
      return Boolean(app || window_id || args["title"]) && !(window_id && args["title"]);
    case "desktop_hover":
      return Boolean(ref_id) !== Boolean(args["xy"]);
    case "desktop_drag":
      return Boolean(args["from"]) !== Boolean(args["from_xy"]) && Boolean(args["to"]) !== Boolean(args["to_xy"]);
    case "desktop_type":
      return isString(args["text"]) && args["text"].length * num(args["interval_ms"]) <= 30_000;
    case "desktop_notification_action":
    case "desktop_dismiss_notification":
      return (
        Boolean(args["expected_app"] || args["expected_title"]) &&
        (!app || !args["expected_app"] || app === args["expected_app"])
      );
    case "desktop_wait":
      return validWait(args);
    case "desktop_background":
      return (
        (action !== "windows") === Boolean(window_id) &&
        (action === "click" || action === "set_value") === Boolean(ref_id) &&
        (action === "set_value") === (args["value"] !== undefined)
      );
    default:
      return true;
  }
}

/** Validate at both ends. An empty Effect struct on its own would still accept extra properties. */
export function validateRemoteDesktopCall(name: string, args: JsonObject): boolean {
  if (!isJsonObject(args)) return false;
  const keys = Object.keys(args);

  if (name === "desktop_tools")
    return (
      keys.length === 0 ||
      (keys.length === 1 && keys[0] === "name" && isString(args["name"]) && remoteDesktopNames.has(args["name"]))
    );

  const operation = operations.get(name);

  return (
    !!operation &&
    keys.every((key) => operation.keys.has(key)) &&
    Option.isSome(operation.decode(args)) &&
    consistent(name, args) &&
    new TextEncoder().encode(JSON.stringify(args)).byteLength <= REMOTE_DESKTOP_ARGUMENT_LIMIT
  );
}
