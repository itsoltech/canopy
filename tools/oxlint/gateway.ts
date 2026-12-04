import { readFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { isString, parseObject, str } from "@canopy/domain/json";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { importSourceVisitors, modulePath } from "./import-sources.ts";

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;

  return node.computed && node.property.type === "Literal" ? node.property.value : undefined;
}

const entryPoints = new Set(["runPromise", "runPromiseExit", "runFork", "runCallback", "runSync", "runSyncExit"]);

export const noRawRuntime = defineRule({
  meta: {
    type: "problem",
    messages: { raw: "Run database effects through actions.run or runDatabase to reuse the current transaction." },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        const name = memberName(node);

        if (!isString(name) || !entryPoints.has(name)) return;
        const target = node.object;

        if (
          (target.type === "Identifier" && target.name === "runtime") ||
          (target.type === "MemberExpression" && memberName(target) === "runtime")
        )
          context.report({ node, messageId: "raw" });
      },
    };
  },
});

/** Leaf helpers outside `store/` that store code may import; they are linted as part of the store layer. */
const storeLeaves = new Set(["sql-values.ts", "diagnostics/query-context.ts"]);

function gatewayPackage(source: string) {
  return str(parseObject(readFileSync(join(source, "../package.json"), "utf8"))["name"]);
}

/** Gateway source root (`apps/gateway/src`) containing `file`; empty outside the gateway. */
function gatewaySource(file: string) {
  const parts = file.split(sep);
  const index = parts.findIndex((part, i) => part === "apps" && parts[i + 1] === "gateway" && parts[i + 2] === "src");

  return index < 0 ? "" : parts.slice(0, index + 3).join(sep);
}

export const noStoreUpwardImports = defineRule({
  meta: {
    type: "problem",
    messages: {
      upward:
        "The gateway store is a leaf layer: import only store/, sql-values.ts or diagnostics/query-context.ts, " +
        "and reach other modules through store/hooks.ts ({{path}}).",
      computed: "The gateway store is a leaf layer: import() and require() in store code need a literal module path.",
    },
  },
  create(context) {
    const file = resolve(context.filename);
    const source = gatewaySource(file);

    if (!source) return {};
    const self = gatewayPackage(source);

    function check(node: ESTree.Node | null | undefined) {
      if (!node) return;
      const path = modulePath(node);

      if (!path) {
        // Only import() and require() take expressions; a path the rule cannot read could escape the store.
        context.report({ node, messageId: "computed" });

        return;
      }

      if (!path.startsWith(".")) {
        if (self && (path === self || path.startsWith(`${self}/`)))
          context.report({ node, messageId: "upward", data: { path } });

        return;
      }

      const target = relative(source, resolve(dirname(file), path))
        .split(sep)
        .join("/");

      if (!target.startsWith("store/") && !storeLeaves.has(target))
        context.report({ node, messageId: "upward", data: { path } });
    }

    return importSourceVisitors(check);
  },
});

/** SQL clients and dialect helpers that only repositories (store/ and domain store modules) may use. */
function sqlModule(path: string) {
  return (
    path === "effect/sql" ||
    path.startsWith("effect/sql/") ||
    path.startsWith("@effect/sql") ||
    path === "@canopy/db/sql-dialect"
  );
}

/** `store/storage-sql` with any TypeScript or JavaScript extension Bun resolves, or none. */
const storageSql = /^store\/storage-sql(\.[cm]?[jt]s)?$/;

export const noSqlInCoreApi = defineRule({
  meta: {
    type: "problem",
    messages: {
      sql:
        "Gateway API and core code pass repository effects to actions.run or runDatabase; " +
        "move SQL into store/ or a domain store module ({{path}}).",
      computed: "Gateway API and core code need a literal module path in import() and require().",
    },
  },
  create(context) {
    const file = resolve(context.filename);
    const source = gatewaySource(file);

    if (!source) return {};

    function check(node: ESTree.Node | null | undefined) {
      if (!node) return;
      const path = modulePath(node);

      if (!path) {
        context.report({ node, messageId: "computed" });

        return;
      }

      // Windows separators in a specifier still name the same module.
      const spec = path.replaceAll("\\", "/");

      const target = spec.startsWith(".")
        ? relative(source, resolve(dirname(file), spec))
            .split(sep)
            .join("/")
        : "";

      if (sqlModule(spec) || storageSql.test(target)) context.report({ node, messageId: "sql", data: { path } });
    }

    return importSourceVisitors(check);
  },
});

/** Normalize both relative and gateway-package paths to names within src/. */
function gatewayTarget(source: string, file: string, self: string, path: string) {
  const spec = path.replaceAll("\\", "/");

  if (spec.startsWith("."))
    return relative(source, resolve(dirname(file), spec))
      .split(sep)
      .join("/");

  return self && spec.startsWith(`${self}/`) ? posix.normalize(spec.slice(self.length + 1)) : "";
}

/** `core/` itself, a module inside it, or `core` with an extension Bun resolves, relative to the gateway source root. */
const coreModule = /^core(\.[cm]?[jt]s)?(\/|$)/;

export const noCoreImports = defineRule({
  meta: {
    type: "problem",
    messages: {
      core:
        "Gateway domain services reach the core only through their host port; " +
        "add the operation to the port instead of importing core/ ({{path}}).",
      computed: "Gateway domain services need a literal module path in import() and require().",
    },
  },
  create(context) {
    const file = resolve(context.filename);
    const source = gatewaySource(file);

    if (!source) return {};
    const self = gatewayPackage(source);

    function check(node: ESTree.Node | null | undefined) {
      if (!node) return;
      const path = modulePath(node);

      if (!path) {
        // Only import() and require() take expressions; a path the rule cannot read could reach the core.
        context.report({ node, messageId: "computed" });

        return;
      }

      const target = gatewayTarget(source, file, self, path);

      if (coreModule.test(target)) context.report({ node, messageId: "core", data: { path } });
    }

    return importSourceVisitors(check);
  },
});

// Directional runtime boundaries. Other pairs may still depend on each other through shared leaves.
const forbiddenDirectories = new Map<string, readonly string[]>([
  ["messengers", ["api", "bots", "github", "worktrees", "computers", "diagnostics"]],
  ["computers", ["diagnostics"]],
  ["worktrees", ["api", "bots", "connectors", "messengers", "config-sync", "diagnostics"]],
  ["diagnostics", ["api", "bots", "connectors", "messengers", "github", "worktrees", "config-sync"]],
  ["github", ["api", "bots", "messengers", "worktrees", "computers"]],
  ["bots", ["api", "computers", "config-sync"]],
  ["config-sync", ["api"]],
  ["connectors", ["api"]],
]);

export const computerDiagnosticsLeaves = new Set([
  "diagnostics/query-context.ts",
  "diagnostics/message-kind.ts",
  "diagnostics/sync.ts",
  "diagnostics/registered-method.ts",
]);

export const noGatewayDirCycles = defineRule({
  meta: {
    type: "problem",
    messages: {
      boundary: "{{from}}/ must not load {{path}} at runtime. Use a host port or an independent leaf.",
      computed: "Use a literal module path so the gateway architecture test can follow runtime imports.",
    },
  },
  create(context) {
    const file = resolve(context.filename);
    const source = gatewaySource(file);

    if (!source) return {};
    const from = relative(source, file).split(sep)[0]!;
    const forbidden = forbiddenDirectories.get(from);

    const self = forbidden ? gatewayPackage(source) : "";

    return importSourceVisitors((node) => {
      if (!node) return;
      const path = modulePath(node);

      if (!path) {
        context.report({ node, messageId: "computed" });

        return;
      }

      if (!forbidden) return;
      const target = gatewayTarget(source, file, self, path).replace(/\.[cm]?[jt]s$/, "");

      if (from === "computers" && computerDiagnosticsLeaves.has(`${target}.ts`)) return;

      if (forbidden.includes(target.split("/")[0]!))
        context.report({ node, messageId: "boundary", data: { from, path } });
    }, "runtime");
  },
});
