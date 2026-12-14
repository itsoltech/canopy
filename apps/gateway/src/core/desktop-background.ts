import type { JsonObject } from "@canopy/domain/json";
import { Schema } from "effect";
import { DESKTOP_BACKGROUND_PERMISSION } from "../store/desktop-consent.ts";

// Allowlist only details needed for the decision. In particular, never persist the text of set_value.
const app = Schema.String.check(Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,127}$/u));
const window_id = Schema.String.check(Schema.isPattern(/^w-[1-9][0-9]{0,9}$/));
const ref_id = Schema.String.check(Schema.isPattern(/^@[a-zA-Z0-9_-]{3,64}:e[1-9][0-9]{0,9}$/));

const roles = new Map([
  ["button", "button"],
  ["checkbox", "checkbox"],
  ["combobox", "combo box"],
  ["link", "link"],
  ["menuitem", "menu item"],
  ["radiobutton", "radio button"],
  ["textfield", "text field"],
  ["datefield", "date field"],
  ["disclosure", "disclosure button"],
  ["incrementor", "stepper"],
  ["menubutton", "menu button"],
  ["slider", "slider"],
  ["timefield", "time field"],
  ["treeitem", "list item"],
  ["switch", "switch"],
  ["tab", "tab"],
]);

const controlRole = Schema.optionalKey(Schema.String.check(Schema.makeFilter((value) => roles.has(value))));
const locked = Schema.Boolean;

export class LockedUseDisabled extends Error {
  constructor() {
    super("Locked use is off. Enable Allow use while locked for this Mac in Agent Desktop.");
  }
}

const details = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ app, locked, action: Schema.Literal("windows") }),
    Schema.Struct({ app, locked, action: Schema.Literal("snapshot"), window_id }),
    Schema.Struct({ app, locked, action: Schema.Literals(["click", "set_value"]), window_id, ref_id, controlRole }),
  ]),
);

export function desktopBackgroundPrompt(input: JsonObject) {
  const operation = details(input);
  const { app, action } = operation;
  let intent: string;

  if (action === "windows") intent = `list the open windows of “${app}”`;
  else if (action === "snapshot") intent = `read the contents of a window in “${app}”`;
  else {
    const role = roles.get(operation.controlRole ?? "");
    intent =
      action === "click"
        ? `click a ${role ?? "control"} in “${app}”`
        : `replace the contents of a ${role ?? "field"} in “${app}”`;
  }

  return {
    toolName: DESKTOP_BACKGROUND_PERMISSION,
    description: `The agent wants to ${intent}${operation.locked ? " while your Mac is locked" : ""}.`,
    input: operation,
  };
}
