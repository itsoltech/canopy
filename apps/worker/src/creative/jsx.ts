import type { CreativeControls, CreativeField, CreativeValues } from "@canopy/domain/creative-preview";
import { isNumber, isString } from "@canopy/domain/json";
import { editableFields } from "./jsx-fields.ts";

type Role = "layer" | "owner";

export function inspectJsx(source: string, offset: number, role: Role): CreativeControls {
  const { fields } = editableFields(source, offset, role);
  const values: CreativeValues = {};

  for (const [key, { value }] of fields) {
    if (value !== undefined) Object.assign(values, { [key]: value });
  }

  return { values, editable: [...fields.keys()] };
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly code: string;
}

function literal(field: CreativeField, value: string | number | undefined, px = false) {
  if (field === "text" && isString(value)) {
    // Always write a JS string inside a JSX expression, even for raw text and
    // quoted attributes. Escape HTML delimiters too for inline script contexts.
    return JSON.stringify(value).replace(
      /[<>&\u2028\u2029]/g,
      (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
    );
  }

  if (
    !isNumber(value) ||
    !Number.isFinite(value) ||
    field === "text" ||
    (field === "fontSize" && value < 0) ||
    (field === "from" && !Number.isSafeInteger(value)) ||
    (field === "durationInFrames" && (!Number.isSafeInteger(value) || value <= 0))
  )
    throw new Error("Enter a valid value for this layer.");

  return px ? JSON.stringify(value + "px") : String(value);
}

function substitutions(plan: ReturnType<typeof editableFields>, changes: CreativeValues) {
  const { fields, styles, opening } = plan;
  const edits: Edit[] = [];
  const properties: string[] = [];
  const attributes: string[] = [];
  const changed: CreativeField[] = [];

  for (const [field, { node, px, braces }] of fields) {
    if (!Object.hasOwn(changes, field)) continue;

    const code = literal(field, changes[field], px);
    changed.push(field);

    if (node) {
      if (node.start == null || node.end == null) throw new Error("Cannot locate this JSX value.");

      if (node.type === "UnaryExpression") {
        // The sign and its literal can be separated by comments or parentheses.
        const { start, end } = node.argument;

        if (start == null || end == null) throw new Error("Cannot locate this number.");
        edits.push({ start: node.start, end: node.start + 1, code: "" }, { start, end, code });
      } else edits.push({ start: node.start, end: node.end, code: braces ? "{" + code + "}" : code });
    } else if (field === "from" || field === "durationInFrames") attributes.push(field + "={" + code + "}");
    else properties.push(field + ": " + code);
  }

  if (!changed.length || changed.length !== Object.keys(changes).length)
    throw new Error("Only editable literal values can be changed on this layer.");

  if (styles?.relative && (changed.includes("left") || changed.includes("top")))
    properties.push('position: "relative"');

  if (properties.length) {
    const object = styles?.style;
    const css = properties.join(", ");

    if (object) {
      if (object.start == null) throw new Error("Cannot locate the inline style.");
      const at = object.start + 1;
      edits.push({ start: at, end: at, code: css + (object.properties.length ? ", " : "") });
    } else attributes.push("style={{" + css + "}}");
  }

  if (attributes.length) {
    const at = (opening?.typeParameters ?? opening?.typeArguments ?? opening?.name)?.end;

    if (at == null) throw new Error("Cannot locate the opening tag.");
    edits.push({ start: at, end: at, code: " " + attributes.join(" ") });
  }

  return { changed, edits };
}

export function patchJsx(source: string, offset: number, role: Role, changes: CreativeValues): string {
  const { changed, edits } = substitutions(editableFields(source, offset, role), changes);
  let patched = source;

  for (const { start, end, code } of edits.sort((a, b) => b.start - a.start))
    patched = patched.slice(0, start) + code + patched.slice(end);

  const { values } = inspectJsx(patched, offset, role);

  if (changed.some((key) => changes[key] !== values[key])) throw new Error("Could not verify the new JSX values.");

  return patched;
}
