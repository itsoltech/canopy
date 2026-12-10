import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseObject, str } from "@canopy/domain/json";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { importSourceVisitors, modulePath } from "./import-sources.ts";

function inside(root: string, path: string) {
  const rest = relative(root, path);

  return !rest.startsWith("..") && !isAbsolute(rest);
}

/** Bans a client-only workspace package, by name or relative path, everywhere outside the package itself. */
function clientOnlyImports(directory: string, message: string) {
  const root = fileURLToPath(new URL(`../../${directory}/`, import.meta.url));
  const name = str(parseObject(readFileSync(resolve(root, "package.json"), "utf8"))["name"]);

  if (!name) throw new Error(`Missing package name in ${directory}/package.json`);

  return defineRule({
    meta: { type: "problem", messages: { client: message } },
    create(context) {
      const file = resolve(context.filename);

      if (inside(root, file)) return {};

      function check(node: ESTree.Node | null | undefined) {
        const path = modulePath(node);

        if (!node || !path) return;

        const banned = path.startsWith(".")
          ? inside(root, resolve(dirname(file), path))
          : path === name || path.startsWith(`${name}/`);

        if (banned) context.report({ node, messageId: "client", data: { name } });
      }

      return importSourceVisitors(check);
    },
  });
}

/** Domain, backend and shared packages stay free of the UI kit; pure design data lives in `@canopy/domain/design`. */
export const noUiImports = clientOnlyImports(
  "packages/ui",
  "Don't import {{name}} here. Move pure data to @canopy/domain/design and re-export it from the UI kit.",
);

/** Client UI state and presentation helpers serve web, mobile and desktop only (docs/architecture.md). */
export const noClientStateImports = clientOnlyImports(
  "packages/client-state",
  "Don't import {{name}} here. It holds client UI state; keep rules shared with the backend in @canopy/domain.",
);
