import { globSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseObject, str } from "@canopy/domain/json";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { importSourceVisitors, modulePath } from "./import-sources.ts";

const appsRoot = fileURLToPath(new URL("../../apps/", import.meta.url));
const packageDirectories = new Map<string, string>();

for (const manifest of globSync("*/package.json", { cwd: appsRoot })) {
  const name = str(parseObject(readFileSync(resolve(appsRoot, manifest), "utf8"))["name"]);

  if (!name) throw new Error(`Missing package name in apps/${manifest}`);
  packageDirectories.set(name, dirname(manifest));
}

const appDirectories = new Set(packageDirectories.values());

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
      const path = modulePath(node);

      if (!node || !path) return;

      const destination = path.startsWith(".")
        ? relative(apps, resolve(dirname(file), path)).split(sep)[0]
        : packageDirectories.get(/^(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? "");

      if (destination && destination !== source && appDirectories.has(destination))
        context.report({ node, messageId: "crossApp", data: { app: destination } });
    }

    return importSourceVisitors(check);
  },
});
