import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import manifest from "../apps/gateway/package.json";

const root = join(import.meta.dir, "../apps/gateway/src");

const parser = new Bun.Transpiler({
  loader: "ts",
  tsconfig: readFileSync(join(import.meta.dir, "../tsconfig.base.json"), "utf8"),
});

const packageExports = new Map(Object.entries(manifest.exports));

type Graph = Map<string, Set<string>>;

function moduleTarget(file: string, specifier: string) {
  const spec = specifier.replaceAll("\\", "/").split(/[?#]/, 1)[0];

  if (spec.startsWith(".")) return posix.join(posix.dirname(file), spec);

  if (!spec.startsWith(`${manifest.name}/`)) return;
  const subpath = spec.slice(manifest.name.length + 1);

  return packageExports.get(`./${subpath}`)?.replace(/^\.\/src\//, "") ?? posix.normalize(subpath);
}

function gatewayGraph(): Graph {
  const graph: Graph = new Map();

  for (const path of new Bun.Glob("**/*.ts").scanSync({ cwd: root })) {
    const file = path.replaceAll("\\", "/");

    if (!file.endsWith(".test.ts") && !file.endsWith(".d.ts")) graph.set(file, new Set());
  }

  for (const [file, edges] of graph) {
    for (const { path } of parser.scanImports(readFileSync(join(root, file)))) {
      const target = moduleTarget(file, path);

      if (!target || target.startsWith("../")) continue;
      const extension = posix.extname(target);

      if (extension && extension !== ".ts" && extension !== ".js") continue;
      const candidates = extension ? [target.replace(/\.js$/, ".ts")] : [`${target}.ts`, `${target}/index.ts`];
      const resolved = candidates.find((candidate) => graph.has(candidate));

      if (!resolved) throw new Error(`Unresolved gateway import: ${file} → ${path}`);
      edges.add(resolved);
    }
  }

  return graph;
}

/** Postorder on the graph, then reverse postorder on its transpose (Kosaraju). */
function visit(graph: Graph, node: string, seen: Set<string>, order: string[]) {
  if (seen.has(node)) return;
  seen.add(node);

  for (const edge of graph.get(node)!) visit(graph, edge, seen, order);
  order.push(node);
}

function cyclicComponents(graph: Graph) {
  const reverse: Graph = new Map(Array.from(graph.keys(), (file) => [file, new Set()]));
  const order: string[] = [];
  const seen = new Set<string>();

  for (const [file, edges] of graph) {
    for (const edge of edges) reverse.get(edge)!.add(file);
    visit(graph, file, seen, order);
  }

  seen.clear();
  const components: string[][] = [];

  for (const node of order.reverse()) {
    if (seen.has(node)) continue;
    const component: string[] = [];
    visit(reverse, node, seen, component);

    if (component.length > 1 || graph.get(node)!.has(node)) components.push(component.sort());
  }

  return components.sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Collapse each directory; root modules keep their own identity. Internal directory edges are file-level only. */
function directoryGraph(files: Graph) {
  const directories: Graph = new Map();

  for (const [file, imports] of files) {
    const [directory] = file.split("/");
    const targets = directories.get(directory) ?? new Set<string>();
    directories.set(directory, targets);

    for (const imported of imports) {
      const [target] = imported.split("/");

      if (directory !== target) targets.add(target);
    }
  }

  return directories;
}

/** Record the internal edges too: adding a shortcut within an existing SCC can create a new cycle. */
function cyclicEdges(graph: Graph, components: string[][]) {
  return components
    .map((component) => {
      const members = new Set(component);

      return component
        .map((file) => {
          const cyclic = [...graph.get(file)!].filter((edge) => members.has(edge)).sort();

          return `${file} -> ${cyclic.join(" ")}`;
        })
        .join("\n");
    })
    .join("\n\n");
}

const files = gatewayGraph();
const cycles = cyclicComponents(files);

test("gateway graph follows literal runtime imports, re-exports and require calls", () => {
  const imports = parser.scanImports(`
    import "./side-effect"; import { T, type U } from "./mixed";
    export * from "./barrel"; export { value } from "./named";
    const load = () => import("./lazy.js"); const get = () => require(\`./required.ts\`);
    import type { A } from "./type"; import { type B } from "./inline";
    export type * from "./types"; export { type C } from "./also-types"; type D = import("./d").D;
  `);

  expect(imports.map(({ path }) => path).sort()).toEqual([
    "./barrel",
    "./lazy.js",
    "./mixed",
    "./named",
    "./required.ts",
    "./side-effect",
  ]);
  expect(moduleTarget("bots/tools/example.ts", "../../computers/remote.ts")).toBe("computers/remote.ts");
  expect(moduleTarget("bots/example.ts", "@canopy/gateway/core")).toBe("core/core.ts");
});

test("domain entry points, composition, repositories and shared leaves stay acyclic", () => {
  const barrels = new Set([
    "bots",
    "computers",
    "config-sync",
    "connectors",
    "diagnostics",
    "github",
    "messengers",
    "worktrees",
  ]);

  const protectedDirectories = new Set(["store", "worktrees", "github", "messengers", "diagnostics"]);

  const protectedFiles = new Set([
    "core/core.ts",
    "core/core-composition.ts",
    "action-transaction.ts",
    "database-runner.ts",
    "errors.ts",
  ]);

  const violations = cycles.flat().filter((file) => {
    const [directory] = file.split("/");

    return (
      protectedFiles.has(file) ||
      protectedDirectories.has(directory) ||
      (barrels.has(directory) && file === `${directory}/index.ts`) ||
      /^core\/core-[^/]+-host\.ts$/.test(file)
    );
  });

  expect(violations).toEqual([]);
});

test("database-runner cannot reach core, even through another module", () => {
  const reachable: string[] = [];
  visit(files, "database-runner.ts", new Set(), reachable);
  expect(reachable.filter((file) => file.startsWith("core/"))).toEqual([]);
});

test("messengers do not load bots and computers only use independent diagnostics leaves", () => {
  const leaves = new Set([
    "diagnostics/query-context.ts",
    "diagnostics/message-kind.ts",
    "diagnostics/sync.ts",
    "diagnostics/registered-method.ts",
  ]);

  const violations: string[] = [];

  for (const [file, imports] of files) {
    for (const target of imports) {
      if (
        (file.startsWith("messengers/") && target.startsWith("bots/")) ||
        (file.startsWith("computers/") && target.startsWith("diagnostics/") && !leaves.has(target))
      )
        violations.push(`${file} → ${target}`);
    }
  }

  for (const leaf of leaves) {
    if (!files.has(leaf)) continue;
    const reachable: string[] = [];
    visit(files, leaf, new Set(), reachable);

    for (const file of reachable) if (file.startsWith("computers/")) violations.push(`${leaf} → … → ${file}`);
  }

  expect(violations).toEqual([]);
});

test("file and top-level directory cycles stay within the remaining legacy edges", () => {
  const directories = directoryGraph(files);

  const actual = [
    "# File components",
    cyclicEdges(files, cycles),
    "# Top-level components",
    cyclicEdges(directories, cyclicComponents(directories)),
  ]
    .join("\n\n")
    .trimEnd();

  const baseline = readFileSync(join(import.meta.dir, "gateway-architecture.baseline.txt"), "utf8").trimEnd();

  expect(actual, "Break new cycles. When cycles shrink, prune the removed edges from the baseline.").toBe(baseline);
});
