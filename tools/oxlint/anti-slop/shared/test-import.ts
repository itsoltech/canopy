import type { ESTree, SourceCode } from "@oxlint/plugins";
import { resolveVariable } from "./scope.ts";

export function memberName(node: ESTree.MemberExpression): string | undefined {
  if (!node.computed) return node.property.type === "Identifier" ? node.property.name : undefined;
  if (node.property.type === "Literal" && typeof node.property.value === "string") return node.property.value;
  return undefined;
}

/** Resolve named imports and static members of namespace imports to the original export. */
export function testImport(sourceCode: SourceCode, expression: ESTree.Expression) {
  const local = expression.type === "MemberExpression" ? expression.object : expression;

  if (local.type !== "Identifier") return;
  const variable = resolveVariable(sourceCode, local);

  for (const def of variable?.defs ?? []) {
    if (def.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration" || def.parent.importKind === "type")
      continue;
    const source = def.parent.source.value;

    if (expression.type === "MemberExpression" && def.node.type === "ImportNamespaceSpecifier")
      return { source, name: memberName(expression) };

    if (expression.type === "Identifier" && def.node.type === "ImportSpecifier" && def.node.importKind !== "type") {
      const imported = def.node.imported;
      return { source, name: imported.type === "Identifier" ? imported.name : imported.value };
    }
  }
  return undefined;
}
