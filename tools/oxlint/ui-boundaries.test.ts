import { expect, test } from "bun:test";
import { posix } from "node:path";
import { lintFixture } from "./lint-fixture.ts";

test("oxlint rejects UI kit imports in domain, backend and shared package code", async () => {
  const manifests = Object.fromEntries(
    ["gateway", "worker", "push-relay", "web"].map((app) => [
      `apps/${app}/package.json`,
      JSON.stringify({ name: `@canopy/${app}` }),
    ]),
  );

  const good = [
    'import type { IconName } from "@canopy/domain/design/icon-names";',
    'import "@canopy/uikit";',
    'import "../../transport/src/client.ts";',
  ];

  const bad = (path: string) => [
    'import type { IconName as UiIconName } from "@canopy/ui/icons";',
    'export * from "@canopy/ui";',
    'void import("@canopy/ui/themes");',
    `require("${posix.relative(posix.dirname(path), "packages/ui/src/tokens.ts")}");`,
    'type Section = import("@canopy/ui/settings").SettingsSection;',
  ];

  const banned = [
    "packages/domain/src/example.ts",
    "packages/db/scripts/example.ts",
    "apps/gateway/src/example.ts",
    "apps/gateway/test/example.ts",
    "apps/worker/src/example.ts",
    "apps/push-relay/src/example.ts",
  ];

  const result = await lintFixture(
    {
      ...manifests,
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      "packages/ui/src/tokens.ts": 'import "@canopy/ui/icons";\nimport "./icons.ts";',
      "apps/web/src/example.ts": 'import "@canopy/ui/icons";',
      ...Object.fromEntries(banned.map((path) => [path, [...good, ...bad(path)].join("\n")])),
    },
    ["apps", "packages"],
  );

  expect(result.exitCode, result.stderr).toBe(1);
  const errors = result.stdout.split("\n").filter((line) => line.includes("canopy(no-ui-imports)"));
  expect(errors.length, result.stdout).toBe(banned.length * bad("").length);

  for (const path of banned)
    for (let i = 0; i < bad(path).length; i++)
      expect(
        errors.some((line) => line.includes(`${path}:${good.length + i + 1}:`)),
        `${path}:${i}`,
      ).toBe(true);
});
