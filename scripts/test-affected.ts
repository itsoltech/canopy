import { readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { changedFiles, ciFiles, selectChecks } from "./select-checks.ts";
import { isExcludedCiTest, testFiles } from "./test-shards.ts";

// Subprocess entry points are passed to Bun.spawn as paths, outside the import graph.
const subprocesses = new Map([
  ["tests/integration/bff-read-memory.test.ts", "tests/integration/support/bff-read-memory.ts"],
  ["tests/integration/support/sync-process.ts", "tests/integration/support/sync-process-entry.ts"],
]);

function importers(tests: string[]) {
  const sources = new Set(tests);
  const reverse = new Map<string, Set<string>>();
  const ts = new Bun.Transpiler({ loader: "ts" });
  const tsx = new Bun.Transpiler({ loader: "tsx" });

  function edge(source: string, dependency: string) {
    sources.add(dependency);
    const parents = reverse.get(dependency) ?? new Set<string>();
    parents.add(source);
    reverse.set(dependency, parents);
  }

  // Visit each module once, including cycles. Resolve #lib and workspace exports like the test runtime.
  for (const source of sources) {
    if (!/\.[cm]?[jt]sx?$/.test(source)) continue;
    const entry = subprocesses.get(source);

    if (entry) edge(source, entry);
    const parser = source.endsWith("x") ? tsx : ts;

    for (const { path } of parser.scanImports(readFileSync(source))) {
      if (!path.startsWith(".") && !path.startsWith("#") && !path.startsWith("@canopy/")) continue;
      const target = Bun.resolveSync(path, resolve(dirname(source)));
      edge(source, relative(process.cwd(), target).split(sep).join("/"));
    }
  }

  return reverse;
}

function affectedTests(inputs: Set<string>, mobile: boolean) {
  const tests = testFiles(process.cwd());

  for (const input of inputs) {
    if (input.endsWith(".test.ts") && !isExcludedCiTest(input) && !tests.includes(input))
      throw new Error(`Missing test: ${input}`);
  }

  const reverse = importers(tests);
  const affected = new Set(inputs);

  for (const file of affected) {
    for (const parent of reverse.get(file) ?? []) affected.add(parent);
  }

  return tests.filter((file) => affected.has(file) || (mobile && file.includes("mobile")));
}

async function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    options: { list: { type: "boolean" }, ci: { type: "boolean" } },
    allowPositionals: true,
  });

  if (positionals.length > 1 || (values.ci && positionals.length))
    throw new Error("Usage: bun run test:affected [--list] [base]");
  const changes = values.ci ? ciFiles() : changedFiles(positionals[0] ?? "origin/dev");
  const checks = selectChecks(changes);

  if (checks.scope !== "clients") {
    if (values.ci) throw new Error("The affected job requires a client-only diff");

    if (checks.scope === "full") {
      console.log(`Full CI required by ${checks.reason}. No tests run locally.`);

      if (!values.list) process.exitCode = 1;
    } else console.log(changes.size ? "Documentation only." : "No changes.");

    return;
  }

  const files = affectedTests(checks.inputs, checks.mobile);
  console.log(`Affected tests: ${files.length}`);

  for (const file of files) console.log(file);

  if (!files.length || values.list) return;

  const child = Bun.spawn([process.execPath, "run", "check:tmp", ...files.map((file) => `./${file}`)], {
    stdio: ["inherit", "inherit", "inherit"],
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
  process.exitCode = await child.exited;
}

if (import.meta.main) await main();
