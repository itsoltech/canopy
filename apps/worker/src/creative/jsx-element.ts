import { parse } from "@babel/parser";
import type { JSXAttribute, JSXElement, Node, Program } from "@babel/types";
import { isString } from "@canopy/domain/json";
import { Predicate } from "effect";

export interface ElementSource {
  readonly element: JSXElement;
  readonly props: ReadonlyMap<string, JSXAttribute>;
  readonly remotion: string | undefined;
  readonly intrinsic: boolean;
}

// Babel's parser returns an acyclic tree. Walk just the branches spanning the
// given UTF-16 position, without loading the transform or traversal packages.
function isNode<T>(value: T): value is T & Node {
  return Predicate.hasProperty(value, "type") && isString(value.type);
}

function* nodes(root: Node, offset?: number) {
  const stack = [root];

  for (let node = stack.pop(); node; node = stack.pop()) {
    if (offset !== undefined && (node.start == null || node.end == null || offset < node.start || node.end <= offset))
      continue;

    yield node;

    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (isNode(item)) stack.push(item);
      } else if (isNode(child)) stack.push(child);
    }
  }
}

function importedComponent(program: Program, element: JSXElement) {
  let name = element.openingElement.name;
  let suffix = "";

  while (name.type === "JSXMemberExpression") {
    suffix = "." + name.property.name + suffix;
    name = name.object;
  }

  if (name.type !== "JSXIdentifier") return;

  for (const statement of program.body) {
    if (
      statement.type !== "ImportDeclaration" ||
      statement.source.value !== "remotion" ||
      statement.importKind === "type"
    )
      continue;

    const spec = statement.specifiers.find((binding) => binding.local.name === name.name);

    if (!spec) continue;

    // JSX references use JSXIdentifier. A separate JS identifier could shadow
    // this import (including destructured parameters). Don't guess its scope.
    for (const node of nodes(program)) {
      if (
        node.type === "Identifier" &&
        node.name === name.name &&
        node !== spec.local &&
        !(spec.type === "ImportSpecifier" && node === spec.imported)
      )
        return;
    }

    if (spec.type === "ImportNamespaceSpecifier") return suffix.slice(1);

    if (spec.type === "ImportSpecifier" && spec.importKind !== "type" && spec.imported.type === "Identifier")
      return spec.imported.name + suffix;
  }

  return undefined;
}

function parseFile(source: string) {
  try {
    return parse(source, {
      sourceType: "unambiguous",
      plugins: ["typescript", "jsx", "decorators-legacy"],
      attachComment: false,
    }).program;
  } catch {
    throw new Error("Canopy could not parse this JSX file.");
  }
}

export function elementAt(source: string, offset: number): ElementSource | undefined {
  const program = parseFile(source);
  const props = new Map<string, JSXAttribute>();

  for (const element of nodes(program, offset)) {
    if (element.type !== "JSXElement" || element.start !== offset) continue;

    for (const attr of element.openingElement.attributes) {
      if (attr.type !== "JSXAttribute" || attr.name.type !== "JSXIdentifier" || props.has(attr.name.name)) return;

      props.set(attr.name.name, attr);
    }

    const { name } = element.openingElement;

    if (name.type === "JSXNamespacedName") return;

    const intrinsic = name.type === "JSXIdentifier" && /^[a-z]/.test(name.name);

    if (intrinsic && ["script", "style", "noscript", "title"].includes(name.name)) return;

    return { element, props, intrinsic, remotion: intrinsic ? undefined : importedComponent(program, element) };
  }

  throw new Error("The selected JSX element could not be found.");
}
