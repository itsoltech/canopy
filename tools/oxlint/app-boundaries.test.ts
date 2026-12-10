import { expect, test } from "bun:test";
import { lintFixture } from "./lint-fixture.ts";

test("oxlint rejects cross-app imports, re-exports and asset requires in application source", async () => {
  const manifests = Object.fromEntries(
    ["desktop", "worker", "mobile", "push-relay", "web", "gateway"].map((app) => [
      `apps/${app}/package.json`,
      JSON.stringify({ name: app === "gateway" ? "@example/api" : `@canopy/${app}` }),
    ]),
  );

  const good = [
    'import "./web/example.ts";',
    'import "@canopy/transport/web/probe";',
    'import "@canopy/desktop";',
    'import "@canopy/gateway";',
    'import "../../../packages/transport/src/client.ts";',
  ];

  const bad = [
    'import "../../gateway/src/main.ts";',
    'export * from "../../worker/src/main.ts";',
    'export { example } from "@canopy/mobile/example";',
    'import type { Example } from "@canopy/push-relay";',
    "void import(`../../web/src/main.ts`);",
    'require("../../mobile/assets/example.png");',
    'require.resolve("@canopy/worker/runtime");',
    'type Config = import("@canopy/worker/config").Config;',
    'import other = require("@example/api/tools");',
  ];

  const result = await lintFixture(
    {
      ...manifests,
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      "packages/client-state/package.json": JSON.stringify({ name: "@canopy/client-state" }),
      "apps/desktop/src/example.ts": [...good, ...bad].join("\n"),
      "apps/desktop/test/example.ts": bad.join("\n"),
      "apps/desktop/src/Example.svelte": '<script lang="ts">import "@canopy/web";</script>',
    },
    ["apps"],
  );

  expect(result.exitCode, result.stderr).toBe(1);
  const errors = result.stdout.split("\n").filter((line) => line.includes("canopy(no-cross-app-imports)"));
  expect(errors.length, result.stdout).toBe(bad.length + 1);

  for (let i = 0; i < bad.length; i++)
    expect(errors.some((line) => line.includes(`example.ts:${good.length + i + 1}:`))).toBe(true);
  expect(errors.some((line) => line.includes("Example.svelte:1:"))).toBe(true);
  expect(errors.every((line) => !line.includes("/test/"))).toBe(true);
});
