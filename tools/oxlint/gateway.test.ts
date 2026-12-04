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

test("gateway API and core code reach SQL only through repositories, while tests and other modules are unaffected", async () => {
  const good = [
    'import { ownerUsageStats } from "../usage/query.ts";',
    'import { threadGitPlacement } from "../store/thread-branches.ts";',
    'import { messageTimestamp } from "../sql-values.ts";',
    'import { Effect } from "effect";',
    'import { create } from "@bufbuild/protobuf";',
    'export { ownerComposerDrafts } from "../drafts/repository.ts";',
  ];

  const bad = [
    'import { SqlClient } from "effect/sql";',
    'import type { SqlError } from "effect/sql";',
    'import { SqlClient as Client } from "effect/sql/SqlClient";',
    'import { PgClient } from "@effect/sql-pg";',
    'import { SqliteClient } from "@effect/sqlite";',
    'export { SqlClient } from "effect/sql";',
    'type Sql = import("effect/sql").SqlClient.SqlClient;',
    'void import("effect/sql");',
    'require("effect/sql");',
    'import { rowLock } from "../store/storage-sql.ts";',
    'export * from "../store/storage-sql";',
    'import { textSet } from "../store/storage-sql.js";',
    'import { uuidSet } from "..\\\\store\\\\storage-sql.ts";',
    'import { isSqlite } from "@canopy/db/sql-dialect";',
    'const sqlModule = "effect/sql"; void import(sqlModule);',
  ];

  const nestedBad = ['import { databaseNow } from "../../store/storage-sql.ts";', 'import "effect/sql";'];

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
      "apps/gateway/src/api/example.ts": [...good, ...bad].join("\n"),
      "apps/gateway/src/api/sub/nested.ts": nestedBad.join("\n"),
      "apps/gateway/src/api/example.test.ts": bad.join("\n"),
      "apps/gateway/src/core/example.ts": [...good, ...bad].join("\n"),
      "apps/gateway/src/core/example.test.ts": bad.join("\n"),
      "apps/gateway/src/core/test/support.ts": bad.join("\n"),
      "apps/gateway/src/store/example.ts": 'import { SqlClient } from "effect/sql";',
      "apps/gateway/src/usage/example.ts": bad.slice(0, 2).join("\n"),
    },
    ["apps/gateway/src"],
  );

  expect(result.exitCode, result.stderr).toBe(1);

  const errors = result.stdout
    .split("\n")
    .filter((line) => line.includes("canopy(no-sql-in-core-api)"))
    .map((line) => /^(.+?):(\d+):/.exec(line.replaceAll("\\", "/"))!.slice(1, 3).join(":"))
    .toSorted();

  expect(errors).toEqual(
    [
      ...["api", "core"].flatMap((dir) =>
        bad.map((_, i) => `apps/gateway/src/${dir}/example.ts:${good.length + i + 1}`),
      ),
      ...nestedBad.map((_, i) => `apps/gateway/src/api/sub/nested.ts:${i + 1}`),
    ].toSorted(),
  );
});

test("gateway worktrees reach the core only through their host port, while tests and other modules are unaffected", async () => {
  const good = [
    'import { InvalidError } from "../errors.ts";',
    'import type { ThreadRow } from "../store/index.ts";',
    'import type { CommandInit } from "../worker-link/index.ts";',
    'import { storeRun } from "./ports.ts";',
    'export { mergeWorktrees } from "./discovery.ts";',
    'import { linkedMessage } from "../computers/remote-policy.ts";',
    'import { coreFixtures } from "../core-fixtures.ts";',
    'import { create } from "@bufbuild/protobuf";',
    'import { WorkerLink } from "@canopy/gateway/worker-link";',
  ];

  const bad = [
    'import { coreRun } from "../core/core-broadcast.ts";',
    'import type { GatewayCore } from "../core/core.ts";',
    'export { BusRefusal } from "../core/agent-bus-context.ts";',
    'export * from "../core/core-context.ts";',
    'void import("../core/core-titles.ts");',
    'type Host = import("../core/core.ts").GatewayCore;',
    'require("../core/core-mentions.ts");',
    'import "../core";',
    'import { coreState } from "..\\\\core\\\\core-context.ts";',
    'import { GatewayCore as Core } from "@canopy/gateway/core";',
    'import { CliTools } from "@canopy/gateway/core/cli-tools";',
    'import type { GatewayCore as CoreJs } from "@canopy/gateway/core.js";',
    'export * from "@canopy/gateway/core.ts";',
    'const coreModule = "../core/core.ts"; void import(coreModule);',
    'const name = "core"; require(`../${name}/core.ts`);',
  ];

  const nestedBad = ['import "../../core/core.ts";', 'export * from "../../core/hub.ts";'];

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
      "apps/gateway/src/worktrees/example.ts": [...good, ...bad].join("\n"),
      "apps/gateway/src/worktrees/sub/nested.ts": nestedBad.join("\n"),
      "apps/gateway/src/worktrees/example.test.ts": bad.join("\n"),
      "apps/gateway/src/threads/example.ts": bad.slice(0, 2).join("\n"),
    },
    ["apps/gateway/src"],
  );

  expect(result.exitCode, result.stderr).toBe(1);

  const errors = result.stdout
    .split("\n")
    .filter((line) => line.includes("canopy(no-core-imports)"))
    .map((line) => /^(.+?):(\d+):/.exec(line.replaceAll("\\", "/"))!.slice(1, 3).join(":"))
    .toSorted();

  expect(errors).toEqual(
    [
      ...bad.map((_, i) => `apps/gateway/src/worktrees/example.ts:${good.length + i + 1}`),
      ...nestedBad.map((_, i) => `apps/gateway/src/worktrees/sub/nested.ts:${i + 1}`),
    ].toSorted(),
  );
});

test("gateway directory boundaries reject runtime imports while permitting erased types and diagnostics leaves", async () => {
  const sources = new Map(
    Object.entries({
      "apps/gateway/package.json": JSON.stringify({ name: "@canopy/gateway" }),
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      "packages/client-state/package.json": JSON.stringify({ name: "@canopy/client-state" }),
    }),
  );

  const expected: string[] = [];

  function fixture(file: string, allowed: string[], forbidden: string[]) {
    const path = `apps/gateway/src/${file}`;
    sources.set(path, [...allowed, ...forbidden].join("\n"));
    expected.push(...forbidden.map((_, i) => `${path}:${allowed.length + i + 1}`));
  }

  fixture(
    "computers/sub/example.ts",
    [
      'import type Host from "../../diagnostics/service.ts";',
      'import { type Trace } from "../../diagnostics/tracing.ts";',
      'export type * from "@canopy/gateway/diagnostics";',
      'export { type Collector } from "../../diagnostics/collector.ts";',
      'type Remote = import("../../diagnostics/remote.ts").Remote;',
      'import type Tracing = require("../../diagnostics/tracing");',
      'import "../../diagnostics/query-context.js";',
      'export { messageKind } from "@canopy/gateway/diagnostics/message-kind";',
      'void import("../../diagnostics/sync.ts");',
      "require(`../../diagnostics/registered-method.ts`);",
      'require.resolve("../../diagnostics/service.ts");',
      'import "../../api/routed-home.ts";',
    ],
    [
      'import { type Peer, peers } from "../../diagnostics/peers.ts";',
      'export { type Trace, trace } from "../../diagnostics/tracing.ts";',
      'import "@canopy/gateway/diagnostics/sub/query-context.ts";',
      'export * from "../../diagnostics/query-context/index.js";',
      'import Remote = require("../../diagnostics/remote");',
      "void import(target);",
    ],
  );

  fixture(
    "messengers/example.ts",
    ['import "../connectors/store.ts";'],
    [
      'import "../bots";',
      'export * from "@canopy/gateway/github";',
      'export { scan } from "../worktrees/discovery.js";',
      "void import(`../computers/index.ts`);",
      'require("..\\\\diagnostics\\\\control.js");',
      'import {} from "../api/routed-home";',
    ],
  );

  fixture("imports/example.ts", [], ["void import(computedModule);"]);

  const boundaries = {
    worktrees: ["api", "bots", "connectors", "messengers", "config-sync", "diagnostics"],
    diagnostics: ["api", "bots", "connectors", "messengers", "github", "worktrees", "config-sync"],
    github: ["api", "bots", "messengers", "worktrees", "computers"],
    bots: ["api", "computers", "config-sync"],
    connectors: ["api"],
    "config-sync": ["api"],
  };

  for (const [dir, targets] of Object.entries(boundaries))
    fixture(
      `${dir}/example.ts`,
      [],
      targets.map((target) => `import "@canopy/gateway/${target}/index.js";`),
    );
  fixture("worktrees/example.test.ts", ['import "../api/routed-home";'], []);

  const result = await lintFixture(Object.fromEntries(sources), ["apps/gateway/src"]);
  expect(result.exitCode, result.stderr).toBe(1);

  const errors = result.stdout
    .split("\n")
    .flatMap((line) =>
      line.includes("canopy(no-gateway-dir-cycles)")
        ? [line.replaceAll("\\", "/").split(":").slice(0, 2).join(":")]
        : [],
    );

  expect(errors.sort()).toEqual(expected.sort());
});
