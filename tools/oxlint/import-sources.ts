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

/** Pass module sources to a boundary rule. Runtime boundaries ignore erased TypeScript and require.resolve(). */
export function importSourceVisitors(
  check: (node: ESTree.Node | null | undefined) => void,
  mode: "all" | "runtime" = "all",
) {
  return {
    ImportDeclaration(node: ESTree.ImportDeclaration) {
      if (
        mode === "runtime" &&
        (node.importKind === "type" ||
          (node.specifiers.length > 0 &&
            node.specifiers.every((s) => s.type === "ImportSpecifier" && s.importKind === "type")))
      )
        return;
      check(node.source);
    },
    ExportNamedDeclaration(node: ESTree.ExportNamedDeclaration) {
      if (
        mode === "runtime" &&
        (node.exportKind === "type" ||
          (node.specifiers.length > 0 && node.specifiers.every((s) => s.exportKind === "type")))
      )
        return;
      check(node.source);
    },
    ExportAllDeclaration(node: ESTree.ExportAllDeclaration) {
      if (mode === "all" || node.exportKind !== "type") check(node.source);
    },
    ImportExpression: (node: ESTree.ImportExpression) => check(node.source),
    TSImportType(node: ESTree.TSImportType) {
      if (mode === "all") check(node.source);
    },
    TSImportEqualsDeclaration(node: ESTree.TSImportEqualsDeclaration) {
      if (node.moduleReference.type === "TSExternalModuleReference" && (mode === "all" || node.importKind !== "type"))
        check(node.moduleReference.expression);
    },
    CallExpression(node: ESTree.CallExpression) {
      if (isRequire(node.callee) && (mode === "all" || node.callee.type === "Identifier")) check(node.arguments[0]);
    },
  };
}
