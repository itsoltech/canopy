import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseObject, str } from "@canopy/domain/json";
import { definePlugin, defineRule, type ESTree } from "@oxlint/plugins";

const appsRoot = fileURLToPath(new URL("../../apps/", import.meta.url));
const packageDirectories = new Map<string, string>();

for (const manifest of globSync("*/package.json", { cwd: appsRoot })) {
  const name = str(parseObject(readFileSync(resolve(appsRoot, manifest), "utf8"))["name"]);

  if (!name) throw new Error(`Missing package name in apps/${manifest}`);
  packageDirectories.set(name, dirname(manifest));
}

const appDirectories = new Set(packageDirectories.values());

function isStringLiteral(node: ESTree.Node): node is ESTree.StringLiteral {
  return node.type === "Literal" && typeof node.value === "string";
}

function specifier(node: ESTree.Node) {
  if (isStringLiteral(node)) return node.value;

  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0]?.value.cooked;

  return undefined;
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

export const noCrossAppImports = defineRule({
  meta: {
    type: "problem",
    messages: { crossApp: "Import shared code from packages/ instead of another application ({{app}})." },
  },
  create(context) {
    const file = resolve(context.filename);
    const parts = file.split(sep);

    const index = parts.findIndex(
      (part, i) => part === "apps" && appDirectories.has(parts[i + 1] ?? "") && parts[i + 2] === "src",
    );

    if (index < 0) return {};
    const apps = parts.slice(0, index + 1).join(sep);
    const source = parts[index + 1];

    function check(node: ESTree.Node | null | undefined) {
      if (!node) return;
      const path = specifier(node)?.split(/[?#]/, 1)[0];

      if (!path) return;

      const destination = path.startsWith(".")
        ? relative(apps, resolve(dirname(file), path)).split(sep)[0]
        : packageDirectories.get(/^(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? "");

      if (destination && destination !== source && appDirectories.has(destination))
        context.report({ node, messageId: "crossApp", data: { app: destination } });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
      TSExternalModuleReference: (node) => check(node.expression),
      CallExpression(node) {
        if (isRequire(node.callee)) check(node.arguments[0]);
      },
    };
  },
});

export default definePlugin({ meta: { name: "canopy" }, rules: { "no-cross-app-imports": noCrossAppImports } });
