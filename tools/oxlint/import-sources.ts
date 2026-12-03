import type { ESTree } from "@oxlint/plugins";

function isStringLiteral(node: ESTree.Node): node is ESTree.StringLiteral {
  return node.type === "Literal" && typeof node.value === "string";
}

/** The module path of a static specifier, without a query or hash; undefined for computed specifiers. */
export function modulePath(node: ESTree.Node | null | undefined): string | undefined {
  if (!node) return undefined;

  const value = isStringLiteral(node)
    ? node.value
    : node.type === "TemplateLiteral" && node.expressions.length === 0
      ? node.quasis[0]?.value.cooked
      : undefined;

  return value?.split(/[?#]/, 1)[0] || undefined;
}

function isRequire(callee: ESTree.CallExpression["callee"]) {
  if (callee.type === "Identifier") return callee.name === "require";

  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "require" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "resolve"
  );
}

/** Visitors that pass every module source to `check`: imports, re-exports, `import()`, import types and `require()`. */
export function importSourceVisitors(check: (node: ESTree.Node | null | undefined) => void) {
  return {
    ImportDeclaration: (node: ESTree.ImportDeclaration) => check(node.source),
    ExportNamedDeclaration: (node: ESTree.ExportNamedDeclaration) => check(node.source),
    ExportAllDeclaration: (node: ESTree.ExportAllDeclaration) => check(node.source),
    ImportExpression: (node: ESTree.ImportExpression) => check(node.source),
    TSImportType: (node: ESTree.TSImportType) => check(node.source),
    TSExternalModuleReference: (node: ESTree.TSExternalModuleReference) => check(node.expression),
    CallExpression(node: ESTree.CallExpression) {
      if (isRequire(node.callee)) check(node.arguments[0]);
    },
  };
}
