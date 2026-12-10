import { expect, test } from "bun:test";
import { lintFixture } from "./lint-fixture.ts";

test("oxlint recognizes focused Bun tests and module mocks by their import bindings", async () => {
  const allowed = [
    'import { test, describe as suite, it, mock as stub, vi as vitestCompat } from "bun:test";',
    'import * as bun from "bun:test";',
    'import { mock, test as otherTest } from "./other";',
    'import { vi as vitest } from "vitest";',
    'import { jest as jestGlobals } from "@jest/globals";',
    'test.each([1])("row", () => {});',
    'bun.describe.each([1])("row", () => {});',
    'otherTest.only("external", () => {});',
    'mock.module("external", () => ({}));',
    "export function local(suite, stub, bun) { suite.only(); stub.module(); bun.it.only(); }",
    "stub(() => 1);",
    "vitestCompat.fn();",
    'export const childSource = "test.only(); stub.module();";',
  ];

  const focused = [
    'test.only("a", () => {});',
    'suite["only"]("b", () => {});',
    'it.only.each([1])("c", () => {});',
    'bun.it.only("d", () => {});',
  ];

  const moduleMocks = [
    'stub.module("dep", () => ({}));',
    'bun.mock["module"]("dep", () => ({}));',
    'vitestCompat.mock("dep", () => ({}));',
    'vitest.doMock("dep");',
    'jestGlobals.unstable_mockModule("dep", () => ({}));',
    'jest.mock("dep");',
  ];

  const result = await lintFixture(
    {
      "apps/worker/package.json": JSON.stringify({ name: "@canopy/worker" }),
      "packages/ui/package.json": JSON.stringify({ name: "@canopy/ui" }),
      "packages/client-state/package.json": JSON.stringify({ name: "@canopy/client-state" }),
      "cases.ts": [...allowed, ...focused, ...moduleMocks].join("\n"),
    },
    ["cases.ts"],
  );

  expect(result.exitCode, result.stderr).toBe(1);

  function diagnosticLines(rule: string) {
    return result.stdout
      .split("\n")
      .flatMap((line) => (line.includes(`[Error/${rule}]`) ? [Number(/cases\.ts:(\d+):/.exec(line)?.[1])] : []))
      .sort((a, b) => a - b);
  }

  expect(diagnosticLines("canopy(no-focused-bun-tests)"), result.stdout).toEqual(
    focused.map((_, i) => allowed.length + i + 1),
  );
  expect(diagnosticLines("anti-slop(no-module-mocking)"), result.stdout).toEqual(
    moduleMocks.map((_, i) => allowed.length + focused.length + i + 1),
  );
});
