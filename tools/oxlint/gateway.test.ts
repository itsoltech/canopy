import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tempDir } from "@canopy/testing";
import { lintFixture } from "./lint-fixture.ts";

test("gateway core rejects direct database runs while action context, bootstrap and tests may use them", () => {
  const root = resolve(import.meta.dir, "../..");
  const cwd = tempDir("canopy-gateway-lint-");
  copyFileSync(join(root, "oxlint.config.ts"), join(cwd, "oxlint.config.ts"));

  for (const dir of ["tools", "node_modules"]) symlinkSync(join(root, dir), join(cwd, dir), "junction");
  const src = "apps/gateway/src";
  mkdirSync(join(cwd, src, "core"), { recursive: true });

  const direct = [
    ...["runPromise", "runPromiseExit", "runFork", "runCallback", "runSync", "runSyncExit"].map(
      (method) => `runtime.${method}(work);`,
    ),
    "options.runtime?.runPromise(work);",
    "this['runtime']['runPromise'](work);",
  ];

  for (const file of ["gateway.ts", "core/action-context.ts", "core/worker.test.ts", "core/worker.ts"]) {
    writeFileSync(join(cwd, src, file), [...direct, "actions.run(work);", "runDatabase(runtime, work);"].join("\n\n"));
  }

  const result = Bun.spawnSync(["node", join(root, "node_modules/oxlint/bin/oxlint"), "--format", "json", src], {
    cwd,
  });

  expect(result.exitCode).toBe(1);
  const output = JSON.parse(result.stdout.toString());
  expect(output.number_of_files).toBe(4);
  expect(
    output.diagnostics.map((item: { code: string; filename: string; labels: { span: { line: number } }[] }) => [
      item.code,
      item.filename.replaceAll("\\", "/"),
      item.labels[0]!.span.line,
    ]),
  ).toEqual(direct.map((_, i) => ["canopy(no-raw-runtime)", src + "/core/worker.ts", i * 2 + 1]));
});

test("gateway store imports stay inside store/ and its leaf helpers, while tests and other modules are unaffected", async () => {
  const good = [
    'import { rowLock } from "./storage-sql.ts";',
    'import type { ThreadRow } from "./rows.ts";',
    'export { Invalid } from "./errors.ts";',
    'import "./sub/inner.ts";',
    'import { jsonRows } from "../sql-values.ts";',
    'import { queryFamily } from "../diagnostics/query-context.ts";',
    'import { Effect } from "effect";',
    'import { enabledModules } from "@canopy/domain";',
  ];

  const bad = [
    'import { nextCronRun } from "../core/cron.ts";',
    'import type { BotTurn } from "../bots/types.ts";',
    'export * from "../config-sync/persistence.ts";',
    'export { accountThreadUsage } from "../usage/accounting.ts";',
    'void import("../maintenance/thread-retention.ts");',
    'type GitHub = import("../github/store.ts").GitHubStore;',
    'import { storeHooks } from "../store-hooks.ts";',
    'import { observedSql } from "../diagnostics/database.ts";',
    'import { GatewayStore } from "@canopy/gateway/store";',
    'const hooksPath = "../store-hooks.ts"; void import(hooksPath);',
    'const cronModule = "cron"; require(`../core/${cronModule}.ts`);',
    'void require.resolve(["..", "bots", "json.ts"].join("/"));',
  ];

  const nestedGood = ['import { Invalid } from "../errors.ts";', 'import { jsonRows } from "../../sql-values.ts";'];
  const nestedBad = ['import "../../core/cron.ts";', 'export * from "../../bots/json.ts";'];

  const result = await lintFixture(
    {
      ...Object.fromEntries(
        ["gateway", "worker", "web"].map((app) => [
          `apps/${app}/package.json`,
          JSON.stringify({ name: `@canopy/${app}` }),
        ]),
      ),
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      "packages/client-state/package.json": JSON.stringify({ name: "@canopy/client-state" }),
      "apps/gateway/src/store/example.ts": [...good, ...bad].join("\n"),
      "apps/gateway/src/store/sub/nested.ts": [...nestedGood, ...nestedBad].join("\n"),
      "apps/gateway/src/store/example.test.ts": bad.join("\n"),
      "apps/gateway/src/sql-values.ts": [
        'import { isSqlite } from "./store/storage-sql.ts";',
        'import "./core/cron.ts";',
      ].join("\n"),
      "apps/gateway/src/core/example.ts": bad.join("\n"),
    },
    ["apps/gateway/src"],
  );

  expect(result.exitCode, result.stderr).toBe(1);

  const errors = result.stdout
    .split("\n")
    .filter((line) => line.includes("canopy(no-store-upward-imports)"))
    .map((line) => /^(.+?):(\d+):/.exec(line.replaceAll("\\", "/"))!.slice(1, 3).join(":"))
    .toSorted();

  expect(errors).toEqual(
    [
      ...bad.map((_, i) => `apps/gateway/src/store/example.ts:${good.length + i + 1}`),
      ...nestedBad.map((_, i) => `apps/gateway/src/store/sub/nested.ts:${nestedGood.length + i + 1}`),
      "apps/gateway/src/sql-values.ts:2",
    ].toSorted(),
  );
});
