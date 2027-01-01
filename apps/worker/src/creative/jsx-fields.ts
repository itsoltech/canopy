import type { JSXAttribute, Node, ObjectExpression } from "@babel/types";
import type { CreativeField } from "@canopy/domain/creative-preview";
import { elementAt, type ElementSource } from "./jsx-element.ts";

interface Literal {
  readonly value?: number | string;
  readonly node?: Node;
  readonly px?: boolean;
  readonly braces?: boolean;
}

type Fields = Map<CreativeField, Literal>;

function propValue(attr: JSXAttribute) {
  return attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : attr.value;
}

// JSX collapses indentation around line breaks but preserves spaces on a single line.
function visibleText(text: string) {
  const lines = text.replaceAll("\t", " ").split(/\r\n?|\n/);

  return lines
    .map((line, i) => {
      const start = i === 0 ? line : line.replace(/^ +/, "");

      return i === lines.length - 1 ? start : start.replace(/ +$/, "");
    })
    .filter(Boolean)
    .join(" ");
}

function textField({ element, props, intrinsic }: ElementSource, role: "owner" | "layer") {
  const children = element.children.filter((child) =>
    child.type === "JSXText"
      ? visibleText(child.value) !== ""
      : child.type !== "JSXExpressionContainer" || child.expression.type !== "JSXEmptyExpression",
  );

  if (role === "owner") {
    if (intrinsic || children.length) return;
    const matches = ["text", "title", "children"].filter((key) => props.has(key));
    const attr = matches.length === 1 && matches[0] ? props.get(matches[0]) : undefined;
    const node = attr && propValue(attr);

    if (node?.type === "StringLiteral") return { value: node.value, node, braces: attr?.value === node };

    return;
  }

  if (props.has("children") || props.has("dangerouslySetInnerHTML") || children.length !== 1) return;
  const [child] = children;

  if (child?.type === "JSXText") return { value: visibleText(child.value), node: child, braces: true };

  if (child?.type === "JSXExpressionContainer" && child.expression.type === "StringLiteral")
    return { value: child.expression.value, node: child.expression };

  return undefined;
}

function numeric(node: Node) {
  if (node.type === "NumericLiteral") return node.value;

  if (node.type === "UnaryExpression" && node.argument.type === "NumericLiteral") {
    if (node.operator === "-") return -node.argument.value;

    if (node.operator === "+") return node.argument.value;
  }

  return undefined;
}

function timingFields({ props, remotion }: ElementSource, fields: Fields) {
  if (remotion !== "Sequence" && remotion !== "Series.Sequence") return;

  for (const key of ["from", "durationInFrames"] as const) {
    if (key === "from" && remotion !== "Sequence") continue;

    const prop = props.get(key);

    if (!prop) {
      fields.set(key, key === "from" ? { value: 0 } : {});
      continue;
    }

    const node = propValue(prop);
    const value = node && numeric(node);

    if (node && value != null && Number.isSafeInteger(value) && (key === "from" || value > 0))
      fields.set(key, { node, value });
  }
}

function styleProperties(object?: ObjectExpression) {
  const result = new Map<string, Node>();

  for (const property of object?.properties ?? []) {
    if (property.type !== "ObjectProperty" || property.computed) return;
    const { key } = property;

    if (key.type !== "Identifier" && key.type !== "StringLiteral") return;
    const name = key.type === "Identifier" ? key.name : key.value;

    if (!name || result.has(name)) return;
    result.set(name, property.value);
  }

  return result;
}

const pixels = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?px$/i;

function styleFields({ props, remotion, intrinsic }: ElementSource, fields: Fields) {
  if (!intrinsic && !["AbsoluteFill", "Video", "OffthreadVideo", "Img"].includes(remotion ?? "")) return;
  const attr = props.get("style");
  const object = attr && propValue(attr);

  if (object?.type !== "ObjectExpression" && attr) return;

  const style = object?.type === "ObjectExpression" ? object : undefined;
  const values = styleProperties(style);

  if (!values || values.has("all")) return;
  const position = values.get("position");
  const relative = !position && remotion !== "AbsoluteFill";

  const positioned =
    position?.type === "StringLiteral" && ["relative", "absolute", "fixed", "sticky"].includes(position.value);

  const canPosition = position
    ? positioned
    : !relative || (!props.has("className") && !props.has("id") && !values.has("right") && !values.has("bottom"));

  for (const key of ["fontSize", "left", "top"] as const) {
    if (
      key === "fontSize"
        ? values.has("font")
        : !canPosition || [...values.keys()].some((name) => name.startsWith("inset"))
    )
      continue;

    const node = values.get(key);

    if (!node) {
      fields.set(key, {});
      continue;
    }

    const px = node.type === "StringLiteral" && pixels.test(node.value);
    const value = px ? Number(node.value.slice(0, -2)) : numeric(node);

    if (value !== undefined && Number.isFinite(value) && (key !== "fontSize" || value >= 0))
      fields.set(key, { node, value, px });
  }

  return { style, relative };
}

export function editableFields(source: string, offset: number, role: "layer" | "owner") {
  const target = elementAt(source, offset);
  const fields: Fields = new Map();

  if (!target) return { fields };

  const text = textField(target, role);

  if (text) fields.set("text", text);

  if (role === "owner") return { fields };

  const styles = styleFields(target, fields);
  timingFields(target, fields);

  return { fields, styles, opening: target.element.openingElement };
}
