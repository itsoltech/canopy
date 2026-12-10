import { expect, test } from "bun:test";
import { lintFixture } from "./lint-fixture.ts";

test("oxlint rejects toSorted in Expo and its shared runtime sources", async () => {
  const restricted = {
    "apps/mobile/src/example.tsx": "export const sorted = [2, 1]?.toSorted();",
    "packages/client-state/src/example.ts": "export const sorted = [2, 1].toSorted();",
    "packages/contracts/src/example.ts": "export const sorted = [2, 1].toSorted();",
    "packages/domain/src/usage-summary.ts": "export const sorted = [2, 1].toSorted();",
    "packages/syntax/src/example.ts": 'export const sorted = [2, 1]["toSorted"]();',
    "packages/ui/src/example.ts": "export const { toSorted } = Array.prototype;",
  };

  const allowed = {
    "apps/mobile/metro.config.cjs": "module.exports = [2, 1].toSorted();",
    "apps/web/src/example.ts": "export const sorted = [2, 1].toSorted();",
    "apps/worker/src/example.ts": "export const sorted = [2, 1].toSorted();",
    "packages/domain/src/sorted-copy.ts": "const values = [2, 1];\nexport const sorted = [...values].sort();",
  };

  const result = await lintFixture(
    {
      "apps/mobile/package.json": JSON.stringify({ name: "@canopy/mobile" }),
      "apps/web/package.json": JSON.stringify({ name: "@canopy/web" }),
      "apps/worker/package.json": JSON.stringify({ name: "@canopy/worker" }),
      "packages/client-state/package.json": JSON.stringify({ name: "@canopy/client-state" }),
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      ...restricted,
      ...allowed,
    },
    [...Object.keys(restricted), ...Object.keys(allowed)],
  );

  expect(result.exitCode, result.stderr).toBe(1);

  const diagnostics = result.stdout
    .split("\n")
    .filter(
      (line) => line.includes("'toSorted' is restricted") && line.includes("[Error/eslint(no-restricted-properties)]"),
    );

  expect(diagnostics.length, result.stdout).toBe(Object.keys(restricted).length);

  for (const path of Object.keys(restricted))
    expect(diagnostics.some((line) => line.includes(`${path}:1:`))).toBe(true);

  for (const path of Object.keys(allowed)) expect(result.stdout).not.toContain(`${path}:`);
});
