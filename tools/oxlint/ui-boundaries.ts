import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseObject, str } from "@canopy/domain/json";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { importSourceVisitors, modulePath } from "./import-sources.ts";

const uiRoot = fileURLToPath(new URL("../../packages/ui/", import.meta.url));
const uiPackage = str(parseObject(readFileSync(resolve(uiRoot, "package.json"), "utf8"))["name"]);

if (!uiPackage) throw new Error("Missing package name in packages/ui/package.json");

function inside(root: string, path: string) {
  const rest = relative(root, path);

  return !rest.startsWith("..") && !isAbsolute(rest);
}

/** Domain, backend and shared packages stay free of the UI kit; pure design data lives in `@canopy/domain/design`. */
export const noUiImports = defineRule({
  meta: {
    type: "problem",
    messages: {
      ui: "Don't import {{name}} here. Move pure data to @canopy/domain/design and re-export it from the UI kit.",
    },
  },
  create(context) {
    const file = resolve(context.filename);

    if (inside(uiRoot, file)) return {};

    function check(node: ESTree.Node | null | undefined) {
      const path = modulePath(node);

      if (!node || !path) return;

      const ui = path.startsWith(".")
        ? inside(uiRoot, resolve(dirname(file), path))
        : path === uiPackage || path.startsWith(`${uiPackage}/`);

      if (ui) context.report({ node, messageId: "ui", data: { name: uiPackage } });
    }

    return importSourceVisitors(check);
  },
});
